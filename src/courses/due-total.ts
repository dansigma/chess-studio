import type { CourseMoves } from "./move-store.ts";
import { dropOrphanLegacyProgress } from "./progress.ts";
import type { VariationProgress } from "./types.ts";

/**
 * SIG-1640: moves due for review now across every course, from the student's
 * saved progress alone (no course content needed), so the site header can show
 * it on any page. It follows the same rules as the per-course counts: a move
 * shared by several lines of one course counts once, paused lines count
 * nothing, and a learned line that has not been moved to per-move schedules
 * yet (its course was never opened since) counts its legacy schedule as one.
 */
export function totalDueMoves(
  progress: Readonly<Record<string, VariationProgress | undefined>>,
  moves: CourseMoves,
  now: Date,
): number {
  const nowMs = now.getTime();
  const isDue = (dueAt: string | null | undefined) => {
    const ms = dueAt ? Date.parse(dueAt) : Number.NaN;
    return Number.isFinite(ms) && ms <= nowMs;
  };
  const migrated = new Set<string>();
  const paused = new Set<string>();
  let total = 0;
  for (const data of Object.values(moves)) {
    const keys = new Set<string>();
    for (const [lineId, lineKeys] of Object.entries(data.lines)) {
      migrated.add(lineId);
      if (data.linePauses?.[lineId]?.paused) {
        continue;
      }
      for (const key of lineKeys) {
        if (isDue(data.moves[key]?.reviewDueAt)) {
          keys.add(key);
        }
      }
    }
    for (const [lineId, pause] of Object.entries(data.linePauses ?? {})) {
      if (pause.paused) {
        paused.add(lineId);
      }
    }
    total += keys.size;
  }
  // SIG-1680: legacy entries without a courseId belong to the removed
  // built-in demo course, so they never count here (or anywhere else).
  for (const [lineId, line] of Object.entries(dropOrphanLegacyProgress(progress))) {
    if (line.learned && !migrated.has(lineId) && !paused.has(lineId) && isDue(line.reviewDueAt)) {
      total += 1;
    }
  }
  return total;
}
