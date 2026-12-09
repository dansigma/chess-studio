"use client";

import { useEffect, useRef, useState } from "react";
import type { PlayerGame, PlayerGamesResponse, PlayerHit } from "@/src/lib/player-types";
import { invalidateXdPlayerGames, loadXdPlayerGames, XD_LINES_GAMES } from "@/src/lib/xd-database/players";

const NO_GAMES: PlayerGame[] = [];

type Download = {
  player: PlayerHit;
  reloadToken: number;
  limit: number;
  offset: number;
  result: PlayerGamesResponse | null;
  loading: boolean;
  error: string | null;
};

export function useXdDossierGames(player: PlayerHit | null, reloadToken: number, limit = XD_LINES_GAMES) {
  const [download, setDownload] = useState<Download | null>(null);
  const session = useRef<Download | null>(null);

  useEffect(() => {
    if (player === null) {
      session.current = null;
      return;
    }
    const selected = player;
    const controller = new AbortController();
    const previous = session.current;
    // SIG-1754: pages are shared across panels for the session, so an
    // explicit reload (retry/refresh after a successful load) drops this
    // player's cached pages first. After a failure the failed page was
    // already evicted, so the pages that loaded are kept and reused.
    if (previous?.player === player && previous.reloadToken !== reloadToken && !previous.error) {
      invalidateXdPlayerGames(player.username);
    }
    let current: Download = previous?.player === player && previous.reloadToken === reloadToken
      ? { ...previous, loading: true, error: null, limit }
      : { player, reloadToken, limit, offset: 0, result: null, loading: true, error: null };

    function publish(next: Partial<Download>) {
      if (controller.signal.aborted) return;
      current = { ...current, ...next };
      session.current = current;
      setDownload(current);
    }

    async function load() {
      while (current.offset < Math.min(limit, current.result?.total ?? Infinity)) {
        const page = await loadXdPlayerGames(selected, undefined, controller.signal, limit === XD_LINES_GAMES ? undefined : current.offset);
        controller.signal.throwIfAborted();
        publish({
          offset: Math.min(current.offset + XD_LINES_GAMES, page.total ?? Infinity),
          result: { ...page, games: [...(current.result?.games ?? NO_GAMES), ...page.games] },
        });
      }
      publish({ loading: false });
    }

    void load().catch((cause: unknown) => publish({
      loading: false,
      error: cause instanceof Error ? cause.message : "Base Xadrez Digital",
    }));
    return () => controller.abort();
  }, [player, reloadToken, limit]);

  const current = player !== null && download?.player === player ? download : null;
  const result = current?.result;
  const loading = player !== null && (current?.limit !== limit || current.reloadToken !== reloadToken || current.loading);
  const hasMore = (current?.offset ?? 0) < (result?.total ?? 0);
  return {
    games: result?.games ?? NO_GAMES,
    loading,
    error: loading ? null : current?.error ?? null,
    noGames: !loading && result?.games.length === 0,
    truncated: limit === XD_LINES_GAMES && hasMore,
    total: result?.total,
    displayName: result?.player.displayName,
    partial: false,
    notice: null,
    fromLoadedFiles: false,
    download: limit === XD_LINES_GAMES ? undefined : { paused: false, hasMore },
  };
}
