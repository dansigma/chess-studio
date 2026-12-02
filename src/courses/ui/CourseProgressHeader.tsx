"use client";

import { studyScope, withStudyFilter, type StudyFilter } from "../variation-types";
import Link from "next/link";
import { Check } from "lucide-react";
import { tCourse } from "@/src/i18n/course-strings";
import { formatInteger } from "@/src/i18n/format";
import type { SiteLocale } from "@/src/i18n/locale";
import { ProgressBar } from "@/src/site/ui/ProgressBar";
import { courseProgressSummary } from "../progress-summary";
import { reviewDueLabel, reviewHref } from "../review-queue";
import type { Course, VariationProgress } from "../types";

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const BUTTON = "inline-flex h-8 items-center justify-center rounded-lg px-3.5 text-body font-medium";

/**
 * SIG-1361: shown above the presentation once the student has progress. `ready`
 * is false until progress has loaded, so nothing flashes. Revisar (N) — and
 * Revisar curso once every line is learned — open the review session (27/27).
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
  if (!summary.hasProgress) {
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
      {summary.in4h > 0 || summary.in1d > 0 || summary.in7d > 0 ? (
        <p className="mt-2 text-caption text-studio-muted">
          {[
            `${formatInteger(locale, summary.in4h)} ${reviewDueLabel(locale, new Date(now.getTime() + 4 * HOUR_MS).toISOString(), now)}`,
            `${formatInteger(locale, summary.in1d)} ${reviewDueLabel(locale, new Date(now.getTime() + DAY_MS).toISOString(), now)}`,
            `${formatInteger(locale, summary.in7d)} ${tCourse(locale, "course.progress.header.forecastWeek")}`,
          ].join(" · ")}
        </p>
      ) : null}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        {primaryHref ? <Link
          href={primaryHref}
          className={`${BUTTON} bg-studio-accent text-studio-accent-fg hover:bg-studio-accent-strong`}
        >
          {tCourse(locale, scopeComplete ? "course.progress.header.reviewCourse" : "course.progress.header.continue")}
        </Link> : scopeEmpty ? (
          <span className="text-caption text-studio-muted">{tCourse(locale, "course.variation.noneToStudy")}</span>
        ) : null}
        {scoped.due > 0 && reviewTarget ? (
          <Link
            href={reviewTarget}
            className={`${BUTTON} bg-studio-hover-strong text-studio-fg hover:bg-studio-selected`}
          >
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
    </section>
  );
}
