import { firstDueDate } from "./progress";
import type { VariationProgress } from "./types";

/** Chessable-style ladder: 4 h, 1 d, 3 d, 1 wk, 2 wk, 1 mo, 3 mo. */
export const REVIEW_LADDER_HOURS = [4, 24, 72, 168, 336, 720, 2160] as const;

export const MAX_REVIEW_LEVEL = REVIEW_LADDER_HOURS.length;

export type StudyStatus = "new" | "inProgress" | "learned" | "review";

const HOUR_MS = 3_600_000;

/** 32-bit FNV-1a of a string, as an unsigned number. */
function fnv1a32(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * SIG-1689: due date after `level`, optionally spread by a deterministic
 * jitter derived from `seed` (the move key) so moves learned together do
 * not all come due in the same minute. The jitter is in [-0.25, 0.25] of
 * the rung interval and depends only on `seed + level`, so the same move
 * always gets the same offset. Rung 1 (4 h) is capped at 6 h. Without a
 * seed the exact ladder value is returned.
 */
export function dueAfterLevel(level: number, now: Date, seed?: string): string {
  const clamped = Math.min(Math.max(level, 1), MAX_REVIEW_LEVEL);
  const baseHours = REVIEW_LADDER_HOURS[clamped - 1];
  if (!seed) {
    return new Date(now.getTime() + baseHours * HOUR_MS).toISOString();
  }
  const jitter = (fnv1a32(`${seed}:${clamped}`) / 4294967296) * 0.5 - 0.25;
  let hours = baseHours * (1 + jitter);
  if (clamped === 1) {
    hours = Math.min(hours, 6);
  }
  return new Date(now.getTime() + Math.round(hours * HOUR_MS)).toISOString();
}

/** Due moves take precedence over partial or full line mastery. */
export function studyStatus(progress: VariationProgress | undefined, now: Date): StudyStatus {
  const dueAt = firstDueDate(progress);
  if (dueAt && Date.parse(dueAt) <= now.getTime()) {
    return "review";
  }
  if (progress?.learned) {
    return "learned";
  }
  return progress?.studentMoves?.some((move) => move.progress) ? "inProgress" : "new";
}

/** First completion of a line: level 1, due in 4 h. */
export function afterFirstLearn(progress: VariationProgress, now: Date, seed?: string): VariationProgress {
  return {
    ...progress,
    learned: true,
    reviewLevel: 1,
    reviewDueAt: dueAfterLevel(1, now, seed),
    lastReviewedAt: now.toISOString(),
  };
}

/** A correct review climbs one rung (capped); a mistake drops back to the first. */
export function afterReview(
  progress: VariationProgress,
  result: { correct: boolean },
  now: Date,
  seed?: string,
): VariationProgress {
  const current = progress.reviewLevel ?? 0;
  const level = result.correct ? Math.min(current + 1, MAX_REVIEW_LEVEL) : 1;
  return {
    ...progress,
    reviewLevel: level,
    reviewDueAt: dueAfterLevel(level, now, seed),
    lastReviewedAt: now.toISOString(),
  };
}

/**
 * Finishing Treinar. A new line, or one just learned in this session, enters
 * the ladder at level 1 and stays at level 0 (due in 4 h) when the run had a
 * mistake. A line already on the ladder is reviewed normally: clean climbs a
 * rung, a mistake drops back to the first.
 */
export function afterTrain(
  progress: VariationProgress | undefined,
  result: { mistakes: number; learnedThisSession?: boolean },
  now: Date,
  seed?: string,
): VariationProgress {
  const current = progress ?? { step: 0, learned: false };
  if (result.learnedThisSession || studyStatus(current, now) === "new") {
    const first = afterFirstLearn(current, now, seed);
    return result.mistakes === 0 ? first : { ...first, reviewLevel: 0 };
  }
  return afterReview(current, { correct: result.mistakes === 0 }, now, seed);
}
