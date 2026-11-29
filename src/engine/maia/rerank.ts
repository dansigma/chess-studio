import type { EngineLine } from "@/src/engine/stockfish-client";
import type { MaiaMove } from "./protocol";

export const MATE_SCORE_BASE = 10000;
export const MIN_PROB = 1e-9;

export type SfScore = { kind: "cp" | "mate"; value: number };
export type RerankTransform = "tanh" | "clip";
export type RerankParams = {
  w: number;
  transform: RerankTransform;
  scale: number;
  minProb?: number;
};

/** Convert a UCI score ('cp' or 'mate', side-to-move perspective) to effective centipawns. */
export function scoreToEffectiveCp(score: SfScore): number {
  if (score.kind === "cp") return score.value;
  if (score.value > 0) return MATE_SCORE_BASE - score.value;
  if (score.value < 0) return -MATE_SCORE_BASE - score.value;
  return 0;
}

/** Compute centipawn loss dcp(m) >= 0 relative to the best candidate in the set. */
export function computeDcp(scoresByMove: Readonly<Record<string, number>>): Record<string, number> {
  const entries = Object.entries(scoresByMove);
  if (entries.length === 0) return {};
  let best = -Infinity;
  for (const [, score] of entries) {
    if (score > best) best = score;
  }
  const out: Record<string, number> = {};
  for (const [uci, score] of entries) {
    out[uci] = Math.max(0, best - score);
  }
  return out;
}

/** Bounded non-negative penalty transform f(dcp) >= 0. */
export function transformDcp(dcp: number, transform: RerankTransform = "tanh", scale = 100): number {
  if (dcp <= 0) return 0;
  if (transform === "tanh") return Math.tanh(dcp / scale);
  return Math.min(dcp, scale) / scale;
}

/**
 * Re-rank top-K Maia moves using Stockfish scores and preserve top-K total mass.
 * Handles partial scores: unscored moves get dcp=0 relative to the best scored move.
 */
export function rerankTopK(
  topk: readonly MaiaMove[],
  sfScores: Readonly<Record<string, SfScore>>,
  { w, transform, scale, minProb = MIN_PROB }: RerankParams,
): MaiaMove[] {
  if (topk.length === 0) return [];

  const effScores: Record<string, number> = {};
  let scoredCount = 0;
  for (const { uci } of topk) {
    const score = sfScores[uci];
    if (score) {
      effScores[uci] = scoreToEffectiveCp(score);
      scoredCount += 1;
    }
  }

  let dcpMap: Record<string, number>;
  if (scoredCount === topk.length) {
    dcpMap = computeDcp(effScores);
  } else if (scoredCount > 0) {
    const bestAvail = Math.max(...Object.values(effScores));
    dcpMap = {};
    for (const { uci } of topk) {
      dcpMap[uci] = uci in effScores ? Math.max(0, bestAvail - effScores[uci]) : 0;
    }
  } else {
    dcpMap = {};
    for (const { uci } of topk) {
      dcpMap[uci] = 0;
    }
  }

  let sTopk = 0;
  const logU: number[] = [];
  for (const { uci, prob } of topk) {
    sTopk += prob;
    const lp = Math.log(Math.max(prob, minProb));
    const pen = transformDcp(dcpMap[uci], transform, scale);
    logU.push(lp + w * pen);
  }

  const maxLu = Math.max(...logU);
  const exps = logU.map((lu) => Math.exp(lu - maxLu));
  const sumExps = exps.reduce((acc, v) => acc + v, 0);
  if (!(sumExps > 0)) {
    return topk.map((m) => ({ ...m }));
  }

  return topk
    .map((m, i) => ({ uci: m.uci, prob: (sTopk * exps[i]) / sumExps }))
    .sort((a, b) => b.prob - a.prob);
}

/**
 * Re-rank the top-K moves while keeping moves outside top-K at their original
 * Maia probability, then sort the combined list descending by probability.
 */
export function rerankMoves(
  moves: readonly MaiaMove[],
  sfScores: Readonly<Record<string, SfScore>>,
  params: RerankParams,
  k = 5,
): MaiaMove[] {
  const topk = moves.slice(0, k);
  const outside = moves.slice(k);
  const reranked = rerankTopK(topk, sfScores, params);
  return [...reranked, ...outside].sort((a, b) => b.prob - a.prob);
}

/**
 * Extract per-candidate Stockfish scores from EngineLine[] (MultiPV output).
 * Ignores bound lines when an exact score exists for the same move, and prefers
 * higher depth.
 */
export function extractSfScores(lines: readonly EngineLine[]): Record<string, SfScore> {
  const best: Record<string, { score: SfScore; exact: boolean; depth: number }> = {};
  for (const line of lines) {
    const uci = line.pvUci[0];
    if (!uci) continue;
    let score: SfScore | null = null;
    if (line.mate !== null) {
      score = { kind: "mate", value: line.mate };
    } else if (line.scoreCp !== null) {
      score = { kind: "cp", value: line.scoreCp };
    }
    if (!score) continue;

    const exact = line.bound === null;
    const prev = best[uci];
    if (
      !prev ||
      (exact && !prev.exact) ||
      (exact === prev.exact && line.depth >= prev.depth)
    ) {
      best[uci] = { score, exact, depth: line.depth };
    }
  }

  const out: Record<string, SfScore> = {};
  for (const [uci, entry] of Object.entries(best)) {
    out[uci] = entry.score;
  }
  return out;
}
