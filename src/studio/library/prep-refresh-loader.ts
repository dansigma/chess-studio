import { Chess } from "chess.js";
import type { GameHeaders } from "@/src/chess/pgn";
import { openingAnchorKey } from "@/src/lib/line-opening";
import { MAIA_DEFAULT_ELO } from "@/src/engine/maia/protocol";
import { DEFAULT_OVERVIEW_FILTERS, filterGames, type OverviewFilters } from "@/src/lib/my-games/overview-filters";
import { loadCatalog } from "@/src/lib/openings-catalog";
import type { PlayerGame, PlayerGamesResponse, PlayerHit, PlayerSource } from "@/src/lib/player-types";
import { downloadChesscomDossierGames } from "@/src/lib/players/chesscom-dossier";
import { DOSSIER_GAME_LIMITS } from "@/src/lib/players/dossier-download";
import { PRESENCIAL_TIME_CLASS, withDossierTimeClass } from "@/src/lib/players/joined-players";
import {
  downloadLichessDossierGames,
  LICHESS_DOSSIER_PERFS,
  mergeDossierGames,
} from "@/src/lib/players/lichess-dossier";
import { lichessDossierCache, type DossierCacheEntry } from "@/src/lib/players/lichess-dossier-cache";
import { localPlayerGames } from "@/src/lib/players/local-files";
import type { FileDatabase } from "@/src/lib/user-files";
import { buildOpponentHistoryAsync, type Opponent } from "@/src/lib/prep/opponent-model";
import type { PreparationHeader } from "@/src/lib/prep/preparation-board";
import type { WeaponSearchInput } from "@/src/lib/prep/weapon-search";
import { loadXdPlayerGames } from "@/src/lib/xd-database/players";

const MAX_GAMES = DOSSIER_GAME_LIMITS[2];
const SOURCE_LABELS: Record<string, PlayerSource> = {
  lichess: "lichess",
  "chess.com": "chesscom",
  chesscom: "chesscom",
  studio: "studio",
  "base xadrez digital": "xadrez-digital",
  "xadrez-digital": "xadrez-digital",
};

export type ResolvedPreparationSources = {
  accounts: PlayerHit[];
  filters: OverviewFilters;
  gameLimit: number;
  opening?: string;
  eco?: string | null;
  searchAtEnd?: boolean;
};

/**
 * Resolves the opponent accounts and filters from `PrepSources` PGN header when
 * present, falling back to the human-readable `PreparationHeader`.
 */
export function resolvePreparationSources(
  headers: GameHeaders,
  parsed: PreparationHeader,
): ResolvedPreparationSources {
  const raw = headers.PrepSources;
  if (raw) {
    try {
      const data = JSON.parse(raw) as Partial<ResolvedPreparationSources>;
      const accounts = Array.isArray(data.accounts) ? data.accounts : [];
      if (accounts.length > 0) {
        return {
          accounts,
          filters: data.filters ?? DEFAULT_OVERVIEW_FILTERS,
          gameLimit: typeof data.gameLimit === "number" ? data.gameLimit : DOSSIER_GAME_LIMITS[0],
          searchAtEnd: data.searchAtEnd === true || undefined,
          opening: typeof data.opening === "string" ? data.opening : undefined,
          eco: typeof data.eco === "string" || data.eco === null ? data.eco : undefined,
        };
      }
      return {
        accounts: fallbackAccounts(parsed),
        filters: data.filters ?? DEFAULT_OVERVIEW_FILTERS,
        gameLimit: typeof data.gameLimit === "number" ? data.gameLimit : DOSSIER_GAME_LIMITS[0],
        opening: typeof data.opening === "string" ? data.opening : undefined,
        eco: typeof data.eco === "string" || data.eco === null ? data.eco : undefined,
      };
    } catch {
      // Fall back to header parsing below.
    }
  }
  return {
    accounts: fallbackAccounts(parsed),
    filters: DEFAULT_OVERVIEW_FILTERS,
    gameLimit: DOSSIER_GAME_LIMITS[0],
    opening: headers.Opening,
  };
}

function fallbackAccounts(parsed: PreparationHeader): PlayerHit[] {
  const accounts: PlayerHit[] = [];
  for (const label of parsed.sources) {
    const source = SOURCE_LABELS[label.toLowerCase()];
    if (!source) continue;
    accounts.push({
      id: `${source}:${parsed.player.toLowerCase()}`,
      source,
      username: parsed.player,
      displayName: parsed.player,
      subtitle: label,
    });
  }
  return accounts;
}

async function loadLichessGames(
  username: string,
  filters: OverviewFilters,
  limit: number,
  signal: AbortSignal,
): Promise<PlayerGame[]> {
  const normalized = username.toLowerCase();
  const perfType = filters.timeClass === "all" ? LICHESS_DOSSIER_PERFS.join(",") : filters.timeClass;
  const filter = `${filters.color}:${perfType}`;
  const empty: DossierCacheEntry = { games: [], exhausted: false };
  let entry = (await lichessDossierCache.read(normalized, filter)) ?? empty;
  signal.throwIfAborted();

  const newest = entry.games[0]?.playedAt;
  if (newest != null) {
    const max = Math.max(limit, entry.games.length);
    const incoming: PlayerGame[] = [];
    const previous = entry;
    const count = await downloadLichessDossierGames({
      username: normalized,
      color: filters.color,
      perfType,
      max,
      since: newest + 1,
      signal,
      onPause: () => undefined,
      onBatch: (batch) => {
        incoming.push(...batch);
        entry = { ...previous, games: mergeDossierGames(previous.games, incoming, MAX_GAMES) };
      },
    });
    if (count >= max) {
      entry = { games: mergeDossierGames([], incoming, MAX_GAMES), exhausted: false };
    }
    signal.throwIfAborted();
    await lichessDossierCache.write(normalized, filter, entry);
  }

  if (entry.games.length < limit && (!entry.exhausted || newest == null)) {
    const oldest = entry.games.at(-1)?.playedAt;
    const max = limit - entry.games.length;
    const incoming: PlayerGame[] = [];
    const previous = entry;
    const count = await downloadLichessDossierGames({
      username: normalized,
      color: filters.color,
      perfType,
      max,
      ...(oldest == null ? {} : { until: oldest }),
      signal,
      onPause: () => undefined,
      onBatch: (batch) => {
        incoming.push(...batch);
        entry = { ...previous, games: mergeDossierGames(previous.games, incoming, MAX_GAMES) };
      },
    });
    entry = { ...entry, exhausted: count < max };
    signal.throwIfAborted();
    await lichessDossierCache.write(normalized, filter, entry);
  }

  return entry.games;
}

async function loadStudioGames(
  player: PlayerHit,
  databases: readonly FileDatabase[],
  signal: AbortSignal,
): Promise<PlayerGame[]> {
  const local = localPlayerGames([...databases], player.username);
  if (local.length > 0) return local;
  const params = new URLSearchParams({
    source: player.source,
    username: player.username,
    displayName: player.displayName,
    subtitle: player.subtitle,
  });
  const response = await fetch(`/api/players/games?${params.toString()}`, { signal });
  if (!response.ok) throw new Error("Could not load games");
  const payload = (await response.json()) as PlayerGamesResponse;
  return payload.games ?? [];
}

/** Reloads games across all recorded opponent accounts using the dossier loaders. */
export async function loadPreparationGames(
  accounts: readonly PlayerHit[],
  filters: OverviewFilters,
  limit: number,
  databases: readonly FileDatabase[],
  signal: AbortSignal,
): Promise<PlayerGame[]> {
  const queryFilters = filters.timeClass === PRESENCIAL_TIME_CLASS
    ? { ...filters, timeClass: "all" }
    : filters;
  const multi = accounts.length > 1;
  const results = await Promise.all(
    accounts.map(async (account) => {
      let games: PlayerGame[];
      if (account.source === "lichess") {
        games = await loadLichessGames(account.username, queryFilters, limit, signal);
      } else if (account.source === "chesscom") {
        const res = await downloadChesscomDossierGames(
          { months: null, entries: new Map() },
          {
            username: account.username.toLowerCase(),
            color: queryFilters.color,
            timeClass: queryFilters.timeClass,
            limit,
            signal,
            onProgress: () => undefined,
            onPause: () => undefined,
          },
        );
        games = res.games;
      } else if (account.source === "xadrez-digital") {
        const res = await loadXdPlayerGames(account, undefined, signal);
        games = res.games;
      } else {
        games = await loadStudioGames(account, databases, signal);
      }
      return games.map((game) =>
        withDossierTimeClass(
          {
            ...game,
            source: game.source ?? account.source,
            id: multi ? `${account.id}:${game.id}` : game.id,
          },
          account.source,
        ),
      );
    }),
  );
  // Apply the recorded period, time-control and colour filters to every source,
  // as the dossier does; Studio files and Base XD return the full history.
  return filterGames(results.flat(), filters, Date.now());
}

/** The opponent's most recent known rating, or Maia's default when none is known. */
export function latestOpponentRating(games: readonly PlayerGame[]): number {
  let rating = MAIA_DEFAULT_ELO;
  let latest = -Infinity;
  for (const game of games) {
    const elo = game.color === "white" ? game.whiteRating : game.blackRating;
    const date = game.playedAt ?? (game.year ? Date.UTC(game.year, (game.month ?? 1) - 1) : -Infinity);
    if (elo !== null && Number.isFinite(elo) && elo > 0 && date >= latest) {
      rating = elo;
      latest = date;
    }
  }
  return rating;
}

/** The opponent model for a preparation, built without blocking the page. */
export async function buildPreparationOpponentAsync(
  games: readonly PlayerGame[],
  now: number = Date.now(),
  signal?: AbortSignal,
): Promise<Opponent> {
  return { rating: latestOpponentRating(games), history: await buildOpponentHistoryAsync(games, now, signal) };
}

type AnchorIndex = { byName: Map<string, Set<string>>; byEco: Map<string, Set<string>>; known: Set<string> };
let anchorIndex: Promise<AnchorIndex> | undefined;

function addKey(map: Map<string, Set<string>>, name: string, key: string): void {
  const keys = map.get(name);
  if (keys) keys.add(key);
  else map.set(name, new Set([key]));
}

/** Indexes the catalog once; every opening card resolves its anchor from the same maps. */
function loadAnchorIndex(): Promise<AnchorIndex> {
  return (anchorIndex ??= loadCatalog().catch(() => {
    // Retry the catalog on the next lookup; this one anchors by ECO-less defaults.
    anchorIndex = undefined;
    return [];
  }).then((catalog) => {
    const index: AnchorIndex = { byName: new Map(), byEco: new Map(), known: new Set() };
    for (const entry of catalog) {
      const key = openingAnchorKey(entry.fen);
      index.known.add(key);
      addKey(index.byName, entry.name.toLowerCase(), key);
      addKey(index.byEco, entry.eco, key);
    }
    return index;
  }));
}

export async function resolveOpeningAnchor(input: WeaponSearchInput, eco?: string | null): Promise<WeaponSearchInput> {
  const [line] = input.lines;
  if (!line) return input;
  const index = await loadAnchorIndex();
  const exact = index.byName.get(line.opening.toLowerCase()) ?? new Set<string>();
  const byEco = (eco && index.byEco.get(eco)) || new Set<string>();
  const board = new Chess(line.startFen);
  let anchorPly: number | undefined = line.searchAtEnd && index.known.has(openingAnchorKey(board.fen())) ? 0 : undefined;
  for (const [position, move] of line.moves.entries()) {
    const key = openingAnchorKey(board.move(move).after);
    if (exact.has(key)) return { ...input, lines: [{ ...line, openingPly: position + 1 }] };
    if (byEco.has(key) || (line.searchAtEnd && index.known.has(key))) anchorPly = position + 1;
  }
  return anchorPly === undefined ? input : { ...input, lines: [{ ...line, openingPly: anchorPly }] };
}
