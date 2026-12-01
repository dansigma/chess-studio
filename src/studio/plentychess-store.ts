import { create } from "zustand";
import type { EngineInfo } from "@/src/engine/stockfish-client";

export type PlentyChessStoreState = {
  started: boolean;
  paused: boolean;
  runId: number;
  info: EngineInfo | null;
  setInfo: (info: EngineInfo | null) => void;
  togglePlay: (isRunning: boolean) => void;
  reset: () => void;
};

/**
 * Transient run state for the single PlentyChess worker so EnginePanel (inline)
 * and PlentyChessPanel (separate dock tab) stay in sync across view switches.
 */
export const usePlentyChessStore = create<PlentyChessStoreState>((set) => ({
  started: false,
  paused: true,
  runId: 0,
  info: null,
  setInfo: (info) => set({ info }),
  togglePlay: (isRunning) =>
    set((state) => {
      if (isRunning) {
        return { paused: true };
      }
      if (!state.started) {
        return { started: true, paused: false };
      }
      if (state.paused) {
        return { paused: false };
      }
      return { runId: state.runId + 1 };
    }),
  reset: () => set({ started: false, paused: true, runId: 0, info: null }),
}));
