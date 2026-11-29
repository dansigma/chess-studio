import { Chess } from "chess.js";
import { materialPhase } from "./phase";
import type { MaiaChances, MaiaMove } from "./protocol";
import { computeDcp, MIN_PROB, scoreToEffectiveCp, transformDcp, type SfScore } from "./rerank";

const FEATURES = [
  "maia_log_p",
  "maia_rank",
  "policy_entropy",
  "top1_top2_gap",
  "outside_top5",
  "wp_loss",
  "tanh_dcp_100",
  "tanh_dcp_300",
  "wp_best",
  "abs_wp_best_m05",
  "abs_wp_best_m05_x_wp_loss",
  "d_wp_shallow_to_d10",
  "best_move_changed",
  "best_changed_x_wp_loss",
  "is_recapture",
  "capture_val",
  "is_check",
  "is_promotion",
  "is_king_move",
  "sf_top2_wp_gap",
  "band_norm",
  "phase_m05",
  "ply_norm",
  "maia_wp_minus_sf_wp",
  "band_x_wp_loss",
  "band_x_tanh100",
  "phase_x_wp_loss",
  "entropy_x_wp_loss",
  "outside_top5_x_wp_loss",
  "sf_top2_gap_x_is_sf_best",
  "maia_sf_wp_diff_x_wp_loss",
  "d_wp_d4_to_d10",
  "best_move_changed_d4",
  "is_capture",
];

export const V2_TOP_K = 5;
const WEIGHTS_URL = "/engine/maia/rerank-v2-23mft-mlp-v1.json";

export type RerankV2Weights = {
  mean: number[];
  std: number[];
  W1: number[][];
  b1: number[];
  W2: number[][];
  b2: number[];
  W3: number[];
  b3: number;
};

function vector(value: unknown, size: number): value is number[] {
  return Array.isArray(value) && value.length === size && value.every(Number.isFinite);
}

function matrix(value: unknown, rows: number, cols: number): value is number[][] {
  return Array.isArray(value) && value.length === rows && value.every((row) => vector(row, cols));
}

export function parseRerankV2Weights(value: unknown): RerankV2Weights {
  if (!value || typeof value !== "object") throw new Error("Invalid Maia v2 weights");
  const { type, features, mean, std, W1, b1, W2, b2, W3, b3 } = value as Record<string, unknown>;
  const f = FEATURES.length;
  const h = 64;
  if (
    type !== "mlp" || !Array.isArray(features) || features.length !== f ||
    !FEATURES.every((name, i) => name === features[i]) ||
    !vector(mean, f) || !vector(std, f) || std.some((n) => n <= 0) ||
    !matrix(W1, f, h) || !vector(b1, h) ||
    !matrix(W2, h, h) || !vector(b2, h) || !vector(W3, h) ||
    typeof b3 !== "number" || !Number.isFinite(b3)
  ) throw new Error("Invalid Maia v2 weights");
  return { mean, std, W1, b1, W2, b2, W3, b3 };
}

let weightsPromise: Promise<RerankV2Weights> | undefined;
export function loadRerankV2Weights(): Promise<RerankV2Weights> {
  return weightsPromise ??= fetch(WEIGHTS_URL, { signal: AbortSignal.timeout(8000) })
    .then((response) => {
      if (!response.ok) throw new Error(`Maia v2 weights request failed (${response.status})`);
      return response.json();
    })
    .then(parseRerankV2Weights)
    .catch((error: unknown) => {
      weightsPromise = undefined;
      throw error;
    });
}

export type RerankV2Stockfish = {
  best: string;
  bestD4?: string;
  bestD6?: string;
  scoresD4: Record<string, SfScore>;
  scoresD6: Record<string, SfScore>;
  scoresD10: Record<string, SfScore>;
};

export function v2Candidates(policy: readonly MaiaMove[], best: string): MaiaMove[] {
  const candidates = policy.slice(0, V2_TOP_K);
  const extra = policy.find(({ uci }) => uci === best);
  if (extra && !candidates.includes(extra)) candidates.push(extra);
  return candidates;
}

const CAPTURE_VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const logProb = (p: number) => Math.log(Math.max(p, MIN_PROB));

// Stockfish scores and Maia's expected score are both relative to the mover.
function winProbability(cp: number): number {
  const x = cp / 170;
  const z = Math.exp(-Math.abs(x));
  return x >= 0 ? 1 / (1 + z) : z / (1 + z);
}

export function extractRerankV2Features(
  fen: string,
  band: number,
  previousUci: string | undefined,
  policy: readonly MaiaMove[],
  chances: MaiaChances,
  sf: RerankV2Stockfish,
) {
  const board = new Chess(fen);
  const candidates = v2Candidates(policy, sf.best);
  const effectiveCp: Record<string, number> = {};
  for (const { uci } of candidates) {
    const score = sf.scoresD10[uci];
    if (score) effectiveCp[uci] = scoreToEffectiveCp(score);
  }
  const dcp = computeDcp(effectiveCp);
  const wp = Object.fromEntries(Object.entries(effectiveCp).map(([uci, cp]) => [uci, winProbability(cp)]));
  const [bestWp = 0.5, secondWp = bestWp] = Object.values(wp).sort((a, b) => b - a);
  const sfGap = bestWp - secondWp;
  const distanceFromEqual = Math.abs(bestWp - 0.5);

  const entropy = policy.reduce((sum, { prob }) => sum - prob * Math.log(Math.max(prob, 1e-12)), 0);
  const gap = policy.length > 1 ? logProb(policy[0].prob) - logProb(policy[1].prob) : 0;
  const shallowBest = sf.bestD6 ?? sf.bestD4;
  const bestChanged = Number(!!shallowBest && shallowBest !== sf.best);
  const bestChangedD4 = Number(!!sf.bestD4 && sf.bestD4 !== sf.best);
  const previousTo = previousUci?.slice(2, 4);
  const bandNorm = (band - 2200) / 400;
  const phase = materialPhase(fen) - 0.5;
  const fullmove = Number(fen.split(/\s+/)[5] ?? 1);
  const ply = (fullmove - 1) * 2 + Number(board.turn() === "b");
  const win = board.turn() === "w" ? chances.white : chances.black;
  const wpDiff = win + 0.5 * chances.draw - bestWp;
  const features = candidates.map(({ uci, prob }) => {
    const rank = policy.findIndex((move) => move.uci === uci);
    const outside = Number(rank >= V2_TOP_K);
    const wp10 = wp[uci] ?? bestWp;
    const loss = bestWp - wp10;
    const tanh100 = transformDcp(dcp[uci] ?? 0);
    const dWp = (score?: SfScore) => score ? wp10 - winProbability(scoreToEffectiveCp(score)) : 0;

    const move = board.move(uci);
    const givesCheck = board.isCheck();
    board.undo();
    const capture = Number(!!move.captured);
    const recapture = Number(!!capture && move.to === previousTo);
    const captureValue = move.captured ? CAPTURE_VALUE[move.captured] / 9 : 0;

    // Match the float32 feature matrix and log priors produced by features.py.
    return [
      logProb(prob), rank / 5, entropy, gap, outside,
      loss, tanh100, transformDcp(dcp[uci] ?? 0, "tanh", 300), bestWp,
      distanceFromEqual, distanceFromEqual * loss,
      dWp(sf.scoresD6[uci]), bestChanged, bestChanged * loss,
      recapture, captureValue, Number(givesCheck), Number(!!move.promotion),
      Number(move.piece === "k"), sfGap, bandNorm, phase, (ply - 40) / 40, wpDiff,
      bandNorm * loss, bandNorm * tanh100, phase * loss, (entropy - 1.5) * loss,
      outside * loss, sfGap * Number(uci === sf.best), wpDiff * loss,
      dWp(sf.scoresD4[uci]), bestChangedD4, capture,
    ].map(Math.fround);
  });
  const otherMass = Math.max(1 - candidates.reduce((sum, move) => sum + move.prob, 0), MIN_PROB);
  return { candidates, features, otherMass };
}

function tanhLayer(input: number[], weights: number[][], bias: number[]): number[] {
  return bias.map((value, j) => {
    for (let i = 0; i < input.length; i++) value += input[i] * weights[i][j];
    return Math.tanh(value);
  });
}

export function rerankV2Probs(
  model: RerankV2Weights,
  { candidates, features, otherMass }: ReturnType<typeof extractRerankV2Features>,
) {
  const logits = features.map((row, i) => {
    const x = row.map((value, j) => (value - model.mean[j]) / model.std[j]);
    const h1 = tanhLayer(x, model.W1, model.b1);
    const h2 = tanhLayer(h1, model.W2, model.b2);
    const score = h2.reduce((sum, value, j) => sum + value * model.W3[j], model.b3);
    return Math.fround(logProb(candidates[i].prob)) + score;
  });
  logits.push(logProb(otherMass));
  const peak = Math.max(...logits);
  const exps = logits.map((logit) => Math.exp(logit - peak));
  const sum = exps.reduce((total, exp) => total + exp, 0);
  if (!Number.isFinite(sum) || sum <= 0) throw new Error("Invalid Maia v2 probabilities");
  const otherProb = exps.pop()! / sum;
  return { candProbs: exps.map((exp) => exp / sum), otherProb };
}
