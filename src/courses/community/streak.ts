// SIG-1648: study streak. A "day" is the student's local calendar date
// (YYYY-MM-DD). Activity days are stored in the per-move progress JSON
// (`course_move_progress.data.activityDays`, no migration) so the streak
// follows the account across devices; days derived from the schedules already
// saved (`lastReviewedAt`, line `updatedAt`) cover progress made before this
// field existed.
import type { CourseMoves } from "../move-store.ts";
import type { VariationProgress } from "../types.ts";

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
/** Enough for a year-long streak without letting the JSON grow without bound. */
export const MAX_ACTIVITY_DAYS = 400;

export function localDay(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function isDay(value: unknown): value is string {
  return typeof value === "string" && DAY_PATTERN.test(value) &&
    Number.isFinite(Date.parse(`${value}T00:00:00Z`));
}

/** Validated, sorted, de-duplicated and trimmed to the newest days. */
export function normalizeActivityDays(days: Iterable<unknown> | undefined): string[] {
  const unique = new Set<string>();
  for (const day of days ?? []) {
    if (isDay(day)) unique.add(day);
  }
  return [...unique].sort().slice(-MAX_ACTIVITY_DAYS);
}

export function addActivityDay(days: readonly string[] | undefined, now: Date): string[] {
  return normalizeActivityDays([...(days ?? []), localDay(now)]);
}

export function mergeActivityDays(a: readonly string[] | undefined, b: readonly string[] | undefined): string[] {
  return normalizeActivityDays([...(a ?? []), ...(b ?? [])]);
}

export function sameActivityDays(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  const left = a ?? [];
  const right = b ?? [];
  return left.length === right.length && left.every((day, index) => day === right[index]);
}

function dayOf(timestamp: string | null | undefined): string | null {
  const ms = timestamp ? Date.parse(timestamp) : Number.NaN;
  return Number.isFinite(ms) ? localDay(new Date(ms)) : null;
}

/** Every day with study activity known in this browser: stored days plus
 * the days the saved schedules and legacy line progress were last touched. */
export function allActivityDays(
  moves: CourseMoves,
  progress: Readonly<Record<string, VariationProgress | undefined>>,
): Set<string> {
  const days = new Set<string>();
  const add = (day: string | null) => {
    if (day) days.add(day);
  };
  for (const data of Object.values(moves)) {
    for (const day of data.activityDays ?? []) add(day);
    for (const move of Object.values(data.moves)) add(dayOf(move.lastReviewedAt));
  }
  for (const line of Object.values(progress)) {
    add(dayOf(line?.updatedAt));
    add(dayOf(line?.lastReviewedAt));
  }
  return days;
}

function previousDay(day: string): string {
  const date = new Date(`${day}T12:00:00`);
  date.setDate(date.getDate() - 1);
  return localDay(date);
}

/** Consecutive days with activity up to today. A streak that reaches
 * yesterday is still alive (today is not over); an older gap resets it. */
export function currentStreak(days: ReadonlySet<string>, now: Date): number {
  const today = localDay(now);
  let cursor = days.has(today) ? today : previousDay(today);
  let streak = 0;
  while (days.has(cursor)) {
    streak += 1;
    cursor = previousDay(cursor);
  }
  return streak;
}
