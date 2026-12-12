"use client";

import Link from "next/link";
import { tCourse } from "@/src/i18n/course-strings";
import { formatInteger } from "@/src/i18n/format";
import type { SiteLocale } from "@/src/i18n/locale";

const STAT_CARD =
  "rounded-lg border border-studio-border bg-studio-panel px-3 py-2 tabular-nums text-studio-fg";

/**
 * SIG-1373: the end of Aprender — moves played, mistakes, and the author's
 * strategic plan (the last comment of the line). Train shows the quiz result.
 *
 * SIG-1787: the stats sit in cards (moves, mistakes, hints) and the panel
 * heads with the chapter tally — "Completed · X/Y variations in this
 * chapter" — so finishing a line also says where the chapter stands. The
 * tally arrives from `LessonView`, which counts the just-finished line;
 * the hint count is the pass's real total (`lessonSummary().hints`), no
 * longer dropped on the floor between Train and this panel.
 */
export function LessonSummaryPanel({
  locale,
  moves,
  mistakes,
  hints,
  chapterCompleted,
  quiz,
  comment,
  guestSignupHref,
}: {
  locale: SiteLocale;
  moves: number;
  mistakes: number;
  /** Hints taken this pass; omitted renders no hint card. */
  hints?: number;
  /** Lines learned of the chapter's trainable lines, this one included. */
  chapterCompleted?: { learned: number; total: number };
  quiz?: { rightFirstTime: number; neededRetry: number };
  comment: string;
  /** SIG-1721: sign-up link shown to guests only (built by LessonView). */
  guestSignupHref?: string;
}) {
  return (
    <div data-lesson-summary className="space-y-2">
      <h2 className="text-body font-semibold text-studio-success">
        {tCourse(locale, "course.lesson.summary.heading")}
      </h2>
      {chapterCompleted ? (
        <p data-lesson-summary-chapter className="text-body text-studio-fg">
          {tCourse(locale, "course.lesson.summary.chapterCompleted", {
            learned: formatInteger(locale, chapterCompleted.learned),
            total: formatInteger(locale, chapterCompleted.total),
          })}
        </p>
      ) : null}
      <div className={hints === undefined ? "grid grid-cols-2 gap-2" : "grid grid-cols-3 gap-2"}>
        <div className={STAT_CARD}>
          <p>{tCourse(locale, "course.lesson.summary.moves", {
            count: formatInteger(locale, moves),
          })}</p>
        </div>
        <div className={STAT_CARD}>
          <p>{tCourse(locale, "course.lesson.summary.mistakes", {
            count: formatInteger(locale, mistakes),
          })}</p>
        </div>
        {hints !== undefined ? (
          <div className={STAT_CARD}>
            <p>{tCourse(locale, "course.lesson.summary.hints", {
              count: formatInteger(locale, hints),
            })}</p>
          </div>
        ) : null}
      </div>
      {quiz ? (
        <div className="space-y-2 tabular-nums text-studio-fg">
          <p>{tCourse(locale, "course.lesson.quiz.rightFirstTime", {
            count: formatInteger(locale, quiz.rightFirstTime),
          })}</p>
          <p>{tCourse(locale, "course.lesson.quiz.neededRetry", {
            count: formatInteger(locale, quiz.neededRetry),
          })}</p>
        </div>
      ) : null}
      <div className="rounded-lg border border-studio-border px-3 py-2">
        <h2 className="text-caption font-semibold uppercase tracking-wide text-studio-muted">
          {tCourse(locale, "course.lesson.summary.plan")}
        </h2>
        {comment ? (
          <p className="mt-1 text-body leading-relaxed text-studio-comment">
            {comment}
          </p>
        ) : null}
      </div>
      {guestSignupHref ? (
        <p data-lesson-guest-signup>
          <Link href={guestSignupHref} className="text-body text-studio-accent-text hover:underline">
            {tCourse(locale, "course.lesson.summary.guestSignup")}
          </Link>
        </p>
      ) : null}
    </div>
  );
}
