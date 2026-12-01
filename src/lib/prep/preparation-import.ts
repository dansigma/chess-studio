import type { GameHeaders } from "@/src/chess/pgn";
import { getNodeAt, type GameTree, type Path, type TreeNode } from "@/src/chess/tree";

export const WEAPON_COMMENT_MARKER = "Avaliação (E) da surpresa vs. linha principal:";

export function hasWeaponComment(comment?: string): boolean {
  return Boolean(comment?.includes(WEAPON_COMMENT_MARKER) ||
    comment?.includes("Avaliação (E) da arma vs. linha principal:"));
}

export function preparationColor(board: {
  headers: GameHeaders;
  tree: GameTree;
  orientation: "white" | "black";
}) {
  const color = board.headers.PrepColor;
  if (color === "white" || color === "black") return color;
  const header = board.tree.startComment;
  if (!header?.startsWith("Jogador: ") || !header.includes("Versões da tabela e dos modelos:")) {
    return null;
  }

  // The generated weapon annotation follows a move played by the prepared side.
  // Older boards only stored that side as orientation, which the user can flip.
  const nodes = [...board.tree.children];
  for (const move of nodes) {
    if (hasWeaponComment(move.comment)) {
      return move.fen.split(" ")[1] === "b" ? "white" : "black";
    }
    nodes.push(...move.children);
  }
  return board.orientation;
}

// Copy human-readable annotations only, including for commands added by later prep builders.
function cleanComment(comment?: string) {
  return comment?.replace(/\[%[a-z][\w-]*\b[^\]]*\]/gi, "").trim() || undefined;
}

export function preparationImportTree(tree: GameTree, path: Path = []): GameTree | null {
  if (path.length && !getNodeAt(tree, path)) return null;

  function copy(children: TreeNode[], depth: number): TreeNode[] {
    const selected = depth < path.length ? children[path[depth]] : undefined;
    return (selected ? [selected] : children).map((move) => ({
      id: move.id,
      san: move.san,
      uci: move.uci,
      fen: move.fen,
      from: move.from,
      to: move.to,
      comment: cleanComment(move.comment),
      commentBefore: cleanComment(move.commentBefore),
      nags: move.nags?.slice(),
      children: copy(move.children, depth + 1),
    }));
  }

  return { startFen: tree.startFen, children: copy(tree.children, 0) };
}
