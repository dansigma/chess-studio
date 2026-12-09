import type { CourseStats } from "./course-stats";
import type { CourseRating, CourseReview } from "./ratings";
import type { CourseMoveProgress } from "./move-progress";

export type CourseColor = "white" | "black";

export type CourseTheme = "openings" | "strategy" | "tactics" | "endgames";

export const COURSE_THEMES: readonly { id: CourseTheme; label: string }[] = [
  { id: "openings", label: "Openings" },
  { id: "strategy", label: "Strategy" },
  { id: "tactics", label: "Tactics" },
  { id: "endgames", label: "Endgames" },
];

export type CourseStatus = "draft" | "in_review" | "published" | "rejected" | "archived";

export type CourseLevel = "beginner" | "intermediate" | "advanced";

export type CourseLanguage = "pt-br" | "en";

export type CourseAccessTier = "free" | "premium" | "paid";

export type CourseVariation = {
  id: string;
  title: string;
  pgn: string;
  kind?: "trainable" | "informational";
  priority?: boolean;
  quickstart?: boolean;
  /** SIG-1642: optional video for this line (same rules as the chapter video); gated like the PGN. */
  videoUrl?: string;
  /** SIG-1642: public outline flag; the outline never carries the link. */
  hasVideo?: boolean;
};

export type CourseChapter = {
  id: string;
  title: string;
  variations: CourseVariation[];
  /** SIG-1350: optional video lesson link (same rules as the course video). */
  videoUrl?: string;
  /** SIG-1350: optional description, at most 2000 characters. */
  description?: string;
  /** SIG-1350: public outline flag; the outline never carries the link. */
  hasVideo?: boolean;
  /** SIG-1647: "test" = exercise chapter (quiz first, author text as the solution). */
  kind?: ChapterKind;
};

export type ChapterKind = "test";

export function isTestChapter(chapter: Pick<CourseChapter, "kind"> | undefined | null): boolean {
  return chapter?.kind === "test";
}

/** SIG-1652: a line or chapter the author deleted; recoverable for 30 days. Never reaches students. */
export type CourseTrashItem =
  | { kind: "line"; deletedAt: string; line: CourseVariation; chapterId: string; chapterTitle: string; index: number }
  | { kind: "chapter"; deletedAt: string; chapter: CourseChapter; index: number };

export type Course = {
  id: string;
  slug: string;
  title: string;
  summary: string;
  coverUrl?: string;
  videoUrl?: string;
  theme: CourseTheme;
  color: CourseColor;
  chapters: CourseChapter[];
  /** SIG-1652: author-only trash (own column, not in chapters, outline or stats). */
  trash?: CourseTrashItem[];
  builtin?: boolean;
  /**
   * SIG-1119: false when chapters came from the public outline (PGN
   * stripped); true once the gated course_content payload is loaded.
   * Undefined on seed/local courses, which always carry full content.
   */
  contentLoaded?: boolean;
  /**
   * SIG-1050 review workflow. status is the source of truth for visibility
   * (published = visible to anon).
   */
  status: CourseStatus;
  /** SIG-1050 access tier: free by default; paid requires priceCents. */
  accessTier: CourseAccessTier;
  /** SIG-1050 price in cents (BRL); non-null exactly when paid. */
  priceCents: number | null;
  /** SIG-1050 coach display name (nullable). */
  authorName?: string;
  authorTitle?: string;
  authorRating?: number | null;
  authorPhotoUrl?: string;
  authorCourses?: { slug: string; title: string }[];
  reviews?: CourseReview[];
  /** SIG-1349 catalog fit fields. */
  level: CourseLevel;
  /** Elo range: both set or both null; min <= max. */
  eloMin: number | null;
  eloMax: number | null;
  eloBestMin?: number | null;
  eloBestMax?: number | null;
  stats?: CourseStats;
  rating?: CourseRating;
  language: CourseLanguage;
  durationMinutes: number | null;
  /** SIG-1050 reviewer note (nullable). */
  reviewNote?: string | null;
  /**
   * SIG-861: null = draft (invisible to anon), string = published at.
   * Undefined = pre-published_at row (seed / browser-local draft), treated
   * as always-published by the catalog merge. Kept in sync with status by
   * the courses_sync_published_at trigger; SIG-1050 keeps the column.
   */
  publishedAt?: string | null;
};

export type VariationProgress = {
  step: number;
  learned: boolean;
  /** Owner course when known on legacy line rows. */
  courseId?: string;
  /** Derived from the pause setting for this course and line. */
  paused?: boolean;
  /**
   * Present on the view of a line built from course move progress.
   * SIG-1683: `shared` marks a key another line of the same course also uses
   * (set by `projectMoveProgress`); progress on shared moves alone does not
   * count as having started the line. Absent on legacy/manual views, where
   * every move counts as the line's own.
   */
  studentMoves?: ReadonlyArray<{ key: string; progress: CourseMoveProgress | undefined; shared?: boolean }>;
  /** Review ladder rung, 0 (never reviewed) to 7. Absent on legacy rows. */
  reviewLevel?: number;
  /** ISO time the line is next due for review. */
  reviewDueAt?: string | null;
  /** ISO time of the last completed review. */
  lastReviewedAt?: string | null;
  /** ISO time the line progress last changed (row updated_at); orders the catalog rail. */
  updatedAt?: string | null;
};

/**
 * Chapters-free catalog card. The server reads the full chapters, computes
 * the counts, and passes this DTO to the client — the chapters JSON never
 * reaches the browser on `/courses`. Tier and price ride along so cards
 * render the TierBadge without re-reading the course.
 */
export type CatalogCourse = {
  id: string;
  slug: string;
  title: string;
  summary: string;
  coverUrl?: string;
  videoUrl?: string;
  theme: CourseTheme;
  color: CourseColor;
  /** SIG-1115: badge input; paid requires a non-null price. */
  accessTier: CourseAccessTier;
  priceCents: number | null;
  authorName?: string;
  /** SIG-1349 catalog fit fields (mirror Course). */
  level: CourseLevel;
  eloMin: number | null;
  eloMax: number | null;
  eloBestMin?: number | null;
  eloBestMax?: number | null;
  stats?: CourseStats;
  rating?: CourseRating;
  publishedAt?: string | null;
  enrollmentCount?: number;
  language: CourseLanguage;
  durationMinutes: number | null;
  chapterIndex?: { id: string; title: string; lineCount: number }[];
  /** Chapters that contain at least one line. */
  chapterCount: number;
  /** Total lines (variations) across chapters with lines. */
  moveCount: number;
  /** Variation ids, so the client derives progress without chapters. */
  variationIds: string[];
  /** Line titles by variation id (titles only, never PGN). */
  variationTitles: Record<string, string>;
};
