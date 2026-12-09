import type { CourseMoves } from "./move-store.ts";
import { sharedMoveKeys } from "./move-progress.ts";
import { dropOrphanLegacyProgress } from "./progress.ts";
import type { VariationProgress } from "./types.ts";

/**
 * SIG-1640/SIG-1690: moves due for review now, broken down by course, from
 * the student's saved progress alone (no course content needed), so the site
 * header can show it on any page. It follows the same rules as the
 * per-course counts: a move shared by several lines of one course counts
 * once, paused lines count nothing, SIG-1757 shared moves count only through
 * a learned line (every move of the line has a record), and a learned line
 * that has not been moved to per-move schedules yet (its course was never
 * opened since) counts its legacy schedule as one, attributed to its `courseId`.
 * `moves` is keyed by course id (see `move-store.ts`).
 */
export function dueMovesByCourse(
  progress: Readonly<Record<string, VariationProgress | undefined>>,
  moves: CourseMoves,
  now: Date,
): Array<{ courseId: string; count: number }> {
  const nowMs = now.getTime();
  const isDue = (dueAt: string | null | undefined) => {
    const ms = dueAt ? Date.parse(dueAt) : Number.NaN;
    return Number.isFinite(ms) && ms <= nowMs;
  };
  const migrated = new Set<string>();
  const paused = new Set<string>();
  const byCourse = new Map<string, number>();
  for (const [courseId, data] of Object.entries(moves)) {
    const keys = new Set<string>();
    const shared = sharedMoveKeys(data.lines);
    for (const [lineId, lineKeys] of Object.entries(data.lines)) {
      migrated.add(lineId);
      if (data.linePauses?.[lineId]?.paused) {
        continue;
      }
      // SIG-1757: as in `projectMoveProgress`, a line is learned when every
      // move has a record; shared moves count only through such a line.
      const learned = lineKeys.every((key) => Boolean(data.moves[key]));
      for (const key of lineKeys) {
        if ((!shared.has(key) || learned) && isDue(data.moves[key]?.reviewDueAt)) {
          keys.add(key);
        }
      }
    }
    for (const [lineId, pause] of Object.entries(data.linePauses ?? {})) {
      if (pause.paused) {
        paused.add(lineId);
      }
    }
    if (keys.size > 0) {
      byCourse.set(courseId, keys.size);
    }
  }
  // SIG-1680: legacy entries without a courseId belong to the removed
  // built-in demo course, so they never count here (or anywhere else).
  // `dropOrphanLegacyProgress` keeps only entries carrying a courseId.
  for (const [lineId, line] of Object.entries(dropOrphanLegacyProgress(progress))) {
    const courseId = line.courseId;
    if (courseId && line.learned && !migrated.has(lineId) && !paused.has(lineId) && isDue(line.reviewDueAt)) {
      byCourse.set(courseId, (byCourse.get(courseId) ?? 0) + 1);
    }
  }
  return [...byCourse.entries()].map(([courseId, count]) => ({ courseId, count }));
}

/** SIG-1640: moves due for review now across every course. */
export function totalDueMoves(
  progress: Readonly<Record<string, VariationProgress | undefined>>,
  moves: CourseMoves,
  now: Date,
): number {
  return dueMovesByCourse(progress, moves, now).reduce((total, { count }) => total + count, 0);
}
