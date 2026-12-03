import { exportPgn, importPgn } from "@/src/chess/pgn";
import type { Course, CourseChapter, CourseVariation } from "./types";

/**
 * SIG-1652: one PGN game per line. The chapter title is `[Event]` and the line
 * title is `[Chapter]`, the header `variationTitleFromHeaders` reads first, so
 * importing the file back restores the titles. Comments, marks, key moves and
 * alternatives travel in the stored line PGN.
 */
export function linePgnGame(chapter: Pick<CourseChapter, "title">, line: CourseVariation): string {
  const { tree, headers } = importPgn(line.pgn);
  return exportPgn(tree, {
    ...headers,
    Event: chapter.title.trim() || "Chapter",
    Chapter: line.title.trim() || "Line",
    Result: "*",
  }).trim();
}

export function chapterPgnText(chapter: CourseChapter): string {
  return chapter.variations.map((line) => linePgnGame(chapter, line)).join("\n\n");
}

export function coursePgnText(course: Pick<Course, "chapters">): string {
  return course.chapters.map(chapterPgnText).filter(Boolean).join("\n\n");
}

export function pgnFileName(...parts: string[]): string {
  const name = parts
    .join("-")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return `${name || "course"}.pgn`;
}
