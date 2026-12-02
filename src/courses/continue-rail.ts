import { nextLineId } from "./next-line.ts";
import { dueMoves, hasStartedLine } from "./progress.ts";
import { projectMoveProgress } from "./move-progress.ts";
import type { CourseMoves } from "./move-store.ts";
import type { CatalogCourse, VariationProgress } from "./types.ts";

export const CONTINUE_RAIL_LIMIT = 4;

export type ContinueRailItem = {
  course: CatalogCourse;
  percent: number;
  /** First line not learned yet; null when every line is learned. */
  nextLineId: string | null;
  nextLineTitle: string | null;
  /** Distinct moves of this course due for review now. */
  dueCount: number;
  /** Most recent progress update among the course's lines, or null. */
  lastStudiedAt: string | null;
};

function time(value: string | null | undefined): number {
  const parsed = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY;
}

/**
 * Courses the student is studying (any line started or learned), most
 * recently studied first, capped at four. Courses without dates sort last,
 * keeping catalog order.
 */
export function continueRail(
  courses: readonly CatalogCourse[],
  progress: Readonly<Record<string, VariationProgress | undefined>>,
  now: Date,
  moves?: CourseMoves,
): ContinueRailItem[] {
  const items: ContinueRailItem[] = [];
  for (const course of courses) {
    const current = projectMoveProgress(progress, moves?.[course.id], course.id);
    const entries = course.variationIds.map((id) => current[id]);
    if (!entries.some(hasStartedLine)) {
      continue;
    }
    const learned = entries.filter((entry) => entry?.learned).length;
    const next = nextLineId(course.variationIds, current);
    let lastStudiedAt: string | null = null;
    for (const entry of entries) {
      if (entry?.updatedAt && time(entry.updatedAt) > time(lastStudiedAt)) {
        lastStudiedAt = entry.updatedAt;
      }
    }
    items.push({
      course,
      percent: Math.round((learned / course.variationIds.length) * 100),
      nextLineId: next,
      nextLineTitle: next ? (course.variationTitles[next] ?? null) : null,
      dueCount: dueMoves(course.variationIds, current, now).size,
      lastStudiedAt,
    });
  }
  // Array.prototype.sort is stable.
  items.sort((a, b) => {
    const ta = time(a.lastStudiedAt);
    const tb = time(b.lastStudiedAt);
    // Never subtract two -Infinity values (NaN would make the order undefined).
    return ta === tb ? 0 : tb > ta ? 1 : -1;
  });
  return items.slice(0, CONTINUE_RAIL_LIMIT);
}
