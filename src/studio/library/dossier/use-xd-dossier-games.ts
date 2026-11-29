"use client";

import { useEffect, useState } from "react";
import type { PlayerGame, PlayerGamesResponse, PlayerHit } from "@/src/lib/player-types";
import { loadXdPlayerGames } from "@/src/lib/xd-database/players";

const NO_GAMES: PlayerGame[] = [];

type Download = {
  player: PlayerHit;
  reloadToken: number;
  result: PlayerGamesResponse | null;
  error: string | null;
};

export function useXdDossierGames(player: PlayerHit | null, reloadToken: number) {
  const [download, setDownload] = useState<Download | null>(null);

  useEffect(() => {
    if (player === null) return;
    const controller = new AbortController();
    void loadXdPlayerGames(player, undefined, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) {
          setDownload({ player, reloadToken, result, error: null });
        }
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) {
          const error = cause instanceof Error ? cause.message : "Base Xadrez Digital";
          setDownload({ player, reloadToken, result: null, error });
        }
      });
    return () => controller.abort();
  }, [player, reloadToken]);

  const current = download?.player === player && download.reloadToken === reloadToken ? download : null;
  const result = current?.result;
  return {
    games: result?.games ?? NO_GAMES,
    loading: player !== null && current === null,
    error: current?.error ?? null,
    noGames: result?.games.length === 0,
    truncated: result?.truncated ?? false,
    total: result?.total,
    displayName: result?.player.displayName,
    partial: false,
    notice: null,
    fromLoadedFiles: false,
  };
}
