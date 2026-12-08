"use client";

import { isTrainable, withStudyFilter, type StudyFilter } from "../variation-types";
import Link from "next/link";
import { BookOpen, GraduationCap, ListTree, RotateCcw, Video } from "lucide-react";
import { tCourse } from "@/src/i18n/course-strings";
import { formatInteger } from "@/src/i18n/format";
import type { SiteLocale } from "@/src/i18n/locale";
import { ProgressBar } from "@/src/site/ui/ProgressBar";
import { buttonClasses } from "@/src/studio/ui/Button";
import { CHAPTER_PARAM, chapterParam } from "../chapter-param";
import { TestScoreLabel } from "./TestScoreLabel";
import { chapterSummary } from "../progress-summary";
import { reviewHref } from "../review-queue";
import type { Course, CourseChapter, VariationProgress } from "../types";
import { chapterVideoId } from "../video-progress";
import { useVideoWatched } from "./use-video-watch";

function linesLabel(locale: SiteLocale, count: number): string {
  return count === 1
    ? tCourse(locale, "course.catalog.lines.one")
    : tCourse(locale, "course.catalog.lines.other", { count: formatInteger(locale, count) });
}

/**
 * SIG-1362: one chapter in the study grid: position and title, line count, a
 * mini learned/total bar and the video icon. The card opens the chapter view
 * through `?capitulo=N`. SIG-1703: the status pill becomes the same single
 * contextual CTA as the line cards — Revisar (N) (warning) while reviews are
 * due (SIG-1375), else Aprender (primary) for the first line still to learn,
 * else Ver (secondary) for a completed chapter.
 */
export function ChapterCard({
  course,
  courseHref,
  chapter,
  index,
  progress,
  locale,
  now,
  filter = "all",
}: {
  course: Course;
  courseHref?: string;
  chapter: CourseChapter;
  /** Zero-based position among the chapters shown. */
  index: number;
  progress: Readonly<Record<string, VariationProgress | undefined>>;
  locale: SiteLocale;
  now: Date;
  filter?: StudyFilter;
}) {
  const summary = chapterSummary(chapter, progress, now);
  const number = index + 1;
  const hasVideo = chapter.hasVideo === true || Boolean(chapter.videoUrl);
  const videoPercent = useVideoWatched(course.id)?.[chapterVideoId(chapter.id)]?.percent;
  const dueCount = formatInteger(locale, summary.due);
  const base = courseHref ?? `/courses/${course.slug}`;
  const isCustomBase = courseHref !== undefined && courseHref !== `/courses/${course.slug}`;
  const chapterHref = withStudyFilter(`${base}?${CHAPTER_PARAM}=${chapterParam(index)}`, filter);
  const firstNew = chapter.variations.find(
    (variation) => isTrainable(variation) && !progress[variation.id]?.learned && !progress[variation.id]?.paused,
  );
  return (
    <li className="min-w-0">
      <div className="flex h-full flex-col rounded-[10px] border border-studio-border bg-studio-panel p-4 hover:border-studio-border-strong">
        <Link
          href={chapterHref}
          data-chapter-open
          className="flex flex-1 flex-col"
        >
          <div className="text-caption uppercase tracking-wide text-studio-muted">
            {tCourse(locale, "course.course.chapterHeading", { n: formatInteger(locale, number) })}
          </div>
          <div className="mt-1 text-body font-semibold text-studio-fg">{chapter.title}</div>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-studio-muted">
            <span className="inline-flex items-center gap-1">
              <ListTree size={14} aria-hidden />
              {linesLabel(locale, chapter.variations.length)}
            </span>
            {hasVideo ? (
              <Video
                size={14}
                data-testid="chapter-video-icon"
                aria-label={tCourse(locale, "course.syllabus.hasVideo")}
                role="img"
              />
            ) : null}
            {hasVideo && videoPercent ? (
              <span data-testid="chapter-video-watched" className="tabular-nums">
                {tCourse(locale, "course.chapter.videoWatched", { percent: formatInteger(locale, videoPercent) })}
              </span>
            ) : null}
          </div>
          {chapter.kind === "test" ? <div className="mt-2"><TestScoreLabel chapter={chapter} progress={progress} locale={locale} /></div> : null}
          {summary.total > 0 ? <div className="mt-3 flex items-center gap-2">
            <ProgressBar
              className="h-1.5 flex-1 bg-studio-track"
              value={summary.learned}
              max={summary.total}
              label={tCourse(locale, "course.catalog.progressAria", { title: chapter.title })}
            />
            <span className="shrink-0 text-caption tabular-nums text-studio-muted">
              {tCourse(locale, "course.chapter.progress", {
                learned: formatInteger(locale, summary.learned),
                total: formatInteger(locale, summary.total),
              })}
            </span>
          </div> : null}
        </Link>
        {summary.total > 0 ? <div className="mt-3">
          {summary.due > 0 && !isCustomBase ? (
            <Link
              href={withStudyFilter(reviewHref(course.slug, index), filter)}
              data-chapter-review
              className={buttonClasses({ variant: "review", size: "sm" })}
            >
              <RotateCcw size={14} aria-hidden="true" />
              {tCourse(locale, "course.chapter.status.review", { count: dueCount })}
            </Link>
          ) : firstNew ? (
            <Link
              href={withStudyFilter(`${base}/${firstNew.id}`, filter)}
              data-chapter-learn
              className={buttonClasses({ variant: "primary", size: "sm" })}
            >
              <GraduationCap size={14} aria-hidden="true" />
              {tCourse(locale, "course.chapter.learn")}
            </Link>
          ) : (
            <Link
              href={chapterHref}
              data-chapter-view
              className={buttonClasses({ variant: "secondary", size: "sm" })}
            >
              <BookOpen size={14} aria-hidden="true" />
              {tCourse(locale, "course.line.view")}
            </Link>
          )}
        </div> : null}
      </div>
    </li>
  );
}
