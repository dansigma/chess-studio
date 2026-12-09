import { formatInteger } from "../../i18n/format.ts";
import type { SiteLocale } from "../../i18n/locale.ts";
import { tPanels } from "../../i18n/studio-panel-strings.ts";
import type { PlayerGame, PlayerGamesResponse, PlayerHit } from "../player-types.ts";
import { fetchXdDatabase, XD_DATABASE_SOURCE, xdGameDate } from "./client.ts";

export type XdPlayerSummary = {
  id: string;
  name: string;
  count?: number;
  firstYear?: number | null;
  lastYear?: number | null;
};

export type XdLinesGame = {
  id: number;
  white: string;
  black: string;
  whiteElo: number | null;
  blackElo: number | null;
  result: "1-0" | "0-1" | "1/2-1/2";
  date: string | null;
  event: string | null;
  eco: string | null;
  opening?: string | null;
  moves: string;
  color: "white" | "black";
  playerResult: "win" | "loss" | "draw";
};

export type XdLines = { name?: string; total: number; games: XdLinesGame[] };

/** The most recent games the lines endpoint returns (see `LINES_GAMES` in the route's shared module). */
export const XD_LINES_GAMES = 200;

export function xdPlayerHit(player: XdPlayerSummary, locale: SiteLocale): PlayerHit {
  const parts = [tPanels(locale, "explorer.source.xadrez-digital")];
  if (player.count) {
    parts.push(tPanels(locale, player.count === 1 ? "players.count.one" : "players.count.other", {
      count: formatInteger(locale, player.count),
    }));
  }
  const { firstYear, lastYear } = player;
  if (firstYear && lastYear) parts.push(firstYear === lastYear ? String(firstYear) : `${firstYear}–${lastYear}`);
  return {
    id: `${XD_DATABASE_SOURCE}:${player.id}`,
    source: XD_DATABASE_SOURCE,
    username: player.id,
    displayName: player.name,
    subtitle: parts.join(" · "),
  };
}

export function xdLinesGame(game: XdLinesGame): PlayerGame {
  const date = xdGameDate(game.date)?.split("-").map(Number) ?? [];
  const [year = null, month = null, day = null] = date;
  return {
    id: String(game.id),
    xdId: game.id,
    winner: game.result === "1-0" ? "white" : game.result === "0-1" ? "black" : "draw",
    whiteName: game.white,
    whiteRating: game.whiteElo,
    blackName: game.black,
    blackRating: game.blackElo,
    year,
    month,
    event: game.event,
    eco: game.eco,
    opening: game.opening ?? null,
    moves: game.moves,
    color: game.color,
    playerResult: game.playerResult,
    playedAt: year ? Date.UTC(year, (month ?? 1) - 1, day ?? 1) : null,
  };
}

type XdPlayerPage = { name?: string; total: number; games: PlayerGame[] };

async function fetchXdPlayerPage(player: PlayerHit, fetchImpl: typeof fetch | undefined, signal: AbortSignal | undefined, offset?: number): Promise<XdPlayerPage> {
  const response = await fetchXdDatabase(`players/${encodeURIComponent(player.username)}/lines${offset === undefined ? "" : `?offset=${offset}&full=1`}`, signal, fetchImpl);
  const { name, total, games }: XdLines = await response.json();
  return { name, total, games: games.map(xdLinesGame) };
}

function toPlayerGamesResponse(player: PlayerHit, page: XdPlayerPage): PlayerGamesResponse {
  return {
    player: page.name ? { ...player, displayName: page.name } : player,
    games: page.games,
    truncated: page.total > page.games.length,
    total: page.total,
  };
}

// SIG-1754: every panel that opens a player (opening tree, games list,
// comparison, dossier) used to page through the lines endpoint on its own,
// so each page of a player's games was fetched twice (or more). Pages are
// now fetched once per session: concurrent and later callers share the
// in-flight/settled promise for a page. The un-paged request (moves cut at
// 50 plies) has a different payload from `?offset=N&full=1`, so it keys
// separately. A failed page is evicted so a retry fetches it again, and
// settled pages are bounded by an LRU cap.
export const XD_PLAYER_PAGE_CACHE_LIMIT = 64;

type XdPlayerPageEntry = {
  key: string;
  promise: Promise<XdPlayerPage>;
  controller: AbortController;
  refs: number;
  settled: boolean;
};

const xdPlayerPages = new Map<string, XdPlayerPageEntry>();

function xdPlayerPageKey(username: string, offset: number | undefined): string {
  return `${username}\u0000${offset === undefined ? "lines" : `offset:${offset}:full`}`;
}

function abortCause(signal: AbortSignal): unknown {
  if ("reason" in signal) return signal.reason;
  const error = new Error("Aborted");
  error.name = "AbortError";
  return error;
}

function evictXdPlayerPages(): void {
  while (xdPlayerPages.size > XD_PLAYER_PAGE_CACHE_LIMIT) {
    let evicted = false;
    for (const [key, entry] of xdPlayerPages) {
      if (entry.settled) {
        xdPlayerPages.delete(key);
        evicted = true;
        break;
      }
    }
    if (!evicted) return;
  }
}

/** Drops cached pages for one player (or every player when omitted) so the
 *  next load refetches; loads in flight keep running for their current
 *  callers but are no longer shared with new ones. */
export function invalidateXdPlayerGames(username?: string): void {
  if (username === undefined) {
    xdPlayerPages.clear();
    return;
  }
  const prefix = `${username}\u0000`;
  for (const key of [...xdPlayerPages.keys()]) {
    if (key.startsWith(prefix)) xdPlayerPages.delete(key);
  }
}

/** Test hook: forget every cached player page. */
export function resetXdPlayerGamesCacheForTests(): void {
  xdPlayerPages.clear();
}

function joinXdPlayerPage(entry: XdPlayerPageEntry, player: PlayerHit, signal?: AbortSignal): Promise<PlayerGamesResponse> {
  entry.refs += 1;
  if (!signal) {
    return entry.promise.then(
      (page) => {
        entry.refs -= 1;
        return toPlayerGamesResponse(player, page);
      },
      (cause: unknown) => {
        entry.refs -= 1;
        throw cause;
      },
    );
  }
  return new Promise<PlayerGamesResponse>((resolve, reject) => {
    let detached = false;
    const detach = () => {
      detached = true;
      signal.removeEventListener("abort", onAbort);
      entry.refs -= 1;
      if (entry.refs === 0 && !entry.settled) {
        // No caller needs this page anymore: stop the shared request. The
        // abort is deferred a microtask so a synchronous remount (e.g.
        // StrictMode's double effect) can rejoin instead of refetching.
        queueMicrotask(() => {
          if (entry.refs === 0 && !entry.settled) {
            if (xdPlayerPages.get(entry.key) === entry) xdPlayerPages.delete(entry.key);
            entry.controller.abort();
          }
        });
      }
    };
    const onAbort = () => {
      if (detached) return;
      detach();
      reject(abortCause(signal));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    entry.promise.then(
      (page) => {
        if (detached) return;
        detach();
        resolve(toPlayerGamesResponse(player, page));
      },
      (cause: unknown) => {
        if (detached) return;
        detach();
        reject(cause);
      },
    );
  });
}

export async function loadXdPlayerGames(player: PlayerHit, fetchImpl?: typeof fetch, signal?: AbortSignal, offset?: number): Promise<PlayerGamesResponse> {
  // An explicit fetch implementation bypasses the shared cache (and keeps
  // the caller's signal semantics exactly as before).
  if (fetchImpl !== undefined) {
    return toPlayerGamesResponse(player, await fetchXdPlayerPage(player, fetchImpl, signal, offset));
  }
  if (signal?.aborted) throw abortCause(signal);
  const key = xdPlayerPageKey(player.username, offset);
  let entry = xdPlayerPages.get(key);
  if (entry) {
    // LRU: most recently used page stays last.
    xdPlayerPages.delete(key);
    xdPlayerPages.set(key, entry);
  } else {
    const controller = new AbortController();
    const created: XdPlayerPageEntry = {
      key,
      promise: fetchXdPlayerPage(player, undefined, controller.signal, offset),
      controller,
      refs: 0,
      settled: false,
    };
    entry = created;
    xdPlayerPages.set(key, created);
    created.promise.then(
      () => {
        created.settled = true;
        evictXdPlayerPages();
      },
      () => {
        created.settled = true;
        // Error eviction: a failed page is forgotten so it can be retried.
        if (xdPlayerPages.get(key) === created) xdPlayerPages.delete(key);
      },
    );
    evictXdPlayerPages();
  }
  return joinXdPlayerPage(entry, player, signal);
}
