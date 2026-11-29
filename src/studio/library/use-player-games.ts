"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { PlayerGame, PlayerGamesResponse, PlayerHit } from "@/src/lib/player-types";
import { localPlayerGames } from "@/src/lib/players/local-files";
import { useStudioStore } from "@/src/store/studio-store";

import { DEFAULT_OVERVIEW_FILTERS, type OverviewFilters } from "@/src/lib/my-games/overview-filters";
import { DOSSIER_GAME_LIMITS } from "@/src/lib/players/dossier-download";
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
    filters.color, filters.timeClass, limit, reloadToken,
  );
  const xd = useXdDossierGames(source === "xadrez-digital" ? player : null, reloadToken);

  const chesscom = useChesscomDossierGames(
    source === "chesscom" ? username?.toLowerCase() ?? null : null,
    filters.color, filters.timeClass, limit, reloadToken,
  );
  const download = source === "lichess" ? lichess : source === "chesscom" ? chesscom : null;

  const key =
    id !== null && source !== null && !download && source !== "xadrez-digital" && username !== null && !useLocal
      ? JSON.stringify([reloadToken, id, source, username, displayName, subtitle])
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
