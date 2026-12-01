"use client";

import { useEffect, useMemo, useState } from "react";
import { tLibrary } from "@/src/i18n/library-strings";
import { tPanels } from "@/src/i18n/studio-panel-strings";
import type { PlayerHit } from "@/src/lib/player-types";
import { localPlayerGames } from "@/src/lib/players/local-files";
import { PLAYER_HISTORY_BATCH_SIZE } from "@/src/lib/players/dossier-download";
import { useStudioStore } from "@/src/store/studio-store";
import { usePlayerGames as useDossierGames } from "./library/use-player-games";

export function usePlayerGames(player: PlayerHit | null) {
  const locale = useStudioStore((state) => state.settings.locale);
  const [history, setHistory] = useState<{ id: string; limit: number }>();
  const limit = history && history.id === player?.id ? history.limit : PLAYER_HISTORY_BATCH_SIZE;
  const databases = useStudioStore((state) => state.files.databases);
  const localName = player?.inDatabases ? player.username : undefined;
  const local = useMemo(() => localName ? localPlayerGames(databases, localName) : [], [databases, localName]);
  const data = useDossierGames(local.length ? null : player, undefined, limit, true);
  return {
    games: local.length ? local : data.games,
    refresh: data.retry,
    loading: data.loading,
    notice: data.error
      ? tPanels(locale, "players.loadError")
      : data.partial || data.truncated ? tLibrary(locale, "library.dossier.partial") : data.notice,
    retry: data.error || data.partial ? data.retry : undefined,
    loadMore: player && data.download?.hasMore
      ? () => setHistory({ id: player.id, limit: limit + PLAYER_HISTORY_BATCH_SIZE })
      : undefined,
  };
}

// Keep the sidebar-driven explorer supplied with the active player's games.
export function useLegacyPlayerGames(player: PlayerHit | null) {
  const data = usePlayerGames(player);
  const { games, loading, notice } = data;
  const id = player?.id;
  useEffect(() => {
    const state = useStudioStore.getState();
    if (id && state.playerProfile?.id === id) {
      state.setPlayerGames(games, notice);
      if (loading) state.setPlayerGamesLoading(true);
    }
  }, [id, games, loading, notice]);
  return data;
}
