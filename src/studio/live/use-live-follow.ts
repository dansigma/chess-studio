"use client";

import { useEffect, useRef } from "react";
import type { LiveGame } from "@/src/lib/live/types";
import { useLiveStore } from "./live-store";
import { pullLiveMoves, type PullLiveMovesResult } from "./pull-live-moves";

function gameKey(game: LiveGame | undefined): string | null {
  if (!game) {
    return null;
  }
  return game.pgn ? `pgn:${game.pgn}:${game.result}` : `fen:${game.fen}:${game.result}`;
}

/**
 * SIG-1658: keeps a Studio board with a `liveSource` synced with its broadcast round.
 * When `enabled`, registers the round in `useLiveStore`, pulls missed moves immediately,
 * and serializes subsequent pulls whenever `gamesByRound[roundId][gameId]` updates.
 */
export function useLiveFollow({
  boardId,
  roundId,
  gameId,
  enabled,
  onResult,
}: {
  boardId: string;
  roundId: string;
  gameId: string;
  enabled: boolean;
  onResult: (result: PullLiveMovesResult) => void;
}): void {
  const onResultRef = useRef(onResult);
  useEffect(() => {
    onResultRef.current = onResult;
  }, [onResult]);

  useEffect(() => {
    if (!enabled) {
      return;
    }

    const controller = new AbortController();
    let cancelled = false;
    let inFlight = false;
    let pending = false;

    const runPull = async () => {
      if (inFlight) {
        pending = true;
        return;
      }
      inFlight = true;
      try {
        do {
          pending = false;
          const result = await pullLiveMoves(boardId, controller.signal);
          if (cancelled || controller.signal.aborted) {
            return;
          }
          onResultRef.current(result);
          if (result.status === "diverged" || (result.status !== "error" && result.finished)) {
            pending = false;
            return;
          }
        } while (pending && !cancelled);
      } finally {
        inFlight = false;
      }
    };

    const live = useLiveStore.getState();
    live.followStudioRound(roundId);

    const unsubscribe = useLiveStore.subscribe((state, prev) => {
      const nextGame = state.gamesByRound[roundId]?.[gameId];
      if (!nextGame) {
        return;
      }
      if (gameKey(nextGame) !== gameKey(prev.gamesByRound[roundId]?.[gameId])) {
        void runPull();
      }
    });

    void runPull();

    return () => {
      cancelled = true;
      controller.abort();
      unsubscribe();
      useLiveStore.getState().unfollowStudioRound(roundId);
    };
  }, [boardId, roundId, gameId, enabled]);
}
