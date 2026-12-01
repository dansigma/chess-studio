"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { PlayerGame, PlayerGamesResponse, PlayerHit } from "@/src/lib/player-types";
import { localPlayerGames } from "@/src/lib/players/local-files";
import { useStudioStore } from "@/src/store/studio-store";

import { DEFAULT_OVERVIEW_FILTERS, type OverviewFilters } from "@/src/lib/my-games/overview-filters";
import { DOSSIER_GAME_LIMITS } from "@/src/lib/players/dossier-download";
import { PRESENCIAL_TIME_CLASS, withDossierTimeClass } from "@/src/lib/players/joined-players";
import { useChesscomDossierGames } from "./dossier/use-chesscom-dossier-games";
import { useLichessDossierGames } from "./dossier/use-lichess-dossier-games";
import { useXdDossierGames } from "./dossier/use-xd-dossier-games";

export type PlayerGamesState = {
  games: PlayerGame[];
  loading: boolean;
  /** Set when the games could not be loaded; `retry` runs the request again. */
  error: string | null;
  /** Loaded fine, but the player has no games. */
  noGames: boolean;
  /** The source returned only part of the player's games (a cap was hit). */
  truncated: boolean;
  /** Full source count when available, before capping the download. */
  total?: number;
  displayName?: string;
  /** Some upstream months were skipped or cut short. */
  partial: boolean;
  notice: string | null;
  /**
   * The games come from the PGN files loaded in this browser. Only these
   * players can be listed in the Library's Games tab, and only the others can
   * be opened by the Studio's player panels (they load through the API).
   */
  fromLoadedFiles: boolean;
  retry: () => void;
  download?: { paused: boolean; hasMore: boolean };
};

type Remote = {
  key: string;
  games: PlayerGame[];
  truncated: boolean;
  partial: boolean;
  notice: string | null;
  error: string | null;
};

const NO_GAMES: PlayerGame[] = [];

function isAbort(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

/**
 * SIG-1333: one hook for the games of any player, in the `PlayerGame` shape.
 * A `studio` player found in the loaded PGN files is read from memory (all
 * games, no request). Lichess and Chess.com stream directly to the Library dossier.
 * Base Xadrez Digital uses its lines endpoint. Other players load from
 * `/api/players/games`.
 */
export function usePlayerGames(
  player: PlayerHit | null,
  filters: OverviewFilters = DEFAULT_OVERVIEW_FILTERS,
  limit: number = DOSSIER_GAME_LIMITS[0],
  fullHistory = false,
): PlayerGamesState {
  const databases = useStudioStore((state) => state.files.databases);
  const [remote, setRemote] = useState<Remote | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  const id = player?.id ?? null;
  const source = player?.source ?? null;
  const username = player?.username ?? null;
  const displayName = player?.displayName ?? null;
  const subtitle = player?.subtitle ?? null;

  const local = useMemo(
    () => (source === "studio" && username ? localPlayerGames(databases, username) : NO_GAMES),
    [databases, source, username],
  );
  const useLocal = local.length > 0;

  const lichess = useLichessDossierGames(
    source === "lichess" ? username?.toLowerCase() ?? null : null,
    filters.color, filters.timeClass, limit, reloadToken, fullHistory,
  );
  const xdPlayer = useMemo(() => source === "xadrez-digital" && id && username && displayName !== null && subtitle !== null
    ? { id, source, username, displayName, subtitle }
    : null, [id, source, username, displayName, subtitle]);
  const xd = useXdDossierGames(xdPlayer, reloadToken, fullHistory ? limit : undefined);
  const userId = useStudioStore((state) => source === "studio" ? state.user?.id : undefined);

  const chesscom = useChesscomDossierGames(
    source === "chesscom" ? username?.toLowerCase() ?? null : null,
    filters.color, filters.timeClass, limit, reloadToken, fullHistory,
  );
  const download = source === "lichess" ? lichess : source === "chesscom" ? chesscom : null;

  const key =
    id !== null && source !== null && !download && source !== "xadrez-digital" && username !== null && !useLocal
      ? JSON.stringify([reloadToken, id, source, username, displayName, subtitle, userId])
      : null;

  useEffect(() => {
    if (key === null || source === null || username === null) {
      return;
    }
    const controller = new AbortController();
    const params = new URLSearchParams({
      source,
      username,
      displayName: displayName ?? username,
      subtitle: subtitle ?? "",
    });
    fetch(`/api/players/games?${params.toString()}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error("Could not load games");
        }
        return (await response.json()) as PlayerGamesResponse;
      })
      .then((payload) => {
        if (controller.signal.aborted) {
          return;
        }
        setRemote({
          key,
          games: payload.games ?? NO_GAMES,
          truncated: payload.truncated === true,
          partial: payload.partial === true,
          notice: payload.notice ?? null,
          error: null,
        });
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted || isAbort(cause)) {
          return;
        }
        setRemote({
          key,
          games: NO_GAMES,
          truncated: false,
          partial: false,
          notice: null,
          error: cause instanceof Error ? cause.message : "Could not load games",
        });
      });
    return () => controller.abort();
  }, [key, source, username, displayName, subtitle]);

  const retry = useCallback(() => setReloadToken((n) => n + 1), []);

  if (source === "xadrez-digital") {
    return { ...xd, retry };
  }

  if (download) {
    return {
      games: download.games,
      loading: download.loading,
      error: download.error ? source : null,
      noGames: !download.loading && !download.error && download.games.length === 0,
      truncated: false,
      partial: source === "chesscom" && chesscom.partial,
      notice: null,
      fromLoadedFiles: false,
      retry,
      download: { paused: download.paused, hasMore: download.hasMore },
    };
  }

  if (useLocal) {
    return {
      games: local,
      loading: false,
      error: null,
      noGames: false,
      truncated: false,
      partial: false,
      notice: null,
      fromLoadedFiles: true,
      retry,
    };
  }
  if (key === null) {
    return { games: NO_GAMES, loading: false, error: null, noGames: false, truncated: false, partial: false, notice: null, fromLoadedFiles: false, retry };
  }
  if (remote?.key !== key) {
    return { games: NO_GAMES, loading: true, error: null, noGames: false, truncated: false, partial: false, notice: null, fromLoadedFiles: false, retry };
  }
  return {
    games: remote.games,
    loading: false,
    error: remote.error,
    noGames: remote.error === null && remote.games.length === 0,
    truncated: remote.truncated,
    partial: remote.partial,
    notice: remote.notice,
    fromLoadedFiles: false,
    retry,
  };
}

/**
 * Loads games for up to 4 joined accounts (primary + 3) by calling `usePlayerGames`
 * in fixed slots, tagging each game with its `source` and prefixing ids when
 * multiple accounts are joined to avoid collisions.
 */
export function useJoinedPlayerGames(
  players: readonly PlayerHit[],
  filters: OverviewFilters = DEFAULT_OVERVIEW_FILTERS,
  limit: number = DOSSIER_GAME_LIMITS[0],
  fullHistory = false,
): PlayerGamesState {
  // Online sources do not have a "presencial" perf/timeClass; fetch unfiltered
  // and let the dossier's `filterGames` drop non-OTB games client-side.
  const queryFilters = useMemo(
    () => (filters.timeClass === PRESENCIAL_TIME_CLASS ? { ...filters, timeClass: "all" } : filters),
    [filters],
  );

  const s0 = usePlayerGames(players[0] ?? null, queryFilters, limit, fullHistory);
  const s1 = usePlayerGames(players[1] ?? null, queryFilters, limit, fullHistory);
  const s2 = usePlayerGames(players[2] ?? null, queryFilters, limit, fullHistory);
  const s3 = usePlayerGames(players[3] ?? null, queryFilters, limit, fullHistory);

  const multi = players.length > 1;
  const slots = useMemo(
    () =>
      [
        { player: players[0], state: s0 },
        { player: players[1], state: s1 },
        { player: players[2], state: s2 },
        { player: players[3], state: s3 },
      ].filter((slot): slot is { player: PlayerHit; state: PlayerGamesState } => slot.player !== undefined),
    [players, s0, s1, s2, s3],
  );

  const g0 = useAccountGames(players[0], s0.games, multi);
  const g1 = useAccountGames(players[1], s1.games, multi);
  const g2 = useAccountGames(players[2], s2.games, multi);
  const g3 = useAccountGames(players[3], s3.games, multi);
  const games = useMemo(() => multi ? [...g0, ...g1, ...g2, ...g3] : g0, [g0, g1, g2, g3, multi]);

  const retry = useCallback(() => {
    for (const { state } of slots) {
      state.retry();
    }
  }, [slots]);

  if (slots.length === 0) {
    return {
      games: NO_GAMES,
      loading: false,
      error: null,
      noGames: false,
      truncated: false,
      partial: false,
      notice: null,
      fromLoadedFiles: false,
      retry,
    };
  }

  const loading = slots.some(({ state }) => state.loading);
  const firstError = slots.find(({ state }) => state.error !== null)?.state.error ?? null;
  const error = games.length === 0 && !loading ? firstError : null;
  const noGames = !loading && error === null && games.length === 0;
  const truncated = slots.some(({ state }) => state.truncated);
  const partial = slots.some(({ state }) => state.partial) || (games.length > 0 && firstError !== null);
  const notice = slots.find(({ state }) => state.notice !== null)?.state.notice ?? null;
  const downloads = slots.map(({ state }) => state.download).filter((d) => d !== undefined);
  const download = downloads.length > 0
    ? {
        paused: downloads.some((d) => d.paused),
        hasMore: downloads.some((d) => d.hasMore),
      }
    : undefined;

  return {
    games,
    loading,
    error,
    noGames,
    truncated,
    total: slots.length === 1 ? slots[0]!.state.total : undefined,
    displayName: slots[0]!.state.displayName,
    partial,
    notice,
    fromLoadedFiles: slots.every(({ state }) => state.fromLoadedFiles),
    retry,
    download,
  };
}


// Preserve game identity as account downloads publish larger snapshots, so
// the position index can reuse each game's parsed line.
const taggedGames = new WeakMap<PlayerGame, Map<string, PlayerGame>>();

function tagAccountGames(games: PlayerGame[], player: PlayerHit, multi: boolean): PlayerGame[] {
  return games.map((game) => {
    const id = multi ? `${player.id}:${game.id}` : game.id;
    const key = `${player.source}:${id}`;
    let byAccount = taggedGames.get(game);
    if (!byAccount) {
      byAccount = new Map();
      taggedGames.set(game, byAccount);
    }
    const cached = byAccount.get(key);
    if (cached) return cached;
    const tagged = { ...withDossierTimeClass(game, player.source), id };
    byAccount.set(key, tagged);
    return tagged;
  });
}

function useAccountGames(player: PlayerHit | undefined, games: PlayerGame[], multi: boolean) {
  return useMemo(() => player ? tagAccountGames(games, player, multi) : NO_GAMES, [player, games, multi]);
}
