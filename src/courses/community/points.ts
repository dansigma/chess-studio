// SIG-1648: leaderboard points. The ranking itself is computed in the database
// (`course_leaderboard`); this mirrors its scoring so the student's own score
// can be shown instantly from local progress and so the rule is unit-tested.
//
//   all time : 1 point per learned move + 1 per review level reached (max 10)
//   week/month (last 7 / 30 days): 1 point per move learned or reviewed in the
//   window, judged by the move's `lastReviewedAt`.
import type { CourseMoveData } from "../move-progress.ts";

export type LeaderboardPeriod = "week" | "month" | "all";
export const LEADERBOARD_PERIODS: readonly LeaderboardPeriod[] = ["week", "month", "all"];
export const WINDOW_DAYS = { week: 7, month: 30 } as const;
export const MAX_REVIEW_LEVEL_POINTS = 10;
/** Nickname bounds, same as the table check constraint. */
export const NICKNAME_MIN = 2;
export const NICKNAME_MAX = 24;

export function cleanNickname(value: string): string | null {
  const nickname = value.trim().replace(/\s+/g, " ");
  return nickname.length >= NICKNAME_MIN && nickname.length <= NICKNAME_MAX ? nickname : null;
}

export function movePoints(
  move: CourseMoveData["moves"][string] | undefined,
  period: LeaderboardPeriod,
  now: Date,
): number {
  if (!move) return 0;
  if (period === "all") {
    return 1 + Math.min(Math.max(Math.floor(move.reviewLevel), 0), MAX_REVIEW_LEVEL_POINTS);
  }
  const reviewed = move.lastReviewedAt ? Date.parse(move.lastReviewedAt) : Number.NaN;
  return Number.isFinite(reviewed) && reviewed >= now.getTime() - WINDOW_DAYS[period] * 86_400_000 ? 1 : 0;
}

/** Points for a course, or for the given lines of one chapter. */
export function coursePoints(
  data: CourseMoveData | undefined,
  period: LeaderboardPeriod,
  now: Date,
  lineIds?: readonly string[],
): number {
  if (!data) return 0;
  const keys = new Set<string>();
  for (const id of lineIds ?? Object.keys(data.lines)) {
    for (const key of data.lines[id] ?? []) keys.add(key);
  }
  let total = 0;
  for (const key of keys) total += movePoints(data.moves[key], period, now);
  return total;
}
