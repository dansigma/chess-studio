import { applyMerge, type VariationMergeDecisions } from "@/src/chess/repertoire-merge";
import type { ModelGame } from "@/src/chess/model-games";
import { cloneTree, fenKey, type GameTree, type TreeNode } from "@/src/chess/tree";
import type { SiteLocale } from "@/src/i18n/locale";
import { updatePreparationHeader } from "./preparation-board";

const WEAPON_COMMENT_MARKER = "Avaliação (E) da arma vs. linha principal:";
const DROPPED_PATTERN = /\s*\(não joga mais desde \d{4}\)/g;
// The builder writes "Probabilidade: 45%." or "Probabilidade indisponível.".
const PROB_COMMENT_PATTERN = /Probabilidade(?::\s*(?:[\d.,]+%|indisponível)|\s+indisponível)\./;
const PERCENT_PT = new Intl.NumberFormat("pt-BR", { style: "percent", maximumFractionDigits: 1 });

export type ExtractedWeapon = {
  ply: number;
  fen: string;
  move: string;
  san: string;
};

export type PreparationReplySummary = {
  fen: string;
  moveNumber: number;
  color: "w" | "b";
  san: string;
  uci: string;
  probability: number;
};

export type PreparationDroppedReply = {
  fen: string;
  moveNumber: number;
  color: "w" | "b";
  san: string;
  uci: string;
};

export type PreparationRefreshSummary = {
  newGames: number;
  newReplies: PreparationReplySummary[];
  droppedReplies: PreparationDroppedReply[];
  probabilitiesUpdated: boolean;
};

export function droppedReplyLabel(year: number): string {
  return `(não joga mais desde ${year})`;
}

/** Extracts the trunk line and chosen weapons from an existing preparation board tree. */
export function extractPreparationWeapons(tree: GameTree, userColor: "white" | "black"): {
  lineMoves: string[];
  weapons: ExtractedWeapon[];
} {
  const userSide = userColor === "white" ? "w" : "b";
  const weapons: ExtractedWeapon[] = [];
  let longestPath: string[] = [];

  function walk(parentFen: string, children: readonly TreeNode[], ply: number, pathSans: string[]) {
    for (const node of children) {
      const nextPath = [...pathSans, node.san];
      const side = parentFen.split(" ")[1];
      if (side === userSide && node.comment?.includes(WEAPON_COMMENT_MARKER)) {
        weapons.push({ ply, fen: parentFen, move: node.uci, san: node.san });
        if (nextPath.length > longestPath.length) {
          longestPath = nextPath;
        }
      }
      walk(node.fen, node.children, ply + 1, nextPath);
    }
  }

  walk(tree.startFen, tree.children, 1, []);
  return { lineMoves: longestPath, weapons };
}

function indexByParentMove(tree: GameTree): Map<string, TreeNode> {
  const map = new Map<string, TreeNode>();
  function walk(parentFen: string, children: readonly TreeNode[]) {
    const key = fenKey(parentFen);
    for (const node of children) {
      const moveKey = `${key}:${node.uci}`;
      if (!map.has(moveKey)) map.set(moveKey, node);
      walk(node.fen, node.children);
    }
  }
  walk(tree.startFen, tree.children);
  return map;
}

function indexPositions(tree: GameTree): Map<string, { fen: string; children: TreeNode[] }> {
  const map = new Map<string, { fen: string; children: TreeNode[] }>();
  function walk(fen: string, children: TreeNode[]) {
    const key = fenKey(fen);
    const entry = map.get(key);
    if (entry) {
      entry.children.push(...children);
    } else {
      map.set(key, { fen, children: [...children] });
    }
    for (const child of children) {
      walk(child.fen, child.children);
    }
  }
  walk(tree.startFen, tree.children);
  return map;
}

/** Preserves existing `[%xdgames ...]` model games on matching nodes of a freshly built tree. */
export function preserveModelGames(existing: GameTree, fresh: GameTree): void {
  const existingByMove = indexByParentMove(existing);
  function walk(parentFen: string, children: TreeNode[]) {
    const key = fenKey(parentFen);
    for (const node of children) {
      const prior = existingByMove.get(`${key}:${node.uci}`);
      if (prior?.modelGames?.length && !node.modelGames?.length) {
        node.modelGames = prior.modelGames.map((g) => ({ ...g }));
      }
      walk(node.fen, node.children);
    }
  }
  walk(fresh.startFen, fresh.children);
}

/** Summarizes new games, new opponent replies, dropped replies, and probability changes before applying. */
export function summarizePreparationRefresh(
  existing: GameTree,
  fresh: GameTree,
  userColor: "white" | "black",
  newGames: number,
): PreparationRefreshSummary {
  const userSide = userColor === "white" ? "w" : "b";
  const existingPos = indexPositions(existing);
  const freshPos = indexPositions(fresh);

  const newReplies: PreparationReplySummary[] = [];
  const droppedReplies: PreparationDroppedReply[] = [];
  const seenNew = new Set<string>();
  const seenDropped = new Set<string>();
  let probabilitiesUpdated = false;

  for (const [key, freshEntry] of freshPos) {
    const parts = freshEntry.fen.split(" ");
    const turn = parts[1] as "w" | "b";
    if (turn === userSide) continue;

    const existingEntry = existingPos.get(key);
    if (!existingEntry) continue;

    const moveNumber = Number(parts[5] ?? "1");
    const existingByUci = new Map(existingEntry.children.map((child) => [child.uci, child]));
    const freshByUci = new Map(freshEntry.children.map((child) => [child.uci, child]));

    for (const fm of freshEntry.children) {
      const em = existingByUci.get(fm.uci);
      if (!em) {
        const replyKey = `${key}:${fm.uci}`;
        if (!seenNew.has(replyKey)) {
          seenNew.add(replyKey);
          newReplies.push({
            fen: freshEntry.fen,
            moveNumber,
            color: turn,
            san: fm.san,
            uci: fm.uci,
            probability: fm.probability ?? 0,
          });
        }
      } else if (
        fm.probability !== undefined &&
        em.probability !== undefined &&
        Math.round(fm.probability * 1000) !== Math.round(em.probability * 1000)
      ) {
        probabilitiesUpdated = true;
      }
    }

    if (freshEntry.children.length > 0) {
      for (const em of existingEntry.children) {
        if (em.probability === undefined) continue;
        if (!freshByUci.has(em.uci)) {
          const dropKey = `${key}:${em.uci}`;
          if (!seenDropped.has(dropKey)) {
            seenDropped.add(dropKey);
            droppedReplies.push({
              fen: existingEntry.fen,
              moveNumber,
              color: turn,
              san: em.san,
              uci: em.uci,
            });
          }
        }
      }
    }
  }

  return {
    newGames: Math.max(0, newGames),
    newReplies,
    droppedReplies,
    probabilitiesUpdated,
  };
}

function formatMoveLabel(moveNumber: number, color: "w" | "b", san: string): string {
  return `${moveNumber}${color === "w" ? "." : "..."}${san}`;
}

/** Formats a human-readable summary of a preparation refresh. */
export function formatPreparationRefreshSummary(summary: PreparationRefreshSummary, locale: SiteLocale): string {
  const parts: string[] = [];
  if (locale === "pt-br") {
    if (summary.newGames > 0) {
      parts.push(`${summary.newGames} ${summary.newGames === 1 ? "partida nova" : "partidas novas"}`);
    }
    if (summary.newReplies.length > 0) {
      const details = summary.newReplies
        .slice(0, 2)
        .map((r) => `${formatMoveLabel(r.moveNumber, r.color, r.san)}, ${Math.round(r.probability * 100)}%`)
        .join("; ");
      const count = summary.newReplies.length;
      parts.push(`${count} ${count === 1 ? "resposta nova dele" : "respostas novas dele"} (${details})`);
    }
    if (summary.droppedReplies.length > 0) {
      const details = summary.droppedReplies
        .slice(0, 2)
        .map((r) => formatMoveLabel(r.moveNumber, r.color, r.san))
        .join("; ");
      const count = summary.droppedReplies.length;
      parts.push(`${count} ${count === 1 ? "resposta que ele não joga mais" : "respostas que ele não joga mais"} (${details})`);
    }
    if (summary.probabilitiesUpdated) {
      parts.push("probabilidades atualizadas");
    }
    return parts.join(" · ") || "Nenhuma novidade encontrada";
  }

  if (summary.newGames > 0) {
    parts.push(`${summary.newGames} ${summary.newGames === 1 ? "new game" : "new games"}`);
  }
  if (summary.newReplies.length > 0) {
    const details = summary.newReplies
      .slice(0, 2)
      .map((r) => `${formatMoveLabel(r.moveNumber, r.color, r.san)}, ${Math.round(r.probability * 100)}%`)
      .join("; ");
    const count = summary.newReplies.length;
    parts.push(`${count} ${count === 1 ? "new opponent reply" : "new opponent replies"} (${details})`);
  }
  if (summary.droppedReplies.length > 0) {
    const details = summary.droppedReplies
      .slice(0, 2)
      .map((r) => formatMoveLabel(r.moveNumber, r.color, r.san))
      .join("; ");
    const count = summary.droppedReplies.length;
    parts.push(`${count} ${count === 1 ? "reply no longer played" : "replies no longer played"} (${details})`);
  }
  if (summary.probabilitiesUpdated) {
    parts.push("probabilities updated");
  }
  return parts.join(" · ") || "No new updates found";
}

export function updateProbabilityComment(comment: string | undefined, probability: number): string {
  const formatted = `Probabilidade: ${PERCENT_PT.format(probability)}.`;
  const cleaned = comment?.replace(DROPPED_PATTERN, "").trim();
  if (!cleaned) return formatted;
  if (PROB_COMMENT_PATTERN.test(cleaned)) {
    return cleaned.replace(PROB_COMMENT_PATTERN, formatted);
  }
  return `${cleaned} ${formatted}`;
}

function markDroppedComment(comment: string | undefined, year: number): string {
  const label = droppedReplyLabel(year);
  const base = comment?.replace(DROPPED_PATTERN, "").trim();
  const updated = base && PROB_COMMENT_PATTERN.test(base)
    ? base.replace(PROB_COMMENT_PATTERN, "Probabilidade: 0%.")
    : base;
  return updated ? `${updated} ${label}` : label;
}

/**
 * Prepares `existing` (with updated probabilities and dropped-reply labels) and
 * a deduplicated `mergeBook` so `planMerge` / `applyMerge` can merge user-side
 * conflicts and new branches without duplicating existing prep comments.
 */
export function prepareRefreshTrees(
  existing: GameTree,
  fresh: GameTree,
  userColor: "white" | "black",
  year: number = new Date().getFullYear(),
): { preparedExisting: GameTree; mergeBook: GameTree } {
  const userSide = userColor === "white" ? "w" : "b";
  const preparedExisting = cloneTree(existing);
  const mergeBook = cloneTree(fresh);
  const freshPos = indexPositions(fresh);
  const existingMoves = new Set<string>();

  function walkExisting(parentFen: string, children: TreeNode[]) {
    const key = fenKey(parentFen);
    const turn = parentFen.split(" ")[1];
    const freshEntry = freshPos.get(key);
    const freshByUci = freshEntry ? new Map(freshEntry.children.map((c) => [c.uci, c])) : null;

    for (const node of children) {
      existingMoves.add(`${key}:${node.uci}`);
      if (turn !== userSide && freshByUci) {
        const match = freshByUci.get(node.uci);
        if (match && match.probability !== undefined) {
          node.probability = match.probability;
          node.comment = updateProbabilityComment(node.comment, match.probability);
        } else if (!match && node.probability !== undefined && freshEntry && freshEntry.children.length > 0) {
          node.probability = 0;
          node.comment = markDroppedComment(node.comment, year);
        }
      }
      walkExisting(node.fen, node.children);
    }
  }
  walkExisting(preparedExisting.startFen, preparedExisting.children);

  function stripExistingComments(parentFen: string, children: TreeNode[]) {
    const key = fenKey(parentFen);
    for (const node of children) {
      if (existingMoves.has(`${key}:${node.uci}`)) {
        delete node.comment;
        delete node.commentBefore;
      }
      stripExistingComments(node.fen, node.children);
    }
  }
  stripExistingComments(mergeBook.startFen, mergeBook.children);

  return { preparedExisting, mergeBook };
}

/**
 * Applies a preparation refresh to `existing`, preserving user edits, model
 * games, resolving conflicts via `applyMerge`, labelling dropped replies, and
 * updating the header comment with the new game count and date.
 */
export function applyPreparationRefresh(
  existing: GameTree,
  fresh: GameTree,
  userColor: "white" | "black",
  update: { gameCount: number; updatedDate: string; versions?: readonly string[] },
  decisions: VariationMergeDecisions = {},
  year: number = Number(update.updatedDate.slice(0, 4)) || new Date().getFullYear(),
): { tree: GameTree; addedLines: number; keptConflicts: number } {
  const { preparedExisting, mergeBook } = prepareRefreshTrees(existing, fresh, userColor, year);
  const { tree, addedLines, keptConflicts } = applyMerge(preparedExisting, mergeBook, userColor, decisions, true);

  const freshByMove = indexByParentMove(fresh);
  const existingModelGames = new Map<string, ModelGame[]>();
  function collectModelGames(parentFen: string, children: readonly TreeNode[]) {
    const key = fenKey(parentFen);
    for (const node of children) {
      if (node.modelGames !== undefined) {
        existingModelGames.set(`${key}:${node.uci}`, node.modelGames);
      }
      collectModelGames(node.fen, node.children);
    }
  }
  collectModelGames(existing.startFen, existing.children);

  function syncMetadata(parentFen: string, children: TreeNode[]) {
    const key = fenKey(parentFen);
    for (const node of children) {
      const moveKey = `${key}:${node.uci}`;
      const freshNode = freshByMove.get(moveKey);
      if (node.probability === undefined && freshNode?.probability !== undefined) {
        node.probability = freshNode.probability;
      }
      const priorGames = existingModelGames.get(moveKey);
      if (priorGames?.length) {
        node.modelGames = priorGames.map((g) => ({ ...g }));
      } else if (node.modelGames === undefined && freshNode?.modelGames !== undefined) {
        node.modelGames = freshNode.modelGames.map((g) => ({ ...g }));
      }
      syncMetadata(node.fen, node.children);
    }
  }
  syncMetadata(tree.startFen, tree.children);

  tree.startComment = updatePreparationHeader(existing.startComment, update);
  return { tree, addedLines, keptConflicts };
}
