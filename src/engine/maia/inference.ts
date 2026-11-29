import { Chess } from "chess.js";
import { encodeHistory, legalMoves } from "./encode";
import { clampMaiaElo, MAIA_DEFAULT_ELO, type MaiaChances, type MaiaPosition, type MaiaResult } from "./protocol";

/** One forward pass on a single position: move logits over the vocabulary, and the value head's
 * [loss, draw, win] logits for the side to move. */
export type RunMaiaModel = (
  tokens: Float32Array,
  elo: number,
  oppoElo?: number,
) => Promise<{ moveLogits: Float32Array; valueLogits: Float32Array }>;

function softmax(logits: readonly number[]): number[] {
  const peak = Math.max(...logits);
  const weights = logits.map((logit) => Math.exp(logit - peak));
  const sum = weights.reduce((total, weight) => total + weight, 0);
  return weights.map((weight) => weight / sum);
}

/** Value labels are [loss, draw, win] for the side to move (maia3 `wdl_from_value_logits`). */
export function chancesFromValue(valueLogits: Float32Array, sideToMove: "w" | "b"): MaiaChances | null {
  if (valueLogits.length < 3) return null;
  const [loss, draw, win] = softmax(Array.from(valueLogits.subarray(0, 3)));
  return sideToMove === "w" ? { white: win, draw, black: loss } : { white: loss, draw, black: win };
}

// The fine-tuned ONNX model clips integer Elo to this range.
function clampFineTunedElo(elo: number): number {
  return Number.isFinite(elo) ? Math.max(0, Math.min(5000, Math.round(elo))) : MAIA_DEFAULT_ELO;
}

export async function analyzeMaia({ fens, elo, oppoElo, lines, model }: MaiaPosition, run: RunMaiaModel): Promise<MaiaResult> {
  const fen = fens.at(-1);
  if (!fen) throw new Error("Maia requires a current position");
  const board = new Chess(fen);
  // Only "no legal move" ends the analysis: draw rules (fifty moves, repetition)
  // still leave moves a human could play.
  const legal = legalMoves(board);
  if (legal.length === 0) return { moves: [], chances: null };
  const tokens = encodeHistory(fens);
  const clampRating = model === "ft" ? clampFineTunedElo : clampMaiaElo;
  // Existing callers already select their model Elo.
  const { moveLogits: logits, valueLogits } = await (oppoElo === undefined
    ? run(tokens, elo)
    : run(tokens, clampRating(elo), clampRating(oppoElo)));
  if (legal.some(({ index }) => !(index < logits.length))) {
    throw new Error("Maia move vocabulary does not match the model output");
  }
  const probabilities = softmax(legal.map(({ index }) => logits[index]));
  const candidates = legal.map((move, index) => ({ ...move, prob: probabilities[index] }))
    .sort((a, b) => b.prob - a.prob);

  // The value head comes from the same pass: the position's chances cost nothing extra.
  return {
    moves: (model === "ft" ? candidates : candidates.slice(0, Math.max(5, lines))).map(({ uci, prob }) => ({ uci, prob })),
    chances: chancesFromValue(valueLogits, board.turn()),
  };
}
