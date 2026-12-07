import { hasStartedLine } from "./progress";
import type { VariationProgress } from "./types";

export const LINE_STATUSES = ["notLearned", "learning", "mature", "difficult", "paused"] as const;
export type LineStatus = (typeof LINE_STATUSES)[number];

const RECENT_REVIEW_MS = 7 * 24 * 3_600_000;

export function lineStatus(line: VariationProgress | undefined, now: Date): LineStatus {
  if (line?.paused) return "paused";
  if (!hasStartedLine(line)) return "notLearned";

  const moves = line?.studentMoves;
  // SIG-1683: the started gate above already ignored shared-only progress,
  // but difficult and mature below deliberately keep using ALL moves,
  // shared trunk included — a started line is judged on every move it has.
  // The store tracks lifetime mistakes. A recent review on rung 0 or 1
  // identifies moves still struggling at the bottom of the ladder.
  let mistakes = 0;
  for (const { progress } of moves ?? []) {
    if (!progress?.lastReviewedAt || progress.reviewLevel > 1) continue;
    const age = now.getTime() - Date.parse(progress.lastReviewedAt);
    if (age >= 0 && age <= RECENT_REVIEW_MS) mistakes += progress.mistakeCount;
  }
  if (mistakes >= 3) return "difficult";
  if (line?.learned && (moves?.length
    ? moves.every(({ progress }) => (progress?.reviewLevel ?? 0) >= 5)
    : (line.reviewLevel ?? 0) >= 5)) return "mature";
  return "learning";
}
