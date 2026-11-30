import type { RepertoireScopeFilter } from "./repertoire-scope";
import { sideFromFen } from "./move-notation";
import { getDueRepertoireMoves, repertoireMoves, type SpacedRepetitionItem } from "./repertoire";
import { getFenAt, getNodeAt, type GameTree, type Path } from "./tree";

export type TrainingAttempt =
  | { kind: "accepted"; path: Path }
  | { kind: "refused" }
  | { kind: "complete" };

export function trainingAttempt(tree: GameTree, path: Path, uci: string, filter?: RepertoireScopeFilter): TrainingAttempt {
  const moves = repertoireMoves(tree, path, filter);
  if (moves.length === 0) {
    return { kind: "complete" };
  }
  const match = moves.find((move) => move.uci === uci);
  if (!match || !getNodeAt(tree, match.path)) {
    return { kind: "refused" };
  }
  return { kind: "accepted", path: match.path };
}

type Color = "w" | "b";

export const PREPARATION_TRAINING_TAG = "OpponentPreparation";

export function usesWeightedTraining(board: {
  headers: Record<string, string>;
  repertoireColor?: "white" | "black" | null;
  tree: GameTree;
}): boolean {
  if (board.repertoireColor) return false;
  // Boards saved before the PGN tag carry the original builder's summary.
  const summary = board.tree.startComment;
  return board.headers[PREPARATION_TRAINING_TAG] === "1" ||
    (summary?.startsWith("Jogador: ") === true && summary.includes("Versões da tabela e dos modelos: "));
}

export function trainingColor(board: {
  repertoireColor?: "white" | "black" | null;
  orientation: "white" | "black";
}): Color {
  return (board.repertoireColor ?? board.orientation) === "black" ? "b" : "w";
}

export function pickOpponentReply(
  tree: GameTree,
  path: Path,
  progress: Record<string, SpacedRepetitionItem>,
  rng: () => number = Math.random,
  filter?: RepertoireScopeFilter,
  weighted = false,
): Path | null {
  const replies = repertoireMoves(tree, path, filter);
  const useProbabilities = weighted && replies.some(({ path }) => getNodeAt(tree, path)?.probability !== undefined);
  const userColor = sideFromFen(getFenAt(tree, path)) === "w" ? "b" : "w";
  const now = new Date();
  let bestScore = -1;
  let bestPaths: Path[] = [];
  let totalWeight = 0;
  const weightedPaths: { path: Path; cumulativeWeight: number }[] = [];

  for (const move of replies) {
    const node = getNodeAt(tree, move.path);
    if (!node) {
      continue;
    }
    const score = getDueRepertoireMoves(
      { startFen: node.fen, children: node.children },
      progress,
      userColor,
      now,
      filter && ((path, fen) => filter([...move.path, ...path], fen)),
    ).length;
    if (useProbabilities) {
      if (score === 0) continue;
      const weight = node.probability ?? 0;
      if (weight > 0) {
        totalWeight += weight;
        weightedPaths.push({ path: move.path, cumulativeWeight: totalWeight });
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestPaths = [move.path];
    } else if (score === bestScore) {
      bestPaths.push(move.path);
    }
  }

  if (weightedPaths.length > 0) {
    if (weightedPaths.length === 1) return weightedPaths[0].path;
    const roll = rng() * totalWeight;
    return weightedPaths.find(({ cumulativeWeight }) => roll < cumulativeWeight)?.path ??
      weightedPaths[weightedPaths.length - 1].path;
  }

  // A forced reply can have a model probability of zero. If there is no
  // positive weight left, use the due-move scores of the remaining replies.
  if (bestPaths.length <= 1) {
    return bestPaths[0] ?? null;
  }
  return bestPaths[Math.floor(rng() * bestPaths.length)];
}
