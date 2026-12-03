import { importPgn } from "@/src/chess/pgn";
import { flattenMainLine } from "@/src/chess/tree";
import type { CourseChapter, CourseVariation } from "./types";

export type LineMoveTarget = { chapterId: string } | { newChapterTitle: string; newChapterId: string };

/**
 * SIG-1652: moves the chosen lines of one chapter to the end of another
 * chapter, or of a new chapter appended to the course, keeping their order.
 */
export function moveLinesToChapter(
  chapters: CourseChapter[],
  fromChapterId: string,
  lineIds: readonly string[],
  target: LineMoveTarget,
): CourseChapter[] {
  const source = chapters.find((chapter) => chapter.id === fromChapterId);
  const ids = new Set(lineIds);
  const moved = source?.variations.filter((line) => ids.has(line.id)) ?? [];
  if (!source || moved.length === 0) return chapters;
  if ("chapterId" in target && (target.chapterId === fromChapterId || !chapters.some((c) => c.id === target.chapterId))) {
    return chapters;
  }
  const stripped = chapters.map((chapter) =>
    chapter.id === fromChapterId
      ? { ...chapter, variations: chapter.variations.filter((line) => !ids.has(line.id)) }
      : chapter,
  );
  if ("newChapterId" in target) {
    return [...stripped, { id: target.newChapterId, title: target.newChapterTitle, variations: moved }];
  }
  return stripped.map((chapter) =>
    chapter.id === target.chapterId ? { ...chapter, variations: [...chapter.variations, ...moved] } : chapter,
  );
}

/** Copies the chosen lines right after the last chosen one, with fresh ids. */
export function duplicateLines(chapter: CourseChapter, lineIds: readonly string[]): CourseChapter {
  const ids = new Set(lineIds);
  const variations = [...chapter.variations];
  const copies = chapter.variations.filter((line) => ids.has(line.id)).map((line) => ({ ...line, id: crypto.randomUUID() }));
  if (copies.length === 0) return chapter;
  let last = -1;
  chapter.variations.forEach((line, index) => {
    if (ids.has(line.id)) last = index;
  });
  variations.splice(last + 1, 0, ...copies);
  return { ...chapter, variations };
}

export type LineSort = "name" | "length" | "firstMove";

function mainMoves(pgn: string): string[] {
  return flattenMainLine(importPgn(pgn).tree).map((move) => move.san);
}

/** Stable sort of a chapter's lines by title, main-line length (longest first) or first move. */
export function sortLines(variations: CourseVariation[], by: LineSort): CourseVariation[] {
  const keyed = variations.map((line, index) => {
    const moves = by === "name" ? [] : mainMoves(line.pgn);
    return { line, index, moves };
  });
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  keyed.sort((a, b) => {
    let order = 0;
    if (by === "name") order = collator.compare(a.line.title.trim(), b.line.title.trim());
    else if (by === "length") order = b.moves.length - a.moves.length;
    else order = collator.compare(a.moves.slice(0, 3).join(" "), b.moves.slice(0, 3).join(" "));
    return order || a.index - b.index;
  });
  return keyed.map((item) => item.line);
}
