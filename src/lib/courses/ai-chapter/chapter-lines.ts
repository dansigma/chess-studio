// SIG-1672 (epic SIG-1666, step 6/7): pure chapter-line generation, budget
// presets, tree branch pruning, and PGN export for the AI chapter generator.
//
// Design choices:
// - Budget presets define concrete depth, node count, and default line cap
//   (15 / 20 / 25 lines) for small, medium, and large chapters.
// - Every root-to-leaf path in `ChapterTree` becomes a standalone trainable
//   line so it can be studied independently:
//     1. Main line first (following the primary `role === "main"` child).
//     2. Opponent deviations ordered by frequency (`divergenceRootShare`, then
//        `divergenceGames` descending).
//     3. Trap lines (any path containing a `role === "trap"` node) ordered by
//        trap relevance descending, titled `"Armadilha: <move>?"` (pt-br) or
//        `"Trap: <move>?"` (en).
// - Non-trap lines are titled at their first divergence point (up to 3 plies,
//   e.g. `"5.Bg5 Ne4 6.Nxe4"`), with deeper divergence moves appended if a
//   branch splits again.
// - Trunk comments (including the root comment) are repeated in every line.
// - Exported PGN uses `[Event "<chapterTitle>"]` and `[Chapter "<lineTitle>"]`
//   so `variationsFromChapterPgn(..., { split: false, titleFormat: "headers" })`
//   imports every line with its exact title and comments.

import { Chess } from "chess.js";
import { exportPgn } from "@/src/chess/pgn";
import { START_FEN, createEmptyTree, newNodeId, type GameTree, type TreeNode } from "@/src/chess/tree";
import type { CourseLanguage } from "@/src/courses/types";
import { formatMoveLabel } from "./chapter-pack";
import type { ChapterTree, ChapterTreeNode } from "./types";

export type ChapterBudgetPresetId = "small" | "medium" | "large";

export type ChapterBudgetPreset = {
  id: ChapterBudgetPresetId;
  maxDepth: number;
  maxNodes: number;
  maxLines: number;
};

/**
 * Budget presets for the AI chapter generator:
 * - small:  depth 8,  80 nodes,  up to 15 lines
 * - medium: depth 12, 180 nodes, up to 20 lines
 * - large:  depth 16, 320 nodes, up to 25 lines
 */
export const CHAPTER_BUDGET_PRESETS: Readonly<Record<ChapterBudgetPresetId, ChapterBudgetPreset>> = {
  small: { id: "small", maxDepth: 8, maxNodes: 80, maxLines: 15 },
  medium: { id: "medium", maxDepth: 12, maxNodes: 180, maxLines: 20 },
  large: { id: "large", maxDepth: 16, maxNodes: 320, maxLines: 25 },
};

export const CHAPTER_BUDGET_PRESET_IDS: readonly ChapterBudgetPresetId[] = ["small", "medium", "large"];

export function isBudgetPresetId(value: string): value is ChapterBudgetPresetId {
  return value === "small" || value === "medium" || value === "large";
}

export type GeneratedChapterLine = {
  id: string;
  title: string;
  isMain: boolean;
  isTrap: boolean;
  divergenceGames: number;
  divergenceRootShare: number;
  trapRelevance: number;
  leafPackId: string;
  movesCount: number;
  pgn: string;
};

/**
 * Maps every `ChapterTreeNode.id` (BFS id `n0`, `n1`, ...) to its stable
 * `ChapterPackNode.id` (`"root"` or UCI path `"c1g5/f6e4"`).
 */
export function buildPackIdMap(root: ChapterTreeNode): Map<string, string> {
  const map = new Map<string, string>();
  function walk(node: ChapterTreeNode, prefix: string | null) {
    const packId = node.move === null ? "root" : prefix ? `${prefix}/${node.move.uci}` : node.move.uci;
    map.set(node.id, packId);
    for (const child of node.children) {
      walk(child, packId === "root" ? "" : packId);
    }
  }
  walk(root, null);
  return map;
}

/** Finds a node in `tree` by its pack node id (`"root"` or UCI path). */
export function findTreeNodeByPackId(tree: ChapterTree, packNodeId: string): ChapterTreeNode | null {
  if (packNodeId === "root") return tree.root;
  const parts = packNodeId.split("/").filter(Boolean);
  let current: ChapterTreeNode | undefined = tree.root;
  for (const uci of parts) {
    current = current.children.find((child) => child.move?.uci === uci);
    if (!current) return null;
  }
  return current ?? null;
}

function flattenNodes(root: ChapterTreeNode): ChapterTreeNode[] {
  const out: ChapterTreeNode[] = [];
  const stack: ChapterTreeNode[] = [root];
  while (stack.length > 0) {
    const node = stack.pop()!;
    out.push(node);
    for (let i = node.children.length - 1; i >= 0; i -= 1) {
      stack.push(node.children[i]);
    }
  }
  return out;
}

/**
 * Immutably removes a non-root node (and its entire subtree) from `tree`,
 * returning a new `ChapterTree` with updated stats and the set of removed
 * pack node IDs. Pruning `"root"` is a no-op.
 */
export function pruneChapterTreeBranch(
  tree: ChapterTree,
  targetPackId: string,
): { tree: ChapterTree; removedPackIds: string[] } {
  if (targetPackId === "root") {
    return { tree, removedPackIds: [] };
  }
  const removedPackIds: string[] = [];

  function collectPackIds(node: ChapterTreeNode, packId: string) {
    removedPackIds.push(packId);
    for (const child of node.children) {
      if (!child.move) continue;
      collectPackIds(child, packId === "root" ? child.move.uci : `${packId}/${child.move.uci}`);
    }
  }

  function clonePruning(node: ChapterTreeNode, packId: string): ChapterTreeNode {
    const nextChildren: ChapterTreeNode[] = [];
    for (const child of node.children) {
      const childPackId = child.move
        ? (packId === "root" ? child.move.uci : `${packId}/${child.move.uci}`)
        : child.id;
      if (childPackId === targetPackId) {
        collectPackIds(child, childPackId);
        continue;
      }
      nextChildren.push(clonePruning(child, childPackId));
    }
    return { ...node, children: nextChildren };
  }

  const nextRoot = clonePruning(tree.root, "root");
  if (removedPackIds.length === 0) {
    return { tree, removedPackIds: [] };
  }
  const flat = flattenNodes(nextRoot);
  return {
    removedPackIds,
    tree: {
      ...tree,
      root: nextRoot,
      stats: {
        ...tree.stats,
        nodes: flat.length,
        leaves: flat.filter((n) => n.children.length === 0).length,
        transpositions: flat.filter((n) => n.transposesTo !== null).length,
        traps: flat.filter((n) => n.role === "trap").length,
        popularTraps: flat.filter((n) => n.trap?.popular === true).length,
        refutationNodes: flat.filter((n) => n.role === "refutation").length,
      },
    },
  };
}

/**
 * Picks the primary main-line child of `node`:
 * - On our turn: first `role === "main"` child.
 * - On opponent's turn: `role === "main"` child with highest `games` (tie-broken
 *   by existing order). Matches `splitChapterPack` in `chapter-pack.ts`.
 */
function primaryMainChild(node: ChapterTreeNode): ChapterTreeNode | null {
  const mainChildren = node.children.filter((c) => c.role === "main");
  if (mainChildren.length === 0) {
    return null;
  }
  if (node.isOurTurn) {
    return mainChildren[0];
  }
  let best = mainChildren[0];
  for (let i = 1; i < mainChildren.length; i += 1) {
    if (mainChildren[i].games > best.games) {
      best = mainChildren[i];
    }
  }
  return best;
}

function formatDivergenceTitle(
  path: readonly ChapterTreeNode[],
  divergenceIndices: readonly number[],
  language: CourseLanguage,
): string {
  // `path[0]` is `tree.root`; moves start at index 1.
  if (path.length <= 1) {
    return language === "pt-br" ? "Linha principal" : "Main line";
  }
  const start = divergenceIndices[0] ?? 1;
  const end = Math.min(path.length - 1, start + 2);
  const parts: string[] = [];

  const formatStep = (index: number, forceNumber: boolean) => {
    const parentFen = path[index - 1].fen;
    const san = path[index].move?.san ?? "";
    const white = parentFen.split(" ")[1] !== "b";
    if (white || forceNumber) {
      return formatMoveLabel(parentFen, san).label;
    }
    return san;
  };

  for (let i = start; i <= end; i += 1) {
    parts.push(formatStep(i, i === start));
  }
  for (const extra of divergenceIndices) {
    if (extra > end && extra < path.length) {
      parts.push(formatStep(extra, true));
    }
  }
  return parts.join(" ").slice(0, 120);
}

function formatTrapTitle(
  parentFen: string,
  trapSan: string,
  language: CourseLanguage,
): string {
  const moveLabel = formatMoveLabel(parentFen, trapSan).label;
  const withMark = /[?!]$/.test(moveLabel) ? moveLabel : `${moveLabel}?`;
  const prefix = language === "pt-br" ? "Armadilha" : "Trap";
  return `${prefix}: ${withMark}`.slice(0, 120);
}

function buildLineGameTree(
  tree: ChapterTree,
  path: readonly ChapterTreeNode[],
  packIds: ReadonlyMap<string, string>,
  comments: Readonly<Record<string, string>>,
): { gameTree: GameTree; movesCount: number } {
  const hasRootMoves = tree.rootMoves.length > 0;
  const startFen = hasRootMoves ? START_FEN : tree.startFen;
  const gameTree = createEmptyTree(startFen);
  const chess = new Chess(startFen);
  let cursor: TreeNode | null = null;
  let movesCount = 0;

  const appendMove = (san: string, commentText: string | undefined) => {
    const played = chess.move(san);
    if (!played) return;
    const node: TreeNode = {
      id: newNodeId(),
      san: played.san,
      uci: played.lan,
      from: played.from,
      to: played.to,
      fen: chess.fen(),
      children: [],
      ...(commentText ? { comment: commentText } : {}),
    };
    if (cursor) {
      cursor.children.push(node);
    } else {
      gameTree.children.push(node);
    }
    cursor = node;
    movesCount += 1;
  };

  const rootComment = comments.root?.trim() || undefined;
  if (hasRootMoves) {
    for (let i = 0; i < tree.rootMoves.length; i += 1) {
      const isLastRoot = i === tree.rootMoves.length - 1;
      appendMove(tree.rootMoves[i], isLastRoot ? rootComment : undefined);
    }
  } else if (rootComment) {
    gameTree.startComment = rootComment;
  }

  for (let i = 1; i < path.length; i += 1) {
    const step = path[i];
    if (!step.move) continue;
    const packId = packIds.get(step.id);
    const comment = packId ? comments[packId]?.trim() || undefined : undefined;
    appendMove(step.move.san, comment);
  }

  return { gameTree, movesCount };
}

export type BuildChapterLinesOptions = {
  language: CourseLanguage;
  maxLines?: number;
  chapterTitle?: string;
};

/**
 * Turns a `ChapterTree` + node comments into ordered, capped, standalone
 * trainable lines with titles and PGNs.
 */
export function buildChapterLines(
  tree: ChapterTree,
  comments: Readonly<Record<string, string>>,
  options: BuildChapterLinesOptions,
): GeneratedChapterLine[] {
  const maxLines = Math.max(1, Math.floor(options.maxLines ?? CHAPTER_BUDGET_PRESETS.medium.maxLines));
  const chapterTitle = (options.chapterTitle?.trim() || tree.rootLine.trim() || "Chapter").slice(0, 120);
  const packIds = buildPackIdMap(tree.root);

  type RawLine = {
    path: ChapterTreeNode[];
    isMain: boolean;
    trapIndex: number;
    divergenceIndices: number[];
    divergenceGames: number;
    divergenceRootShare: number;
    trapRelevance: number;
    dfsOrder: number;
  };

  const rawLines: RawLine[] = [];

  function dfs(
    node: ChapterTreeNode,
    path: ChapterTreeNode[],
    stillMain: boolean,
    trapIndex: number,
    divergenceIndices: number[],
    divergenceGames: number,
    divergenceRootShare: number,
  ) {
    if (node.children.length === 0) {
      const trapNode = trapIndex >= 0 ? path[trapIndex] : null;
      rawLines.push({
        path: [...path],
        isMain: stillMain && trapIndex < 0,
        trapIndex,
        divergenceIndices: [...divergenceIndices],
        divergenceGames,
        divergenceRootShare,
        trapRelevance: trapNode?.trap?.relevance ?? 0,
        dfsOrder: rawLines.length,
      });
      return;
    }

    const primary = primaryMainChild(node);
    // Walk primary child first, then remaining main/non-trap children by games desc, then traps.
    const orderedChildren = [...node.children].sort((a, b) => {
      if (a === primary) return -1;
      if (b === primary) return 1;
      const aTrap = a.role === "trap" ? 1 : 0;
      const bTrap = b.role === "trap" ? 1 : 0;
      if (aTrap !== bTrap) return aTrap - bTrap;
      return b.games - a.games;
    });

    for (const child of orderedChildren) {
      const nextIndex = path.length;
      const isPrimary = primary !== null ? child === primary : orderedChildren[0] === child;
      const childIsTrap = child.role === "trap";
      const nextTrapIndex = trapIndex >= 0 ? trapIndex : childIsTrap ? nextIndex : -1;
      const divergedHere = !isPrimary && !childIsTrap && node.children.length > 1;
      const nextDivergences = divergedHere ? [...divergenceIndices, nextIndex] : divergenceIndices;
      const nextDivGames = divergenceIndices.length === 0 && divergedHere ? child.games : divergenceGames;
      const nextDivShare = divergenceIndices.length === 0 && divergedHere ? child.rootShare : divergenceRootShare;

      path.push(child);
      dfs(
        child,
        path,
        stillMain && isPrimary && !childIsTrap,
        nextTrapIndex,
        nextDivergences,
        nextDivGames,
        nextDivShare,
      );
      path.pop();
    }
  }

  dfs(tree.root, [tree.root], true, -1, [], tree.root.games, 1);

  // Order:
  // 1. Main line first
  // 2. Non-trap opponent deviations by frequency (rootShare desc, games desc)
  // 3. Trap lines by trap relevance desc (then rootShare desc, games desc)
  // Display rank: main, deviations, traps.
  const displayRank = (line: RawLine) => {
    if (line.isMain) return 0;
    return line.trapIndex < 0 ? 1 : 2;
  };
  rawLines.sort((a, b) => {
    const rDiff = displayRank(a) - displayRank(b);
    if (rDiff !== 0) return rDiff;
    if (a.trapIndex >= 0 && b.trapIndex >= 0) {
      return (
        b.trapRelevance - a.trapRelevance ||
        b.divergenceRootShare - a.divergenceRootShare ||
        b.divergenceGames - a.divergenceGames ||
        a.dfsOrder - b.dfsOrder
      );
    }
    return (
      b.divergenceRootShare - a.divergenceRootShare ||
      b.divergenceGames - a.divergenceGames ||
      a.dfsOrder - b.dfsOrder
    );
  });

  // The cap picks the main line, then the traps (already bounded by the tree's
  // per-chapter trap limit), then deviations by frequency, and keeps the
  // display order above. Traps listed last would otherwise be the first lines
  // cut on a busy tree.
  // Pick rank: main, traps, deviations; ties keep the display order.
  const pickRank = (line: RawLine) => {
    if (line.isMain) return 0;
    return line.trapIndex >= 0 ? 1 : 2;
  };
  const displayIndex = new Map(rawLines.map((line, index) => [line, index]));
  const picked = new Set(
    [...rawLines]
      .sort((x, y) => pickRank(x) - pickRank(y) || displayIndex.get(x)! - displayIndex.get(y)!)
      .slice(0, maxLines),
  );
  const capped = rawLines.filter((line) => picked.has(line));

  return capped.map((line, index) => {
    const leaf = line.path[line.path.length - 1];
    const leafPackId = packIds.get(leaf.id) ?? `line-${index}`;
    const isTrap = line.trapIndex >= 0;
    let title: string;
    if (isTrap) {
      const trapNode = line.path[line.trapIndex];
      const parentFen = line.path[line.trapIndex - 1].fen;
      title = formatTrapTitle(parentFen, trapNode.move?.san ?? "", options.language);
    } else {
      title = formatDivergenceTitle(line.path, line.divergenceIndices, options.language);
    }
    const { gameTree, movesCount } = buildLineGameTree(tree, line.path, packIds, comments);
    const pgn = exportPgn(gameTree, {
      Event: chapterTitle,
      Chapter: title,
      Result: "*",
    }).trim();

    return {
      id: `${leafPackId}#${index}`,
      title,
      isMain: line.isMain,
      isTrap,
      divergenceGames: line.divergenceGames,
      divergenceRootShare: line.divergenceRootShare,
      trapRelevance: line.trapRelevance,
      leafPackId,
      movesCount,
      pgn,
    };
  });
}

/** Joins generated chapter lines into a single multi-game PGN string. */
export function chapterLinesToPgn(lines: readonly Pick<GeneratedChapterLine, "pgn">[]): string {
  return lines
    .map((line) => line.pgn.trim())
    .filter(Boolean)
    .join("\n\n");
}
