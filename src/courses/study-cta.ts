import { nextLineId } from "./next-line";
import type { Course, VariationProgress } from "./types";
import { isTrainable, matchesStudyFilter, type StudyFilter } from "./variation-types";

export type StudyCta =
  | { kind: "none" }
  | { kind: "empty" }
  | { kind: "line"; lineId: string; hasProgress: boolean };

/**
 * The course page's start/continue target. Progress is read over all
 * trainable lines; only the target is restricted to the study filter, and an
 * informational line is never a target. A filter that matches nothing
 * reports "empty" so the page can say so instead of hiding the button.
 */
export function studyCta(
  course: Pick<Course, "chapters">,
  progress: Readonly<Record<string, VariationProgress | undefined>>,
  ready: boolean,
  filter: StudyFilter,
): StudyCta {
  const all = course.chapters.flatMap((chapter) => chapter.variations.filter(isTrainable));
  if (all.length === 0) return { kind: "none" };
  const ids = all.filter((line) => matchesStudyFilter(line, filter)).map((line) => line.id);
  if (ids.length === 0) return { kind: "empty" };
  const hasProgress = ready && all.some((line) => progress[line.id]?.learned || (progress[line.id]?.step ?? 0) > 0);
  const lineId = (hasProgress ? nextLineId(ids, progress) : null) ?? ids[0];
  return { kind: "line", lineId, hasProgress };
}
