"use client";

import { useEffect, useState } from "react";
import { buildPlayerIndex, indexPlayerLines, type PlayerPositionIndex } from "@/src/lib/player-stats";
import type { PlayerGame } from "@/src/lib/player-types";

const EMPTY_INDEX: PlayerPositionIndex = { moves: new Map(), games: new Map() };

/**
 * The opening-tree index for a player's games, built off the render path:
 * new games are replayed in small time slices (the cache is shared by every
 * panel and batch), then the index is assembled. While a batch is being
 * indexed the previous index stays on screen.
 */
export function usePlayerIndex(games: readonly PlayerGame[]): { index: PlayerPositionIndex; indexing: boolean } {
  const [state, setState] = useState<{ games: readonly PlayerGame[]; index: PlayerPositionIndex }>();
  useEffect(() => {
    const controller = new AbortController();
    indexPlayerLines(games, controller.signal).then(
      () => {
        if (!controller.signal.aborted) setState({ games, index: buildPlayerIndex([...games]) });
      },
      () => undefined,
    );
    return () => controller.abort();
  }, [games]);
  return { index: state?.index ?? EMPTY_INDEX, indexing: state?.games !== games };
}
