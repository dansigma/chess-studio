"use client";

import { studyScope, withStudyFilter, type StudyFilter } from "../variation-types";
import Link from "next/link";
import { Check, GraduationCap, RotateCcw } from "lucide-react";
import { buttonClasses } from "@/src/studio/ui/Button";
import { Panel } from "@/src/studio/ui/Panel";
import { tCourse } from "@/src/i18n/course-strings";
import { formatInteger } from "@/src/i18n/format";
import type { SiteLocale } from "@/src/i18n/locale";
import { ProgressBar } from "@/src/site/ui/ProgressBar";
import { courseProgressSummary, studyWorkload } from "../progress-summary";
import { reviewHref } from "../review-queue";
import { courseImageUrl } from "../media";
import type { Course, VariationProgress } from "../types";
import { CourseCoverFallback } from "./CourseCoverFallback";
import { CourseLearningStatus } from "./CourseLearningStatus";

const FORECAST_WINDOWS = ["in4h", "in1d", "in3d", "in7d"] as const;

/**
 * SIG-1361: shown above the course presentation. `ready`
 * is false until progress has loaded, so nothing flashes. Revisar (N) — and
 * Revisar curso once every line is learned — open the review session (27/27).
 * SIG-1685: with no progress the panel does not render at all (the course
 * title is first); with progress the status/planner grid sits in a collapsed
 * "Study details" <details> below the bar and actions.
 * SIG-1702: evolved into the returning student's compact bar — 48px cover
 * (or the fallback cover), title, chapter breadcrumb, progress, and the one
 * primary Continuar plus Revisar (N) (hidden when nothing is due), sticky
 * on desktop. `chapterNumber` (1-based, from `?capitulo=N`) also renders
 * the bar for a chapter deep link before any progress exists.
 */
export function CourseProgressHeader({
  course,
  courseHref,
  progress,
  ready,
  locale,
  now = new Date(),
  filter = "all",
  chapterNumber,
}: {
  course: Course;
  courseHref?: string;
  progress: Readonly<Record<string, VariationProgress | undefined>>;
  ready: boolean;
  locale: SiteLocale;
  now?: Date;
  filter?: StudyFilter;
  /** 1-based open chapter from `?capitulo=N`; null when the grid is open. */
  chapterNumber?: number | null;
}) {
  if (!ready) {
    return null;
  }
  const summary = courseProgressSummary(course, progress, now);
  if (!summary.total || (!summary.hasProgress && chapterNumber == null)) {
    return null;
  }
  const base = courseHref ?? `/courses/${course.slug}`;
  const isCustomBase = courseHref !== undefined && courseHref !== `/courses/${course.slug}`;
  const scoped = filter === "all" ? summary : courseProgressSummary(studyScope(course, filter), progress, now);
  const continueId = scoped.nextLineId ?? scoped.firstLineId;
  const continueHref = continueId ? withStudyFilter(`${base}/${continueId}`, filter) : null;
  const reviewTarget = isCustomBase ? null : withStudyFilter(reviewHref(course.slug), filter);
  const scopeEmpty = scoped.total === 0;
  const scopeComplete = scoped.complete;
  const primaryHref = scopeComplete ? reviewTarget : scopeEmpty ? null : continueHref;
  const workload = studyWorkload(summary.due + FORECAST_WINDOWS.reduce((sum, window) => sum + summary[window], 0));
  const cover = courseImageUrl(course.coverUrl);
  // Chapters are numbered among those with lines, as in `?capitulo=N`.
  const openChapter = chapterNumber != null
    ? course.chapters.filter((chapter) => chapter.variations.length > 0)[chapterNumber - 1]
    : undefined;
  const breadcrumb = chapterNumber != null
    ? tCourse(locale, "course.course.chapterBreadcrumb", { n: formatInteger(locale, chapterNumber) })
      + (openChapter?.title ? ` · ${openChapter.title}` : "")
    : tCourse(locale, "course.chapters.heading");
  return (
    <Panel
      as="section"
      aria-label={tCourse(locale, "course.course.progressHeading")}
      className="z-10 mb-6 border border-studio-border p-4 sm:sticky sm:top-6"
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="h-12 w-12 shrink-0 overflow-hidden rounded-lg border border-studio-border bg-studio-hover">
          {cover ? (
            // eslint-disable-next-line @next/next/no-img-element -- cover is an arbitrary user-supplied https URL; next/image would need a per-host remotePatterns allowlist
            <img src={cover} alt="" className="h-full w-full object-cover" />
          ) : (
            <CourseCoverFallback theme={course.theme} color={course.color} locale={locale} compact />
          )}
        </div>
        <div className="min-w-0 flex-1 basis-56">
          <h1 className="truncate text-title font-semibold text-studio-fg">{course.title}</h1>
          <p className="mt-0.5 truncate text-caption text-studio-muted">{breadcrumb}</p>
          <div className="mt-2 flex items-baseline justify-between gap-x-3 text-body">
            <span className="text-studio-fg">
              {tCourse(locale, "course.progress.header.learned", {
                learned: formatInteger(locale, summary.learned),
                total: formatInteger(locale, summary.total),
              })}
            </span>
            <span className="font-medium text-studio-fg">
              {tCourse(locale, "course.progress.header.percent", { percent: formatInteger(locale, summary.percent) })}
            </span>
          </div>
          <ProgressBar className="mt-1 h-2 bg-studio-track" value={summary.percent} label={tCourse(locale, "course.course.progressAria")} />
        </div>
        {/* SIG-1702: on phones the actions wrap under the title and share one full-width row. */}
        <div className="flex w-full items-center gap-2 sm:w-auto sm:shrink-0">
          {primaryHref ? <Link
            href={primaryHref}
            className={buttonClasses({ variant: "primary", className: "flex-1 sm:flex-none" })}
          >
            {scopeComplete ? <RotateCcw size={14} aria-hidden="true" /> : <GraduationCap size={14} aria-hidden="true" />}
            {tCourse(locale, scopeComplete ? "course.progress.header.reviewCourse" : "course.progress.header.continue")}
          </Link> : scopeEmpty ? (
            <span className="text-caption text-studio-muted">{tCourse(locale, "course.variation.noneToStudy")}</span>
          ) : null}
          {scoped.due > 0 && reviewTarget ? (
            <Link
              href={reviewTarget}
              className={buttonClasses({ variant: "review", className: "flex-1 sm:flex-none" })}
            >
              <RotateCcw size={14} aria-hidden="true" />
              {tCourse(locale, "course.progress.header.review", { count: formatInteger(locale, scoped.due) })}
            </Link>
          ) : null}
          {summary.complete ? (
            <span className="inline-flex items-center gap-1 text-caption font-medium text-studio-success">
              <Check size={14} aria-hidden />
              {tCourse(locale, "course.progress.header.complete")}
            </span>
          ) : null}
        </div>
      </div>
      {summary.hasProgress && scoped.due === 0 && !scopeComplete && !scopeEmpty ? (
        <p className="mt-2 text-caption text-studio-muted">{tCourse(locale, "course.progress.header.noneDue")}</p>
      ) : null}
      <details className="mt-4 border-t border-studio-border pt-2 text-caption text-studio-muted">
        <summary className="cursor-pointer">{tCourse(locale, "course.progress.details")}</summary>
        <div className="mt-3 grid gap-4 sm:grid-cols-2">
          <CourseLearningStatus summary={summary} locale={locale} />
          <div className="min-w-0">
            <h3 className="font-medium text-studio-fg">{tCourse(locale, "course.planner.heading")}</h3>
            <p className="mt-1">{tCourse(locale, `course.planner.${workload}`)}</p>
            <dl className="mt-1 grid grid-cols-2 gap-x-3 gap-y-1">
              {FORECAST_WINDOWS.map((window) => (
                <div key={window}>
                  <dt>{tCourse(locale, `course.planner.${window}`)}</dt>
                  <dd className="font-medium text-studio-fg">{formatInteger(locale, summary[window])}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      </details>
    </Panel>
  );
}
