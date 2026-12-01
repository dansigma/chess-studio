import { StockfishEngine, supportsEngineThreads } from "./stockfish-client";

export const PLENTYCHESS_WORKER_URL = "/engine/plentychess/plentychess-fb2e2b2-0179r.js";

export const PLENTYCHESS_INFO = {
  label: "PlentyChess",
  size: "71 MB",
} as const;

/** PlentyChess WASM has a 32-pthread pool; cap its search threads at 16. */
export const PLENTYCHESS_MAX_THREADS = 16;

/**
 * Allocate PlentyChess search threads from the remaining hardware cores so it
 * shares the CPU with Stockfish without exceeding the WASM pthread pool.
 */
export function plentychessThreads(engineThreads: number, cores: number): number {
  return Math.min(
    PLENTYCHESS_MAX_THREADS,
    Math.max(1, Math.min(engineThreads, cores - engineThreads)),
  );
}

/** PlentyChess WASM requires SharedArrayBuffer / cross-origin isolation. */
export function supportsPlentyChess(): boolean {
  return supportsEngineThreads();
}

/**
 * Create a standalone PlentyChess engine instance (never routed through
 * `shared-engine.ts`). Multi-threaded when cross-origin isolated, with WDL
 * disabled since PlentyChess does not support `UCI_ShowWDL`.
 */
export function createPlentyChessEngine(): StockfishEngine {
  return new StockfishEngine("lite", {
    workerUrl: PLENTYCHESS_WORKER_URL,
    threaded: true,
    showWdl: false,
  });
}
