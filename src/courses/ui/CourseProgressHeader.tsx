"use client";

import { studyScope, withStudyFilter, type StudyFilter } from "../variation-types";
import Link from "next/link";
import { Check, GraduationCap, RotateCcw } from "lucide-react";
import { buttonClasses } from "@/src/studio/ui/Button";
import { tCourse } from "@/src/i18n/course-strings";
import { formatInteger } from "@/src/i18n/format";
import type { SiteLocale } from "@/src/i18n/locale";
import { ProgressBar } from "@/src/site/ui/ProgressBar";
import { courseProgressSummary, studyWorkload } from "../progress-summary";
import { reviewHref } from "../review-queue";
import type { Course, VariationProgress } from "../types";
import { CourseLearningStatus } from "./CourseLearningStatus";

const FORECAST_WINDOWS = ["in4h", "in1d", "in3d", "in7d"] as const;

/**
 * SIG-1361: shown above the course presentation. `ready`
 * is false until progress has loaded, so nothing flashes. Revisar (N) — and
 * Revisar curso once every line is learned — open the review session (27/27).
 * SIG-1685: with no progress the panel does not render at all (the course
 * title is first); with progress the status/planner grid sits in a collapsed
 * "Study details" <details> below the bar and actions.
 */
export function CourseProgressHeader({
  course,
  courseHref,
  progress,
  ready,
  locale,
  now = new Date(),
  filter = "all",
}: {
  course: Course;
  courseHref?: string;
  progress: Readonly<Record<string, VariationProgress | undefined>>;
  ready: boolean;
  locale: SiteLocale;
  now?: Date;
  filter?: StudyFilter;
}) {
  if (!ready) {
    return null;
  }
  const summary = courseProgressSummary(course, progress, now);
  if (!summary.total || !summary.hasProgress) {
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
  return (
    <section
      aria-label={tCourse(locale, "course.course.progressHeading")}
      className="mb-6 rounded-xl border border-studio-border bg-studio-chrome p-4"
    >
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-body">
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
      <ProgressBar value={summary.percent} label={tCourse(locale, "course.course.progressAria")} />
      <div className="mt-3 flex flex-wrap items-center gap-3">
        {primaryHref ? <Link
          href={primaryHref}
          className={buttonClasses({ variant: "primary" })}
        >
          {scopeComplete ? <RotateCcw size={14} aria-hidden="true" /> : <GraduationCap size={14} aria-hidden="true" />}
          {tCourse(locale, scopeComplete ? "course.progress.header.reviewCourse" : "course.progress.header.continue")}
        </Link> : scopeEmpty ? (
          <span className="text-caption text-studio-muted">{tCourse(locale, "course.variation.noneToStudy")}</span>
        ) : null}
        {scoped.due > 0 && reviewTarget ? (
          <Link
            href={reviewTarget}
            className={buttonClasses({ variant: "secondary" })}
          >
            <RotateCcw size={14} aria-hidden="true" />
            {tCourse(locale, "course.progress.header.review", { count: formatInteger(locale, scoped.due) })}
          </Link>
        ) : (
          <span className="text-caption text-studio-muted">{tCourse(locale, "course.progress.header.noneDue")}</span>
        )}
        {summary.complete ? (
          <span className="inline-flex items-center gap-1 text-caption font-medium text-studio-success">
            <Check size={14} aria-hidden />
            {tCourse(locale, "course.progress.header.complete")}
          </span>
        ) : null}
      </div>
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
    </section>
  );
}
