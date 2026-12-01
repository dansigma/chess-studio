"use client";

import { useEffect } from "react";
import { PLENTYCHESS_MAX_THREADS, supportsPlentyChess } from "@/src/engine/plentychess";
import { maxHardwareThreads } from "@/src/engine/stockfish-client";
import { useActiveFen } from "@/src/store/hooks";
import { useStudioStore } from "@/src/store/studio-store";
import { usePlentyChessLines } from "./use-plentychess-lines";
import { usePlentyChessStore } from "./plentychess-store";

/**
 * Owns the single PlentyChess engine hook at the Studio level so moving
 * PlentyChess between the Engine tab and its own dock tab keeps the worker
 * and active search alive without recreating it.
 */
export function PlentyChessRunner({ mobile = false }: { mobile?: boolean } = {}) {
  const fen = useActiveFen();
  const inStudio = useStudioStore((state) => state.workspaceView === "studio");
  const retryActive = useStudioStore((state) => state.retry.active);
  const plentychessEnabled = useStudioStore((state) => state.settings.plentychessEnabled);
  const plentychessDepth = useStudioStore((state) => state.settings.plentychessDepth);
  const plentychessLines = useStudioStore((state) => state.settings.plentychessLines);
  const plentychessThreadsSetting = useStudioStore((state) => state.settings.plentychessThreads);

  const started = usePlentyChessStore((state) => state.started);
  const paused = usePlentyChessStore((state) => state.paused);
  const runId = usePlentyChessStore((state) => state.runId);
  const setInfo = usePlentyChessStore((state) => state.setInfo);

  const available = !mobile && supportsPlentyChess();
  const running = plentychessEnabled && available && inStudio && !retryActive && started && !paused;
  const maxCores = Math.min(maxHardwareThreads(), PLENTYCHESS_MAX_THREADS);
  const threads = Math.min(plentychessThreadsSetting, maxCores);

  const info = usePlentyChessLines({
    enabled: running,
    fen,
    depth: plentychessDepth,
    multiPv: plentychessLines,
    threads,
    runId,
  });

  useEffect(() => {
    setInfo(info);
  }, [info, setInfo]);

  useEffect(() => () => setInfo(null), [setInfo]);

  return null;
}
