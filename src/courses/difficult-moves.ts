import type { CourseMoves } from "./move-store";
import type { CatalogCourse } from "./types";

export const DRILL_MOVE_PARAM = "lance";

type DrillCourse = Pick<CatalogCourse, "id" | "slug" | "title" | "variationIds" | "variationTitles">;

/** Each course counts a shared move once, even when it appears in several lines. */
export function difficultMoves(courses: readonly DrillCourse[], progress: CourseMoves) {
  return courses.flatMap((course) => {
    const data = progress[course.id];
    if (!data) return [];
    const moves = new Map<string, { course: DrillCourse; lineId: string; key: string; mistakes: number }>();
    for (const lineId of course.variationIds) {
      for (const key of data.lines[lineId] ?? []) {
        const mistakes = data.moves[key]?.mistakeCount ?? 0;
        if (mistakes > 0 && !moves.has(key)) moves.set(key, { course, lineId, key, mistakes });
      }
    }
    return [...moves.values()];
  }).sort((a, b) => b.mistakes - a.mistakes);
}

export function difficultMoveHref(slug: string, lineId: string, key: string): string {
  const params = new URLSearchParams({ modo: "treinar", [DRILL_MOVE_PARAM]: key });
  return `/courses/${encodeURIComponent(slug)}/${encodeURIComponent(lineId)}?${params}`;
}
