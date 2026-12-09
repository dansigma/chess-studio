"use client";

import Link from "next/link";
import { tCourse } from "@/src/i18n/course-strings";
import { formatInteger } from "@/src/i18n/format";
import type { SiteLocale } from "@/src/i18n/locale";

/**
 * SIG-1373: the end of Aprender — moves played, mistakes, and the author's
 * strategic plan (the last comment of the line). Train shows the quiz result.
 */
export function LessonSummaryPanel({
  locale,
  moves,
  mistakes,
  quiz,
  comment,
  guestSignupHref,
}: {
  locale: SiteLocale;
  moves: number;
  mistakes: number;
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
      {quiz ? (
        <div className="space-y-2 tabular-nums text-studio-fg">
          <p>{tCourse(locale, "course.lesson.quiz.rightFirstTime", {
            count: formatInteger(locale, quiz.rightFirstTime),
          })}</p>
          <p>{tCourse(locale, "course.lesson.quiz.neededRetry", {
            count: formatInteger(locale, quiz.neededRetry),
          })}</p>
        </div>
      ) : (
        <div className="space-y-2 tabular-nums text-studio-fg">
          <p>{tCourse(locale, "course.lesson.summary.moves", {
            count: formatInteger(locale, moves),
          })}</p>
          <p>{tCourse(locale, "course.lesson.summary.mistakes", {
            count: formatInteger(locale, mistakes),
          })}</p>
        </div>
      )}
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
