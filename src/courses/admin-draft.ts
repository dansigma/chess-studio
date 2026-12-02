import { DEFAULT_CATALOG_FIELDS } from "./catalog-fields";
import { variationsFromChapterPgn, type ChapterPgnOptions, type ChapterPgnWarning } from "./chapter-pgn";
import type { CourseAdminMessage } from "@/src/i18n/course-admin-strings";
import type { Course, CourseChapter, CourseTheme, CourseVariation } from "./types";

/** The editable shape of a course in the admin form: theme may still be unset. */
export type CourseDraft = Omit<Course, "theme"> & { theme: CourseTheme | "" };

export function emptyCourse(): CourseDraft {
  return {
    id: crypto.randomUUID(),
    slug: "",
    title: "",
    summary: "",
    coverUrl: "",
    videoUrl: "",
    theme: "",
    color: "black",
    chapters: [],
    status: "draft",
    accessTier: "free",
    priceCents: null,
    ...DEFAULT_CATALOG_FIELDS,
  };
}

const MAX_PGN_CHARS = 1_000_000;

export type ChapterPgnUpdate = {
  lines: CourseVariation[];
  suggested: string;
  /** SIG-1366: imported lines whose PGN skipped moves, so the editor can warn. */
  warnings: ChapterPgnWarning[];
};

export function previewChapterPgn(
  text: string,
  chapter: CourseChapter,
  options: ChapterPgnOptions,
): ReturnType<typeof variationsFromChapterPgn> | { error: CourseAdminMessage } {
  if (text.length > MAX_PGN_CHARS) {
    return { error: { key: "course.admin.error.pgnTooLarge" } };
  }
  const preview = variationsFromChapterPgn(text, options, chapter.variations);
  if (preview.lines.length === 0 && preview.duplicates === 0) {
    return { error: { key: "course.admin.error.pgnNoLines" } };
  }
  return preview;
}

/** Appends an import's lines to a chapter, adopting the suggested title when the chapter has none. */
export function appendChapterPgn(
  chapters: CourseChapter[],
  chapterId: string,
  update: ChapterPgnUpdate,
): CourseChapter[] {
  return chapters.map((item) =>
    item.id === chapterId
      ? {
          ...item,
          title: item.title.trim() || update.suggested || item.title,
          variations: [...item.variations, ...update.lines],
        }
      : item,
  );
}
