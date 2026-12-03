import { parseChapters } from "./catalog";
import type { CourseChapter, CourseTrashItem, CourseVariation } from "./types";

/** SIG-1652: deleted lines and chapters stay recoverable this long. */
export const TRASH_DAYS = 30;
export const MAX_TRASH_ITEMS = 300;

const DAY_MS = 24 * 60 * 60 * 1000;

export function trashItemId(item: CourseTrashItem): string {
  return item.kind === "line" ? item.line.id : item.chapter.id;
}

/** Drops items older than 30 days, then caps the list (newest kept). */
export function purgeTrash(trash: readonly CourseTrashItem[], now: Date): CourseTrashItem[] {
  const cutoff = now.getTime() - TRASH_DAYS * DAY_MS;
  return trash
    .filter((item) => {
      const time = Date.parse(item.deletedAt);
      return Number.isFinite(time) && time > cutoff;
    })
    .sort((a, b) => Date.parse(b.deletedAt) - Date.parse(a.deletedAt))
    .slice(0, MAX_TRASH_ITEMS);
}

/** Moves the chosen lines of one chapter into the trash. */
export function trashLines(
  chapters: CourseChapter[],
  trash: readonly CourseTrashItem[],
  chapterId: string,
  lineIds: readonly string[],
  now: Date,
): { chapters: CourseChapter[]; trash: CourseTrashItem[] } {
  const chapter = chapters.find((item) => item.id === chapterId);
  const ids = new Set(lineIds);
  if (!chapter || !chapter.variations.some((line) => ids.has(line.id))) return { chapters, trash: [...trash] };
  const added: CourseTrashItem[] = [];
  chapter.variations.forEach((line, index) => {
    // A blank line (no title, no PGN) is not worth recovering.
    if (ids.has(line.id) && (line.title.trim() || line.pgn.trim())) {
      added.push({ kind: "line", deletedAt: now.toISOString(), line, chapterId, chapterTitle: chapter.title, index });
    }
  });
  return {
    chapters: chapters.map((item) =>
      item.id === chapterId ? { ...item, variations: item.variations.filter((line) => !ids.has(line.id)) } : item,
    ),
    trash: [...added, ...trash],
  };
}

export function trashChapter(
  chapters: CourseChapter[],
  trash: readonly CourseTrashItem[],
  chapterId: string,
  now: Date,
): { chapters: CourseChapter[]; trash: CourseTrashItem[] } {
  const index = chapters.findIndex((item) => item.id === chapterId);
  const chapter = chapters[index];
  if (!chapter) return { chapters, trash: [...trash] };
  return {
    chapters: chapters.filter((item) => item.id !== chapterId),
    trash: [{ kind: "chapter", deletedAt: now.toISOString(), chapter, index }, ...trash],
  };
}

/**
 * Puts a trashed item back. A line returns to its chapter (at its old position
 * when it still fits); when that chapter is gone it gets a chapter of the same
 * title. A chapter returns at its old position.
 */
export function restoreTrashItem(
  chapters: CourseChapter[],
  trash: readonly CourseTrashItem[],
  id: string,
): { chapters: CourseChapter[]; trash: CourseTrashItem[] } {
  const item = trash.find((entry) => trashItemId(entry) === id);
  if (!item) return { chapters, trash: [...trash] };
  const rest = trash.filter((entry) => entry !== item);
  if (item.kind === "chapter") {
    if (chapters.some((chapter) => chapter.id === item.chapter.id)) return { chapters, trash: rest };
    const next = [...chapters];
    next.splice(Math.min(item.index, next.length), 0, item.chapter);
    return { chapters: next, trash: rest };
  }
  const exists = chapters.some((chapter) => chapter.id === item.chapterId);
  const base = exists
    ? chapters
    : [...chapters, { id: item.chapterId, title: item.chapterTitle, variations: [] as CourseVariation[] }];
  return {
    chapters: base.map((chapter) => {
      if (chapter.id !== item.chapterId || chapter.variations.some((line) => line.id === item.line.id)) return chapter;
      const variations = [...chapter.variations];
      variations.splice(Math.min(item.index, variations.length), 0, item.line);
      return { ...chapter, variations };
    }),
    trash: rest,
  };
}

/** Reads the stored trash column; malformed entries are skipped. */
export function parseTrash(value: unknown): CourseTrashItem[] {
  if (!Array.isArray(value)) return [];
  const items: CourseTrashItem[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const item = raw as Record<string, unknown>;
    if (typeof item.deletedAt !== "string" || !Number.isFinite(Date.parse(item.deletedAt))) continue;
    const index = typeof item.index === "number" && Number.isInteger(item.index) && item.index >= 0 ? item.index : 0;
    if (item.kind === "chapter") {
      const [chapter] = parseChapters([item.chapter]);
      if (chapter) items.push({ kind: "chapter", deletedAt: item.deletedAt, chapter, index });
    } else if (item.kind === "line" && typeof item.chapterId === "string" && typeof item.chapterTitle === "string") {
      const [chapter] = parseChapters([{ id: "x", title: "", variations: [item.line] }]);
      const line = chapter?.variations[0];
      if (line) items.push({ kind: "line", deletedAt: item.deletedAt, line, chapterId: item.chapterId, chapterTitle: item.chapterTitle, index });
    }
  }
  return items;
}
