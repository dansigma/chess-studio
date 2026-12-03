"use client";

import { withStudyFilter, type StudyFilter } from "../variation-types";
import Link from "next/link";
import { tCourse } from "@/src/i18n/course-strings";
import { formatInteger } from "@/src/i18n/format";
import type { SiteLocale } from "@/src/i18n/locale";
import { Button } from "@/src/studio/ui/Button";
import type { NextStudyLine } from "../next-line";
import { reviewDueLabel, type ReviewOrder } from "../review-queue";
import { reviewResultText, type ReviewLineResult } from "./review-session";

const PRIMARY_LINK =
  "inline-flex h-8 items-center justify-center rounded-lg bg-studio-accent px-3.5 text-body font-medium text-studio-accent-fg hover:bg-studio-accent-strong";
const SECONDARY_LINK =
  "inline-flex h-8 items-center justify-center rounded-lg bg-studio-hover-strong px-3.5 text-body font-medium text-studio-fg hover:bg-studio-selected";

/**
 * SIG-1386: where a review leads. With a line left to learn, Continuar
 * estudando opens it and Voltar ao curso stays as the secondary action; once
 * every line is learned, the course is complete and Voltar ao curso is the
 * only (primary) action. SIG-1389: `onReviewAgain` adds "Revisar de novo", a
 * secondary action that starts another round, when lines are still due.
 */
function ReviewNextActions({
  locale,
  courseSlug,
  filter = "all",
  nextLine,
  onReviewAgain,
  hasStudyLines = true,
}: {
  locale: SiteLocale;
  courseSlug: string;
  filter?: StudyFilter;
  nextLine: NextStudyLine | null;
  onReviewAgain?: () => void;
  hasStudyLines?: boolean;
}) {
  const courseHref = `/courses/${courseSlug}`;
  return (
    <div data-review-next className="mt-5">
      {hasStudyLines ? <p className="text-body text-studio-muted">
        {nextLine
          ? tCourse(locale, "course.review.next.line", {
              chapter: nextLine.chapterTitle,
              line: nextLine.title,
            })
          : tCourse(locale, filter === "all" ? "course.review.next.courseDone" : "course.variation.finished")}
      </p> : null}
      <div className="mt-3 flex flex-wrap gap-2">
        {nextLine ? (
          <>
            <Link href={withStudyFilter(`${courseHref}/${nextLine.id}`, filter)} className={PRIMARY_LINK}>
              {tCourse(locale, "course.review.next.continue")}
            </Link>
            {onReviewAgain ? (
              <Button variant="secondary" onClick={onReviewAgain}>
                {tCourse(locale, "course.review.again")}
              </Button>
            ) : null}
            <Link href={withStudyFilter(courseHref, filter)} className={SECONDARY_LINK}>
              {tCourse(locale, "course.lesson.backToCourse")}
            </Link>
          </>
        ) : (
          <>
            <Link href={withStudyFilter(courseHref, filter)} className={PRIMARY_LINK}>
              {tCourse(locale, "course.lesson.backToCourse")}
            </Link>
            {onReviewAgain ? (
              <Button variant="secondary" onClick={onReviewAgain}>
                {tCourse(locale, "course.review.again")}
              </Button>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}

/** SIG-1640: small toggle for the order of the moves not asked yet. */
export function ReviewOrderToggle({
  locale,
  order,
  onChange,
}: {
  locale: SiteLocale;
  order: ReviewOrder;
  onChange: (order: ReviewOrder) => void;
}) {
  return (
    <div
      role="group"
      aria-label={tCourse(locale, "course.review.order.label")}
      className="inline-flex items-center gap-1 text-caption"
    >
      <span className="text-studio-muted">{tCourse(locale, "course.review.order.label")}</span>
      {(["learned", "random"] as const).map((value) => (
        <button
          key={value}
          type="button"
          aria-pressed={order === value}
          data-review-order={value}
          onClick={() => onChange(value)}
          className={`rounded-md px-2 py-1 font-medium ${
            order === value
              ? "bg-studio-selected text-studio-fg"
              : "text-studio-muted hover:bg-studio-hover hover:text-studio-fg"
          }`}
        >
          {tCourse(locale, `course.review.order.${value}`)}
        </button>
      ))}
    </div>
  );
}

/**
 * SIG-1375: "Revisão · X de N" plus one segment per line of the session.
 * Segments fill as lines are reviewed; the current one carries the ring.
 */
export function ReviewHeader({
  locale,
  courseSlug,
  filter = "all",
  courseTitle,
  lineTitle,
  chapterTitle,
  position,
  total,
  completed,
}: {
  locale: SiteLocale;
  courseSlug: string;
  filter?: StudyFilter;
  courseTitle: string;
  /** Omitted on the summary, which has no line on the board. */
  lineTitle?: string;
  chapterTitle?: string;
  /** 1-based position shown in the heading. */
  position: number;
  total: number;
  /** Lines whose result is already in. */
  completed: number;
}) {
  return (
    <header className="shrink-0 border-b border-studio-border bg-studio-chrome px-4 py-3">
      <p className="truncate text-caption text-studio-muted">
        <Link href={withStudyFilter(`/courses/${courseSlug}`, filter)} className="hover:text-studio-fg">
          {courseTitle}
        </Link>
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <h1
          data-review-heading
          className="text-body font-semibold text-studio-fg"
        >
          {tCourse(locale, "course.review.heading", {
            current: formatInteger(locale, position),
            total: formatInteger(locale, total),
          })}
        </h1>
        <span className="rounded-full bg-studio-hover px-2 py-0.5 text-caption font-medium text-studio-accent-text">
          {tCourse(locale, "course.lesson.mode.train")}
        </span>
      </div>
      {lineTitle && chapterTitle ? (
        <p className="truncate text-caption text-studio-muted">
          {chapterTitle} · {lineTitle}
        </p>
      ) : null}
      <div
        role="progressbar"
        aria-label={tCourse(locale, "course.review.progressAria")}
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={Math.min(completed, total)}
        className="mt-2"
      >
        <ol className="flex gap-1" aria-hidden>
          {Array.from({ length: total }, (_, index) => {
            const done = index < completed;
            const current = !done && index === position - 1;
            return (
              <li
                key={index}
                data-review-segment
                data-state={done ? "done" : current ? "current" : "pending"}
                className={`h-1.5 flex-1 rounded-full ${
                  done
                    ? "bg-studio-accent"
                    : current
                      ? "bg-studio-track ring-2 ring-studio-accent ring-offset-1 ring-offset-studio-chrome"
                      : "bg-studio-track"
                }`}
              />
            );
          })}
        </ol>
      </div>
    </header>
  );
}

/**
 * SIG-1375: the end of the session. One row per reviewed line with the result
 * ("Sem erros" / "N erros") and when the line is due again ("em 3 dias").
 * SIG-1389: `onReviewAgain` is passed only while lines are still due, so the
 * summary offers another round without ever showing it when nothing is due.
 */
export function ReviewSummary({
  locale,
  courseSlug,
  filter = "all",
  nextLine,
  results,
  onReviewAgain,
  now = new Date(),
}: {
  locale: SiteLocale;
  courseSlug: string;
  filter?: StudyFilter;
  /** SIG-1386: the line to study next; null once every line is learned. */
  nextLine: NextStudyLine | null;
  results: readonly ReviewLineResult[];
  /** SIG-1389: starts another round with the same scope. */
  onReviewAgain?: () => void;
  now?: Date;
}) {
  return (
    <main className="min-h-0 flex-1 overflow-y-auto px-4 py-6">
      <div className="mx-auto w-full max-w-3xl">
        <h2 className="text-title font-semibold text-studio-fg">
          {tCourse(locale, "course.review.summary.heading")}
        </h2>
        <ul
          aria-label={tCourse(locale, "course.review.summary.linesAria")}
          className="mt-4 space-y-2"
        >
          {results.map((result) => (
            <li
              key={result.variationId}
              data-review-summary-line
              className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-lg border border-studio-border bg-studio-chrome px-3 py-2"
            >
              <div className="min-w-0">
                <p className="truncate text-body font-medium text-studio-fg">
                  {result.title}
                </p>
                <p className="truncate text-caption text-studio-muted">
                  {result.chapterTitle} ·{" "}
                  {tCourse(
                    locale,
                    result.moves === 1
                      ? "course.review.summary.moves.one"
                      : "course.review.summary.moves.other",
                    { count: formatInteger(locale, result.moves) },
                  )}
                </p>
              </div>
              <div className="text-right">
                <p
                  className={`text-body font-medium ${
                    result.mistakes === 0
                      ? "text-studio-success"
                      : "text-studio-warning-fg"
                  }`}
                >
                  {reviewResultText(locale, result.mistakes)}
                </p>
                <p className="text-caption text-studio-muted">
                  {tCourse(locale, "course.review.summary.nextDue", {
                    when: reviewDueLabel(locale, result.dueAt, now),
                  })}
                </p>
              </div>
            </li>
          ))}
        </ul>
        <ReviewNextActions
          locale={locale}
          courseSlug={courseSlug}
          filter={filter}
          nextLine={nextLine}
          onReviewAgain={onReviewAgain}
        />
      </div>
    </main>
  );
}

/**
 * SIG-1375: nothing is due. SIG-1386: the next line to study is offered
 * instead of only a link back to the course.
 */
export function ReviewEmptyState({
  locale,
  courseSlug,
  filter = "all",
  nextLine,
  hasStudyLines = true,
}: {
  locale: SiteLocale;
  courseSlug: string;
  filter?: StudyFilter;
  nextLine: NextStudyLine | null;
  hasStudyLines?: boolean;
}) {
  return (
    <main className="mx-auto w-full max-w-3xl px-6 py-10">
      <h1 className="text-title font-semibold text-studio-fg">
        {tCourse(locale, "course.review.title")}
      </h1>
      <p data-review-empty className="mt-2 text-body text-studio-muted">
        {tCourse(locale, "course.progress.header.noneDue")}
      </p>
      <ReviewNextActions
        locale={locale}
        courseSlug={courseSlug}
        filter={filter}
        nextLine={nextLine}
        hasStudyLines={hasStudyLines}
      />
    </main>
  );
}
