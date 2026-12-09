"use client";

import { useLayoutEffect, useMemo } from "react";
import { getFenAt, getLastMove } from "@/src/chess/tree";
import {
  hydrateLocalSettingsOnce,
  selectActiveBoard,
  selectActiveBoardId,
  selectActivePathKey,
  useStudioStore,
  type BoardSession,
} from "@/src/store/studio-store";

/**
 * SIG-1729: components that read Studio settings but mount outside /studio
 * (lesson and puzzle boards, the course line editor) hydrate the persisted
 * settings once on mount — the root layout no longer does it for every route.
 * Layout effect so the saved theme/locale apply before first paint.
 */
export function useHydrateLocalSettingsOnce(): void {
  useLayoutEffect(() => {
    hydrateLocalSettingsOnce();
  }, []);
}

// SIG-857: all board lookups funnel through selectActiveBoard so components
// subscribe to the resolved board instead of repeating the find inline.
export function useActiveBoard(): BoardSession {
  return useStudioStore(selectActiveBoard);
}

export function useActiveBoardId(): string {
  return useStudioStore(selectActiveBoardId);
}

export function useActivePathKey(): string {
  return useStudioStore(selectActivePathKey);
}

export function useActiveFen(): string {
  return useStudioStore((state) => {
    const board = selectActiveBoard(state);
    return getFenAt(board.tree, board.path);
  });
}

export function useActiveLineFens(): readonly string[] {
  const line = useStudioStore((state) => {
    const { tree, path } = selectActiveBoard(state);
    const fens = [tree.startFen];
    let children = tree.children;
    for (const index of path) {
      const node = children[index];
      if (!node) break;
      fens.push(node.fen);
      children = node.children;
    }
    return fens.join("\n");
  });
  return useMemo(() => line.split("\n"), [line]);
}

export function useBoardFen(): string {
  return useStudioStore((state) => {
    if (state.enginePreview) {
      return state.enginePreview.fen;
    }
    const board = selectActiveBoard(state);
    return getFenAt(board.tree, board.path);
  });
}

export function useLastMoveSquares(): string {
  return useStudioStore((state) => {
    const board = selectActiveBoard(state);
    const move = getLastMove(board.tree, board.path);
    return move ? `${move.from}${move.to}` : "";
  });
}

export function useBoardLastMoveSquares(): string {
  return useStudioStore((state) => {
    if (state.enginePreview) {
      return state.enginePreview.lastMove;
    }
    const board = selectActiveBoard(state);
    const move = getLastMove(board.tree, board.path);
    return move ? `${move.from}${move.to}` : "";
  });
}

export function useSideToMove(): "w" | "b" {
  const fen = useActiveFen();
  return fen.split(" ")[1] === "b" ? "b" : "w";
}
