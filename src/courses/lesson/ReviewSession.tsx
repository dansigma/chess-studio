"use client";

import { isTrainable, studyScope, type StudyFilter } from "../variation-types";
import { StudyFilterSelect } from "../ui/StudyFilterSelect";
import { useMemo, useState } from "react";
import { tCourse } from "@/src/i18n/course-strings";
import type { SiteLocale } from "@/src/i18n/locale";
import { Skeleton } from "@/src/site/ui/Skeleton";
import { Button } from "@/src/studio/ui/Button";
import { useStudioStore } from "@/src/store/studio-store";
import { chapterIndex } from "../chapter-param";
import { CourseChrome } from "../CourseChrome";
import { LockedLesson } from "../LockedLesson";
import { nextStudyLine, type NextStudyLine } from "../next-line";
import type { MoveAnswers } from "../move-progress";
import { firstDueDate } from "../progress";
import { useProjectedCourseProgress } from "../use-course-progress";
import { playableDueQueue, reviewHref, type DueLine } from "../review-queue";
import {
  PROGRESS_BROWSER_ONLY,
  loadProgress,
  saveVariationProgress,
} from "../store";
import type { Course } from "../types";
import { useCourseContent } from "../use-course-content";
import { useCourseData } from "../use-courses";
import { ReviewLine } from "./ReviewLine";
import { ReviewEmptyState, ReviewHeader, ReviewSummary } from "./ReviewPanels";
import {
  INITIAL_REVIEW_SESSION,
  reviewSessionReducer,
  type ReviewLineResult,
} from "./review-session";

/**
 * SIG-1375: a review session plays every line of the course that is due now,
 * most overdue first, in Treinar mode. Chapter cards add `?capitulo=N`, which
 * limits the session to that chapter. Each finished line is saved right away,
 * so leaving midway keeps the reviews already done; the queue itself is frozen
 * when the session opens, because saving a line makes it not due anymore.
 * SIG-1389: lines that become due while the session runs are not in that
 * frozen queue, so the summary reads the saved progress again and offers
 * "Revisar de novo" (same scope) while anything is still due.
 */
export function ReviewSession({
  course,
  chapterParam,
  filter = "all",
}: {
  course: Course;
  /** Raw `?capitulo=` value, read by the server page. */
  chapterParam?: string;
  filter?: StudyFilter;
}) {
  const locale = useStudioStore((state) => state.settings.locale);
  const [attempt, setAttempt] = useState(0);
  const content = useCourseContent(course, attempt);
  const effectiveCourse = useMemo<Course>(
    () =>
      content.status === "ready" && course.contentLoaded === false
        ? { ...course, chapters: content.chapters, contentLoaded: true }
        : course,
    [content, course],
  );
  const scopedCourse = useMemo(() => studyScope(effectiveCourse, filter), [effectiveCourse, filter]);
  const { progress: savedProgress, moveProgress, admin, isAdmin, ready } = useCourseData();
  const progress = useProjectedCourseProgress(effectiveCourse, savedProgress, moveProgress, ready);

  // `?capitulo=N` is 1-based among the chapters that have lines, the same
  // numbering the chapter grid uses.
  const shownChapters = useMemo(
    () =>
      effectiveCourse.chapters.filter(
        (chapter) => chapter.variations.length > 0,
      ),
    [effectiveCourse],
  );
  const chapterPosition = chapterIndex(chapterParam, shownChapters.length);
  const chapterId =
    chapterPosition === null
      ? undefined
      : shownChapters[chapterPosition]?.id;

  const contentReady =
    course.contentLoaded !== false || content.status === "ready";
  const [queue, setQueue] = useState<DueLine[] | null>(null);
  const [queuedFor, setQueuedFor] = useState<string | null>(null);
  // The empty state uses the study target from the same snapshot as its queue.
  const [nextLine, setNextLine] = useState<NextStudyLine | null>(null);
  const [review, setReview] = useState(INITIAL_REVIEW_SESSION);
  const [notice, setNotice] = useState("");
  const queueKey = `${course.slug}#${chapterId ?? ""}#${filter}`;
  if (ready && contentReady && queuedFor !== queueKey) {
    setQueuedFor(queueKey);
    // A due line without PGN cannot be played (an outline whose content never
    // arrived); it must not turn into an empty result in the summary.
    setQueue(playableDueQueue(scopedCourse, progress, new Date(), chapterId));
    setNextLine(nextStudyLine(scopedCourse, progress, chapterId));
    setReview(INITIAL_REVIEW_SESSION);
    setNotice("");
  }

  if (!ready || !contentReady) {
    if (course.contentLoaded === false && content.status === "locked") {
      return (
        <div className="min-h-full bg-studio-bg">
          <CourseChrome admin={admin} isAdmin={isAdmin} />
          <LockedLesson course={course} />
        </div>
      );
    }
    if (course.contentLoaded === false && content.status === "error") {
      return (
        <div className="min-h-full bg-studio-bg">
          <CourseChrome admin={admin} isAdmin={isAdmin} />
          <main role="alert" className="mx-auto max-w-5xl px-4 py-10">
            <p className="text-body text-studio-fg">
              {tCourse(locale, "course.lesson.loadError")}
            </p>
            <Button
              className="mt-3"
              variant="secondary"
              onClick={() => setAttempt((value) => value + 1)}
            >
              {tCourse(locale, "course.error.retry")}
            </Button>
          </main>
        </div>
      );
    }
    return (
      <ReviewSkeleton locale={locale} admin={admin} isAdmin={isAdmin} />
    );
  }

  const filterControl = (
    <div className="shrink-0 border-b border-studio-border px-4 py-2">
      <StudyFilterSelect locale={locale} href={reviewHref(course.slug, chapterPosition ?? undefined)} filter={filter} />
    </div>
  );

  if (!queue) {
    return <ReviewSkeleton locale={locale} admin={admin} isAdmin={isAdmin} />;
  }
  if (queue.length === 0) {
    return (
      <div className="min-h-full bg-studio-bg">
        <CourseChrome admin={admin} isAdmin={isAdmin} />
        {filterControl}
        <ReviewEmptyState
          locale={locale}
          courseSlug={course.slug}
          nextLine={nextLine}
          filter={filter}
          hasStudyLines={scopedCourse.chapters.some((chapter) => chapter.variations.some(isTrainable))}
        />
      </div>
    );
  }

  const total = queue.length;
  const current = queue[Math.min(review.index, total - 1)];
  const summary = review.phase === "summary";
  // SIG-1389: the queue is frozen when the session opens, so look at the saved
  // progress again at the end. `saveVariationProgress` updates the module cache
  // synchronously, before it awaits the account write, so this also sees lines
  // whose review ended moments ago (a missed line comes due again in hours and
  // is not offered yet).
  const summaryProgress = summary ? loadProgress(effectiveCourse) : null;
  const againDue = summaryProgress
    ? playableDueQueue(scopedCourse, summaryProgress, new Date(), chapterId)
    : [];

  function finishLine(line: DueLine, mistakes: number, answers: MoveAnswers) {
    const saved = loadProgress(effectiveCourse)[line.variation.id];
    // The local move snapshot is updated before the account write starts.
    const write = saveVariationProgress(line.variation.id, {
      step: saved?.step ?? 0,
      learned: saved?.learned ?? false,
    }, effectiveCourse, { mode: "review", answers });
    const updated = loadProgress(effectiveCourse)[line.variation.id];
    const result: ReviewLineResult = {
      variationId: line.variation.id,
      title: line.variation.title,
      chapterTitle: line.chapterTitle,
      mistakes,
      dueAt: firstDueDate(updated) ?? new Date().toISOString(),
    };
    setReview((state) =>
      reviewSessionReducer(state, {
        type: "finish",
        result,
        total,
      }),
    );
    // Save as the line ends, not when Continuar is pressed: leaving midway
    // keeps every completed review.
    void write.then(
      (error) => {
        if (error === PROGRESS_BROWSER_ONLY) {
          setNotice(tCourse(locale, "course.lesson.browserOnlyFallback"));
        } else if (error) {
          setNotice(error);
        }
      },
    );
  }

  function continueSession() {
    setReview((state) =>
      reviewSessionReducer(state, { type: "next", total }),
    );
  }

  // SIG-1389: another round with the same scope (whole course or the chapter
  // in the URL). The route does not change, so the session resets in place
  // from the progress saved by the round that just ended, not from the
  // `progress` snapshot taken when the page hydrated.
  function restartSession() {
    const saved = loadProgress(effectiveCourse);
    const now = new Date();
    setQueue(playableDueQueue(scopedCourse, saved, now, chapterId));
    setNextLine(nextStudyLine(scopedCourse, saved, chapterId));
    setReview(INITIAL_REVIEW_SESSION);
    setNotice("");
  }

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-studio-bg">
      <CourseChrome admin={admin} isAdmin={isAdmin} />
      {filterControl}
      <ReviewHeader
        locale={locale}
        courseSlug={course.slug}
        courseTitle={course.title}
        filter={filter}
        lineTitle={summary ? undefined : current.variation.title}
        chapterTitle={summary ? undefined : current.chapterTitle}
        position={summary ? total : review.index + 1}
        total={total}
        completed={review.results.length}
      />
      {notice ? (
        <p
          role="alert"
          className="border-b border-studio-border bg-studio-chrome px-4 py-2 text-center text-caption text-studio-warning-fg"
        >
          {notice}
        </p>
      ) : null}
      {summary ? (
        <ReviewSummary
          locale={locale}
          courseSlug={course.slug}
          nextLine={summaryProgress ? nextStudyLine(scopedCourse, summaryProgress, chapterId) : nextLine}
          filter={filter}
          results={review.results}
          onReviewAgain={
            againDue.length > 0 ? restartSession : undefined
          }
        />
      ) : (
        <ReviewLine
          key={`${queueKey}:${current.variation.id}`}
          locale={locale}
          course={effectiveCourse}
          line={current}
          onFinish={(result) => finishLine(current, result.mistakes, result.answers)}
          onContinue={continueSession}
        />
      )}
    </div>
  );
}

function ReviewSkeleton({
  locale,
  admin,
  isAdmin,
}: {
  locale: SiteLocale;
  admin: boolean;
  isAdmin: boolean;
}) {
  return (
    <div className="min-h-full bg-studio-bg">
      <CourseChrome admin={admin} isAdmin={isAdmin} />
      <main
        role="status"
        aria-label={tCourse(locale, "course.lesson.loadingAria")}
        className="mx-auto grid max-w-5xl gap-6 px-4 py-6 lg:grid-cols-[minmax(0,520px)_minmax(0,1fr)]"
      >
        <Skeleton className="aspect-square w-full" />
        <div className="space-y-3">
          <Skeleton className="w-2/3" />
          <Skeleton lines={4} />
        </div>
      </main>
    </div>
  );
}
