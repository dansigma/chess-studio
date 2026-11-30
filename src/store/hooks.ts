"use client";

import { useMemo } from "react";
import { XD_MAX_LINE_PLIES } from "@/src/lib/xd-database/client";
import { fenKey, getFenAt, getLastMove, START_FEN } from "@/src/chess/tree";
import {
  selectActiveBoard,
  selectActiveBoardId,
  selectActivePathKey,
  useStudioStore,
  type BoardSession,
} from "@/src/store/studio-store";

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

export function useActiveUciLine(enabled: boolean): string | undefined {
  return useStudioStore((state) => {
    if (!enabled) return undefined;
    const { tree, path } = selectActiveBoard(state);
    if (!path.length || path.length > XD_MAX_LINE_PLIES || fenKey(tree.startFen) !== fenKey(START_FEN)) return undefined;

    const moves: string[] = [];
    let children = tree.children;
    for (const index of path) {
      const node = children[index];
      if (!node) return undefined;
      moves.push(node.uci);
      children = node.children;
    }
    return moves.join(",");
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
