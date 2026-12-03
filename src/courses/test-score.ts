// SIG-1647: the score of a Test chapter, read from per-move progress.
import type { CourseChapter, VariationProgress } from "./types";

export type TestScore = {
  /** Student moves in the chapter (a position reached by several lines counts once). */
  total: number;
  /** Moves answered at least once. */
  answered: number;
  /** Moves answered and never missed ("solved first time"). */
  solved: number;
};

export function testScore(
  chapter: Pick<CourseChapter, "variations">,
  progress: Readonly<Record<string, VariationProgress | undefined>>,
): TestScore {
  const seen = new Map<string, boolean | null>();
  for (const variation of chapter.variations) {
    for (const move of progress[variation.id]?.studentMoves ?? []) {
      const solved = move.progress ? move.progress.mistakeCount === 0 : null;
      if (!seen.has(move.key) || (seen.get(move.key) === null && solved !== null)) {
        seen.set(move.key, solved);
      }
    }
  }
  let answered = 0;
  let solved = 0;
  for (const value of seen.values()) {
    if (value !== null) answered += 1;
    if (value) solved += 1;
  }
  return { total: seen.size, answered, solved };
}
