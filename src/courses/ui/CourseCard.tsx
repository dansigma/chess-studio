import Link from "next/link";
import { Bookmark, ChevronDown, GraduationCap } from "lucide-react";
import { buttonClasses } from "@/src/studio/ui/Button";
import { hasStartedLine } from "../progress";
import { CourseElo, courseFactRows, courseLinesLabel, RatingSummary } from "./CourseFacts";
import { CourseCoverFallback } from "./CourseCoverFallback";
import { CourseEditLink } from "./CourseEditLink";
import { catalogCoursePercent } from "../catalog";
import { courseSummaryText } from "../description";
import { courseImageUrl } from "../media";
import { CourseCoverImg } from "./CourseCoverImg";
import { nextLineId } from "../next-line";
import type { CatalogCourse, VariationProgress } from "../types";
import { tCourse } from "@/src/i18n/course-strings";
import { formatCourseDuration, formatInteger } from "@/src/i18n/format";
import type { SiteLocale } from "@/src/i18n/locale";
import { ProgressBar } from "@/src/site/ui/ProgressBar";
import { Skeleton } from "@/src/site/ui/Skeleton";
import { Badge } from "@/src/studio/ui/Controls";

/**
 * Catalog card: fit metadata (level, color, size, duration) and the next
 * action. Progress renders only once `ready`, so a card never shows 0%
 * and then jumps. SIG-1703: the theme/color caption is gone (the cover
 * shows it), an unrated course shows no rating line, and both disclosures
 * (numbers, chapter index) use the site's chevron summary pattern — the
 * stats themselves are unchanged, only compacted.
 */
export function CourseCard({
  course,
  locale,
  progress,
  ready,
  isAdmin = false,
  priority = false,
  saved = false,
  saveToggleDisabled = false,
  onToggleSaved,
}: {
  course: CatalogCourse;
  locale: SiteLocale;
  progress: Readonly<Record<string, VariationProgress | undefined>>;
  ready: boolean;
  isAdmin?: boolean;
  /**
   * SIG-1796: bookmark toggle state. Rendered only when the catalog passes
   * `onToggleSaved` (existing card usages keep their exact layout).
   */
  saved?: boolean;
  saveToggleDisabled?: boolean;
  onToggleSaved?: (course: CatalogCourse) => void;
  /**
   * SIG-1730: only the catalog's first (above-the-fold) card passes
   * this — its cover gets eager loading + high fetch priority; every
   * other card lazy-loads its responsive variants.
   */
  priority?: boolean;
}) {
  const cover = courseImageUrl(course.coverUrl);
  const percent = catalogCoursePercent(course, progress as Record<string, VariationProgress>);
  // Started = any line opened past its first move or learned, not only a learned one.
  const started =
    ready && course.variationIds.some((id) => hasStartedLine(progress[id]));
  const next = ready ? nextLineId(course.variationIds, progress) : null;
  const href = next ? `/courses/${course.slug}/${next}` : `/courses/${course.slug}`;
  const courseHref = `/courses/${course.slug}`;
  const chapters = course.chapterIndex?.length ?? course.chapterCount;
  const lines = course.stats ? course.stats.trainable + course.stats.informational : course.moveCount;
  // SIG-1684: the card's numbers collapse into a <details> and hide zero rows.
  // SIG-1702: the course page (CourseInfoCard) hides zero rows too.
  const factRows = course.stats ? courseFactRows(course.stats, locale, { hideZero: true }) : [];
  return (
    <article className="flex flex-col overflow-hidden rounded-xl border border-studio-border bg-studio-chrome hover:border-studio-border-strong">
      <div className="aspect-video bg-studio-hover">
        {cover ? (
          <CourseCoverImg
            coverUrl={cover}
            sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
            priority={priority}
            className="h-full w-full object-cover"
          />
        ) : (
          <CourseCoverFallback theme={course.theme} color={course.color} locale={locale} />
        )}
      </div>
      <div className="flex flex-1 flex-col p-5">
        {/* SIG-1703: theme/color are not repeated here — a cover (or its fallback) already shows them. */}
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone="accent">{tCourse(locale, `course.catalog.level.${course.level}`)}</Badge>
          {onToggleSaved ? (
            // SIG-1796: Chip-styled toggle (same classes as the filter pills)
            // so the saved state reads exactly like an active filter chip.
            <button
              type="button"
              aria-pressed={saved}
              aria-label={tCourse(locale, saved ? "course.catalog.savedAria" : "course.catalog.saveAria", {
                title: course.title,
              })}
              disabled={saveToggleDisabled}
              onClick={() => onToggleSaved(course)}
              className={`relative ml-auto inline-flex min-h-6 items-center gap-1.5 rounded-full border px-2 text-caption before:absolute before:-inset-0.5 before:content-[''] disabled:cursor-default disabled:opacity-60 ${
                saved
                  ? "border-transparent bg-studio-accent-soft text-studio-accent-text"
                  : "border-studio-border bg-studio-hover-subtle text-studio-muted hover:bg-studio-hover-strong hover:text-studio-fg"
              }`}
            >
              <Bookmark size={14} aria-hidden="true" fill={saved ? "currentColor" : "none"} />
              {tCourse(locale, saved ? "course.catalog.savedCourse" : "course.catalog.saveCourse")}
            </button>
          ) : null}
        </div>
        <h2 className="mt-2 text-lg font-semibold text-studio-fg">
          <Link href={courseHref} className="hover:underline">
            {course.title}
          </Link>
        </h2>
        {course.authorName ? (
          <p className="mt-1 text-caption text-studio-muted">
            {tCourse(locale, "course.catalog.by", { author: course.authorName })}
          </p>
        ) : null}
        <CourseElo course={course} locale={locale} />
        {/* SIG-1703: no rating line at all while nobody has rated the course. */}
        {course.rating && course.rating.count > 0 ? <div className="mt-2"><RatingSummary rating={course.rating} locale={locale} /></div> : null}
        <p className="mt-2 line-clamp-2 text-body text-studio-muted">{courseSummaryText(course.summary)}</p>
        <div className="mt-4 text-caption text-studio-faint">
          {tCourse(locale, "course.catalog.counts", {
            chapters: chapters === 1
              ? tCourse(locale, "course.catalog.chapters.one")
              : tCourse(locale, "course.catalog.chapters.other", { count: formatInteger(locale, chapters) }),
            lines: courseLinesLabel(locale, lines),
          })}
          {course.durationMinutes ? ` · ${formatCourseDuration(locale, course.durationMinutes)}` : null}
        </div>
        {factRows.length ? (
          <details className="group mt-3 border-t border-studio-border pt-2 text-caption text-studio-muted">
            <summary className="flex min-h-6 cursor-pointer list-none items-center justify-between gap-2 [&::-webkit-details-marker]:hidden">
              <span>{tCourse(locale, "course.stats.heading")}</span>
              <ChevronDown size={14} aria-hidden="true" className="shrink-0 transition-transform group-open:rotate-180" />
            </summary>
            <dl className="mt-1.5 grid grid-cols-2 gap-x-3">
              {factRows.map(([label, value]) => (
                <div key={label} className="flex justify-between gap-2">
                  <dt>{label}</dt>
                  <dd className="tabular-nums text-studio-fg">{value}</dd>
                </div>
              ))}
            </dl>
          </details>
        ) : null}
        {course.chapterIndex?.length ? (
          <details className="group mt-3 border-t border-studio-border pt-2 text-caption text-studio-muted">
            <summary className="flex min-h-6 cursor-pointer list-none items-center justify-between gap-2 [&::-webkit-details-marker]:hidden">
              <span>{tCourse(locale, "course.index.heading")}</span>
              <ChevronDown size={14} aria-hidden="true" className="shrink-0 transition-transform group-open:rotate-180" />
            </summary>
            <ul className="mt-1.5 space-y-1">
              {course.chapterIndex.map(({ id, title, lineCount }) => (
                <li key={id} className="flex justify-between gap-3">
                  <span>{title}</span>
                  <span className="shrink-0">{courseLinesLabel(locale, lineCount)}</span>
                </li>
              ))}
            </ul>
          </details>
        ) : null}
        {isAdmin ? <div className="mt-3"><CourseEditLink id={course.id} locale={locale} /></div> : null}
        <div className="mt-auto pt-4">
          {!ready ? (
            <div className="text-caption">
              <Skeleton className="h-1.5 w-full" />
              <Skeleton className="mt-1 w-1/3" />
              <Skeleton className="mt-3 h-9 w-full rounded-lg" />
            </div>
          ) : (
            <>
              {started ? (
                <>
                  <ProgressBar
                    className="h-1.5 bg-studio-hover"
                    value={percent}
                    label={tCourse(locale, "course.catalog.progressAria", { title: course.title })}
                  />
                  <div className="mt-1 text-caption text-studio-muted">
                    {tCourse(locale, "course.catalog.percentComplete", {
                      percent: formatInteger(locale, percent),
                    })}
                  </div>
                </>
              ) : null}
              <Link
                href={href}
                aria-label={tCourse(locale, started ? "course.catalog.continueAria" : "course.catalog.startAria", {
                  title: course.title,
                })}
                className={buttonClasses({ variant: "primary", block: true, className: "mt-3" })}
              >
                <GraduationCap size={14} aria-hidden="true" />
                {tCourse(locale, started ? "course.catalog.continue" : "course.catalog.start")}
              </Link>
            </>
          )}
        </div>
      </div>
    </article>
  );
}
