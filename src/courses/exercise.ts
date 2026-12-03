// SIG-1647: an exercise is a line whose PGN starts from a set-up position.
import { positionProblem } from "@/src/chess/setup-fen";

/** PGN of an empty exercise at `fen` (the author adds the solution moves on the board). */
export function exercisePgn(fen: string): string {
  return `[SetUp "1"]\n[FEN "${fen.trim()}"]\n\n*`;
}

export function exercisePositionProblem(fen: string): boolean {
  return Boolean(positionProblem(fen));
}
