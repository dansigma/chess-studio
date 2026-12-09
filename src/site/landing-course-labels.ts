// SIG-1744: per-course card strings for the landing, precomputed on the
// server in BOTH locales and handed to the client `LandingPage` as plain
// props. Computing them here (a server-only module) keeps the course
// string dictionary, the catalog helpers and the summary sanitizer
// (chess.js + xss, via courseSummaryText) out of the `/` client bundle —
// the landing client component only picks `labels[locale]` at render.
// The course's own title/summary are content and stay as authored.
import { courseThemeColorLabel } from "@/src/courses/catalog";
import { courseSummaryText } from "@/src/courses/description";
import { courseImageUrl } from "@/src/courses/media";
import type { CatalogCourse } from "@/src/courses/types";
import { tCourse } from "@/src/i18n/course-strings";
import { formatCourseDuration, formatInteger } from "@/src/i18n/format";
import type { SiteLocale } from "@/src/i18n/locale";
import { courseLinesLabel } from "@/src/courses/ui/CourseFacts";

export type LandingCourseCardLabels = {
  level: string;
  by: string | null;
  counts: string;
  /** Formatted duration, or `null` when the course has none. */
  duration: string | null;
  start: string;
  startAria: string;
  coverLabel: string;
};

export type LandingCourseCardData = {
  /** Normalised cover URL (uploaded path or https only), if any. */
  cover: string | null;
  /** Plain-text summary, as authored (locale-independent). */
  summaryText: string;
  labels: Record<SiteLocale, LandingCourseCardLabels>;
};

function cardLabels(course: CatalogCourse, locale: SiteLocale): LandingCourseCardLabels {
  const chapters = course.chapterIndex?.length ?? course.chapterCount;
  const lines = course.stats ? course.stats.trainable + course.stats.informational : course.moveCount;
  return {
    level: tCourse(locale, `course.catalog.level.${course.level}`),
    by: course.authorName ? tCourse(locale, "course.catalog.by", { author: course.authorName }) : null,
    counts: tCourse(locale, "course.catalog.counts", {
      chapters:
        chapters === 1
          ? tCourse(locale, "course.catalog.chapters.one")
          : tCourse(locale, "course.catalog.chapters.other", { count: formatInteger(locale, chapters) }),
      lines: courseLinesLabel(locale, lines),
    }),
    duration: course.durationMinutes ? formatCourseDuration(locale, course.durationMinutes) : null,
    start: tCourse(locale, "course.catalog.start"),
    startAria: tCourse(locale, "course.catalog.startAria", { title: course.title }),
    coverLabel: courseThemeColorLabel({ theme: course.theme, color: course.color }, locale),
  };
}

/** Server-side precomputation for one landing course card (see header). */
export function landingCourseCardData(course: CatalogCourse): LandingCourseCardData {
  return {
    cover: courseImageUrl(course.coverUrl),
    summaryText: courseSummaryText(course.summary),
    labels: {
      en: cardLabels(course, "en"),
      "pt-br": cardLabels(course, "pt-br"),
    },
  };
}

/** Precompute every landing card, keyed by course id, in one server pass. */
export function landingCourseCardDataById(
  courses: readonly CatalogCourse[],
): Record<string, LandingCourseCardData> {
  const byId: Record<string, LandingCourseCardData> = {};
  for (const course of courses) {
    byId[course.id] = landingCourseCardData(course);
  }
  return byId;
}
