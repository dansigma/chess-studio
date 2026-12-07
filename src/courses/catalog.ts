import { LINE_KINDS, outlineStats } from "./course-stats";
import { isTrainable, lineVideoFields, variationMetadata } from "./variation-types";
import type { Json } from "@/src/lib/supabase/database.types";
import type { SiteLocale } from "@/src/i18n/locale";
import type { CourseAdminMessage } from "@/src/i18n/course-admin-strings";
import { tCourse } from "@/src/i18n/course-strings";
import { courseImageUrl } from "./media";
import { readCourseLanguage, readCourseLevel, readNullableInt } from "./catalog-fields";
import { COURSE_THEMES, type CatalogCourse, type Course, type CourseAccessTier, type CourseChapter, type CourseColor, type CourseStatus, type CourseTheme, type CourseVariation, type VariationProgress } from "./types";

export function slugify(title: string): string {
  return title
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);
}

/**
 * Chapters-free catalog card for one course. Chapters without trainable lines are
 * dropped, matching the catalog rendering. Access tier and price ride along
 * so cards render the TierBadge without re-reading the course.
 */
export function toCatalogCourse(course: Course): CatalogCourse {
  const chapters = course.chapters.filter((chapter) => chapter.variations.some(isTrainable));
  const variationIds = chapters.flatMap((chapter) => chapter.variations.filter(isTrainable).map((variation) => variation.id));
  return {
    id: course.id,
    slug: course.slug,
    title: course.title,
    summary: course.summary,
    coverUrl: course.coverUrl,
    videoUrl: course.videoUrl,
    theme: course.theme,
    color: course.color,
    accessTier: course.accessTier,
    priceCents: course.priceCents,
    authorName: course.authorName,
    level: course.level,
    eloMin: course.eloMin,
    eloMax: course.eloMax,
    eloBestMin: course.eloBestMin,
    eloBestMax: course.eloBestMax,
    stats: course.stats ?? outlineStats(course.chapters),
    rating: course.rating,
    publishedAt: course.publishedAt,
    chapterIndex: course.chapters.filter(({ variations }) => variations.length > 0)
      .map(({ id, title, variations }) => ({ id, title, lineCount: variations.length })),
    language: course.language,
    durationMinutes: course.durationMinutes,
    chapterCount: chapters.length,
    moveCount: variationIds.length,
    variationIds,
    variationTitles: Object.fromEntries(
      chapters.flatMap((chapter) => chapter.variations.filter(isTrainable).map((variation) => [variation.id, variation.title] as const)),
    ),
  };
}

export function toCatalogCourses(courses: Course[]): CatalogCourse[] {
  return courses.map(toCatalogCourse);
}

/** Percent of learned lines, from the card's variation ids (no chapters needed). */
export function catalogCoursePercent(
  course: CatalogCourse,
  progress: Record<string, VariationProgress>,
): number {
  if (course.variationIds.length === 0) {
    return 0;
  }
  const learned = course.variationIds.filter((id) => progress[id]?.learned).length;
  return Math.round((learned / course.variationIds.length) * 100);
}

export function courseSlugError(
  slug: string,
  existing: { id: string; slug: string }[],
  exceptId?: string,
): CourseAdminMessage | null {
  if (!slug) {
    return { key: "course.admin.error.needsAddress" };
  }
  if (existing.some((course) => course.slug === slug && course.id !== exceptId)) {
    return { key: "course.admin.error.addressInUse" };
  }
  return null;
}

export type CourseOwnership = { created_by: string | null };

export function courseOwnershipError(
  existing: CourseOwnership | null | undefined,
  userId: string,
  superAdmin: boolean,
): CourseAdminMessage | null {
  if (!existing) return null;
  if (superAdmin) return null;
  if (existing.created_by === userId) return null;
  if (existing.created_by === null) return { key: "course.admin.error.noOwner" };
  return { key: "course.admin.error.belongsToOther" };
}

export function findPublishedConflict(
  id: string,
  courses: Pick<Course, "id" | "title">[],
): Pick<Course, "id" | "title"> | null {
  if (!isCourseId(id)) {
    return null;
  }
  return courses.find((course) => course.id === id) ?? null;
}

export function parseChapters(value: unknown): CourseChapter[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const chapters: CourseChapter[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      continue;
    }
    const chapter = item as Record<string, Json | undefined>;
    if (typeof chapter.id !== "string" || typeof chapter.title !== "string" || !Array.isArray(chapter.variations)) {
      continue;
    }
    const variations: CourseVariation[] = [];
    for (const raw of chapter.variations) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        continue;
      }
      const variation = raw as Record<string, Json | undefined>;
      if (
        typeof variation.id !== "string" ||
        typeof variation.title !== "string" ||
        typeof variation.pgn !== "string"
      ) {
        continue;
      }
      variations.push({
        id: variation.id,
        title: variation.title,
        ...variationMetadata(variation),
        ...lineVideoFields(variation.videoUrl),
        pgn: variation.pgn,
      });
    }
    const videoUrl = typeof chapter.videoUrl === "string" && chapter.videoUrl ? chapter.videoUrl : undefined;
    const description = typeof chapter.description === "string" && chapter.description ? chapter.description : undefined;
    chapters.push({
      id: chapter.id,
      title: chapter.title,
      variations,
      ...(videoUrl ? { videoUrl, hasVideo: true } : {}),
      ...(description ? { description } : {}),
      ...(chapter.kind === "test" ? { kind: "test" as const } : {}),
    });
  }
  return chapters;
}

export function isCourseId(id: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id);
}

export function isCourseColor(value: string): value is CourseColor {
  return value === "white" || value === "black";
}

export function isCourseTheme(value: string): value is CourseTheme {
  return COURSE_THEMES.some((theme) => theme.id === value);
}

export function isCourseStatus(value: string): value is CourseStatus {
  return value === "draft" || value === "in_review" || value === "published" || value === "rejected" || value === "archived";
}

export function isCourseAccessTier(value: string): value is CourseAccessTier {
  return value === "free" || value === "premium" || value === "paid";
}

export function courseThemeLabel(theme: CourseTheme, locale: SiteLocale): string {
  return tCourse(locale, `course.theme.label.${theme}`);
}

/** "{theme} · {color}" label shared by the catalog card badge and the default cover (SIG-1684). */
export function courseThemeColorLabel(
  course: { theme: CourseTheme; color: CourseColor },
  locale: SiteLocale,
): string {
  return tCourse(locale, "course.catalog.cardThemeColor", {
    theme: courseThemeLabel(course.theme, locale),
    color: tCourse(locale, course.color === "black" ? "course.catalog.color.black" : "course.catalog.color.white"),
  });
}

/** Select list shared by the course server components (one canonical read).
 * SIG-1119: the outline (chapter/variation titles, no PGN) is the public
 * read; lesson content comes from course_content via useCourseContent. */
export const COURSE_SELECT_FIELDS =
  "id, slug, title, summary, color, theme, outline, cover_url, video_url, published_at, status, access_tier, price_cents, currency, author_display_name, review_note, level, elo_min, elo_max, language, duration_minutes, elo_best_min, elo_best_max, stats, author_title, author_rating, author_photo_url" as const;

export type CourseRow = {
  id: string;
  slug: string;
  title: string;
  summary: string;
  cover_url: string | null;
  video_url: string | null;
  theme: string;
  color: string;
  /** SIG-1119: content-free outline; variations carry metadata (no PGN). */
  outline: Json;
  published_at: string | null;
  /** SIG-1050: absent on rows selected before the migration (legacy fallback). */
  status?: string | null;
  access_tier?: string | null;
  price_cents?: number | null;
  currency?: string | null;
  author_display_name?: string | null;
  review_note?: string | null;
  /** SIG-1691: fingerprint of the submitted version (service reads only). */
  review_hash?: string | null;
  /** SIG-1349: absent/unknown values read fail-open (beginner / pt-br / null). */
  level?: string | null;
  elo_min?: number | null;
  elo_max?: number | null;
  language?: string | null;
  duration_minutes?: number | null;
  elo_best_min?: number | null;
  elo_best_max?: number | null;
  author_title?: string | null;
  author_rating?: number | null;
  author_photo_url?: string | null;
  stats?: Json;
};

/** Fail-open catalog fields shared by toCourse and toPreviewCourse. An
 * incomplete Elo pair reads as empty. */
function catalogFieldsFromRow(row: CourseRow | PreviewCourseRow) {
  const eloMin = readNullableInt(row.elo_min);
  const eloMax = readNullableInt(row.elo_max);
  const hasElo = eloMin !== null && eloMax !== null;
  return {
    level: readCourseLevel(row.level),
    eloMin: hasElo ? eloMin : null,
    eloMax: hasElo ? eloMax : null,
    eloBestMin: readNullableInt(row.elo_best_min),
    eloBestMax: readNullableInt(row.elo_best_max),
    authorTitle: row.author_title ?? undefined,
    authorRating: readNullableInt(row.author_rating),
    authorPhotoUrl: courseImageUrl(row.author_photo_url) ?? undefined,
    language: readCourseLanguage(row.language),
    durationMinutes: readNullableInt(row.duration_minutes),
  };
}

/**
 * True when the row is visible to anon. SIG-1050: status is the source of
 * truth; rows (or local drafts) without a status fall back to published_at.
 */
export function isPublishedCourse(
  row:
    | Pick<CourseRow, "published_at"> & Partial<Pick<CourseRow, "status">>
    | Pick<Course, "publishedAt"> & Partial<Pick<Course, "status">>,
): boolean {
  if ("status" in row && row.status !== undefined && row.status !== null) {
    return row.status === "published";
  }
  return "published_at" in row ? row.published_at !== null : row.publishedAt !== null;
}

/** Outline chapters (no PGN) into playable chapters with empty PGN.
 * The outline carries variation metadata (PGN stripped by
 * private.course_outline); missing pgn defaults to "" here. */
export function outlineChapters(value: unknown): CourseChapter[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const chapters: CourseChapter[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      continue;
    }
    const chapter = item as Record<string, Json | undefined>;
    if (typeof chapter.id !== "string" || typeof chapter.title !== "string" || !Array.isArray(chapter.variations)) {
      continue;
    }
    const variations: CourseVariation[] = [];
    for (const raw of chapter.variations) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        continue;
      }
      const variation = raw as Record<string, Json | undefined>;
      if (typeof variation.id !== "string" || typeof variation.title !== "string") {
        continue;
      }
      if (variation.pgn !== undefined && typeof variation.pgn !== "string") {
        continue;
      }
      variations.push({
        id: variation.id,
        title: variation.title,
        ...variationMetadata(variation),
        ...(variation.hasVideo === true ? { hasVideo: true as const } : {}),
        pgn: typeof variation.pgn === "string" ? variation.pgn : "",
      });
    }
    chapters.push({
      id: chapter.id,
      title: chapter.title,
      variations,
      ...(typeof chapter.hasVideo === "boolean" ? { hasVideo: chapter.hasVideo } : {}),
      ...(chapter.kind === "test" ? { kind: "test" as const } : {}),
    });
  }
  return chapters;
}

function courseStatsFromRow(chapters: CourseChapter[], value: Json | undefined) {
  const stats = outlineStats(chapters);
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const kind of LINE_KINDS) {
      const count = value[kind];
      if (typeof count === "number") stats[kind] = count;
    }
    const { averageDepth, instructionWords } = value;
    if (typeof averageDepth === "number") stats.averageDepth = averageDepth;
    if (typeof instructionWords === "number") stats.instructionWords = instructionWords;
  }
  return stats;
}

/** Canonical DB-row → Course mapping for the course server components.
 * SIG-1119: builds the chapters from the public outline (variations get
 * pgn: "") and marks the course contentLoaded: false. */
export function toCourse(row: CourseRow): Course | null {
  if (!isCourseColor(row.color) || !isCourseTheme(row.theme)) {
    return null;
  }
  // SIG-1050: fail closed on unknown status/tier, mirroring color/theme.
  const rawStatus = row.status == null ? "published" : row.status;
  if (!isCourseStatus(rawStatus)) {
    return null;
  }
  const status: CourseStatus = rawStatus;
  const rawTier = row.access_tier == null ? "free" : row.access_tier;
  if (!isCourseAccessTier(rawTier)) {
    return null;
  }
  const accessTier: CourseAccessTier = rawTier;
  const chapters = outlineChapters(row.outline);
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    summary: row.summary,
    coverUrl: courseImageUrl(row.cover_url) ?? undefined,
    videoUrl: row.video_url ?? undefined,
    theme: row.theme,
    color: row.color,
    chapters,
    stats: courseStatsFromRow(chapters, row.stats),
    builtin: false,
    contentLoaded: false,
    status,
    accessTier,
    priceCents: row.price_cents ?? null,
    ...catalogFieldsFromRow(row),
    authorName: row.author_display_name ?? undefined,
    reviewNote: row.review_note ?? null,
    publishedAt: row.published_at,
  };
}

/** Row shape for the admin preview route: same as CourseRow but with the
 * full-PGN `chapters` column instead of the content-free outline. The
 * service client reads it after the admin check; anon/session clients can
 * never see non-published rows (RLS `status = 'published'`). */
export type PreviewCourseRow = Omit<CourseRow, "outline"> & {
  chapters: Json;
  /** SIG-1652: author-only trash column (never granted to anon/authenticated). */
  trash?: Json;
};

/**
 * SIG-1115: DB-row → Course mapping for the admin preview route. Builds
 * full-PGN chapters (unlike toCourse, which reads the outline) and marks
 * contentLoaded: true so the preview renders without a gated content
 * fetch. Fails closed on unknown color/theme/status/tier like toCourse.
 */
export function toPreviewCourse(row: PreviewCourseRow): Course | null {
  if (!isCourseColor(row.color) || !isCourseTheme(row.theme)) {
    return null;
  }
  const rawStatus = row.status == null ? "published" : row.status;
  if (!isCourseStatus(rawStatus)) {
    return null;
  }
  const status: CourseStatus = rawStatus;
  const rawTier = row.access_tier == null ? "free" : row.access_tier;
  if (!isCourseAccessTier(rawTier)) {
    return null;
  }
  const accessTier: CourseAccessTier = rawTier;
  const chapters = parseChapters(row.chapters);
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    summary: row.summary,
    coverUrl: courseImageUrl(row.cover_url) ?? undefined,
    videoUrl: row.video_url ?? undefined,
    theme: row.theme,
    color: row.color,
    chapters,
    stats: courseStatsFromRow(chapters, row.stats),
    builtin: false,
    contentLoaded: true,
    status,
    accessTier,
    priceCents: row.price_cents ?? null,
    ...catalogFieldsFromRow(row),
    authorName: row.author_display_name ?? undefined,
    reviewNote: row.review_note ?? null,
    publishedAt: row.published_at,
  };
}

/** User-facing copy when the courses schema is missing (fresh project): the empty catalog ships with this notice. */
export const MISSING_SCHEMA_NOTICE = "Published courses are not available yet.";

/** True for a missing-table/schema failure (fresh project, schema lag). */
export function isMissingSchemaError(error: { code?: string | null; message?: string } | null | undefined): boolean {
  if (!error) {
    return false;
  }
  return error.code === "PGRST205" || /schema cache|does not exist/i.test(error.message ?? "");
}
