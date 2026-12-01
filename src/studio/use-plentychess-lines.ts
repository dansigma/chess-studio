"use client";

import { useEffect, useRef, useState } from "react";
import { createPlentyChessEngine, supportsPlentyChess } from "@/src/engine/plentychess";
import type { EngineInfo, StockfishEngine } from "@/src/engine/stockfish-client";

export type UsePlentyChessLinesOptions = {
  enabled: boolean;
  fen: string;
  depth: number;
  multiPv: number;
  threads: number;
  /** Bump to restart a finished search on the same position. */
  runId?: number;
};

/**
 * Keeps a dedicated PlentyChess worker in step with the active board position.
 * Lazily creates one engine per hook instance on first enable, stops on disable,
 * and disposes on unmount. Never touches `shared-engine.ts`.
 */
export function usePlentyChessLines({
  enabled,
  fen,
  depth,
  multiPv,
  threads,
  runId = 0,
}: UsePlentyChessLinesOptions): EngineInfo | null {
  const engineRef = useRef<StockfishEngine | null>(null);
  const unsubscribeRef = useRef<(() => void) | null>(null);
  const [info, setInfo] = useState<EngineInfo | null>(null);

  useEffect(() => {
    return () => {
      unsubscribeRef.current?.();
      unsubscribeRef.current = null;
      engineRef.current?.dispose();
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!enabled || !supportsPlentyChess()) {
      engineRef.current?.stopSearch();
      return;
    }
    if (!engineRef.current) {
      const engine = createPlentyChessEngine();
      engineRef.current = engine;
      unsubscribeRef.current = engine.subscribe(setInfo);
    }
    engineRef.current.analyze(fen, depth, multiPv, threads);
  }, [enabled, fen, depth, multiPv, threads, runId]);

  if (!info || info.fen !== fen) {
    return null;
  }
  return info;
}
