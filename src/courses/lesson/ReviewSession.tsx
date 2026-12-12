"use client";

import { isTrainable, studyScope, type StudyFilter } from "../variation-types";
import { StudyFilterSelect } from "../ui/StudyFilterSelect";
import { useMemo, useState } from "react";
import { tCourse } from "@/src/i18n/course-strings";
import type { SiteLocale } from "@/src/i18n/locale";
import { Skeleton } from "@/src/site/ui/Skeleton";
import { Button } from "@/src/studio/ui/Button";
import { usePreferencesStore } from "@/src/store/preferences-store";
import { useHydrateLocalSettingsOnce } from "@/src/store/hooks";
import { chapterIndex } from "../chapter-param";
import { CourseChrome } from "../CourseChrome";
import { MAIN_CONTENT_ID } from "@/src/site/SkipLink";
import { LockedLesson } from "../LockedLesson";
import { nextStudyLine, type NextStudyLine } from "../next-line";
import { firstDueDate } from "../progress";
import { useProjectedCourseProgress } from "../use-course-progress";
import { dueMoveQueue, orderDueMoves, reviewHref, type ReviewOrder } from "../review-queue";
import {
  PROGRESS_BROWSER_ONLY,
  loadProgress,
  saveVariationProgress,
} from "../store";
import type { Course } from "../types";
import { useCourseContent } from "../use-course-content";
import { useCourseData } from "../use-courses";
import { ReviewMove } from "./ReviewMove";
import { ReviewEmptyState, ReviewHeader, ReviewOrderToggle, ReviewSummary } from "./ReviewPanels";
import {
  lineResults,
  reviewSessionReducer,
  startReviewSession,
  type ReviewSessionState,
} from "./review-session";
import { useStoredFlag } from "./stored-flag";
import { LessonSettingsDialog, LessonSettingsTrigger } from "./LessonSettingsDialog";
import { useLessonSettings } from "./lesson-settings";

export const REVIEW_RANDOM_KEY = "chess-studio-review-random";

/**
 * SIG-1640: a review session asks the student moves that are due now, one by
 * one, in learned order (or random). Chapter cards add `?capitulo=N` and line
 * cards `?linha=<id>`, which limit the session to that chapter or line. Each
 * move is saved as soon as it is answered (the first attempt decides), so
 * leaving midway keeps the reviews already done; a missed move comes back at
 * the end. The queue is frozen when the session opens, because saving a move
 * makes it not due anymore. SIG-1389: moves that become due while the session
 * runs are not in that queue, so the summary reads the saved progress again
 * and offers "Revisar de novo" (same scope) while anything is still due.
 */
export function ReviewSession({
  course,
  chapterParam,
  lineParam,
  filter = "all",
}: {
  course: Course;
  /** Raw `?capitulo=` value, read by the server page. */
  chapterParam?: string;
  /** Raw `?linha=` value (a line id), read by the server page. */
  lineParam?: string;
  filter?: StudyFilter;
}) {
  useHydrateLocalSettingsOnce();
  const locale = usePreferencesStore((state) => state.locale);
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

  const lineId = lineParam
    ? effectiveCourse.chapters.some((chapter) => chapter.variations.some((line) => line.id === lineParam))
      ? lineParam
      : undefined
    : undefined;
  const scope = { chapterId, variationId: lineId };

  const contentReady =
    course.contentLoaded !== false || content.status === "ready";
  const [random, setRandom] = useStoredFlag(REVIEW_RANDOM_KEY, false);
  // SIG-1792: the gear's preferences, shared with the lesson header; the
  // modal (rendered with the header controls) pauses ReviewMove's timers.
  const [lessonSettings, updateLessonSettings, resetLessonSettings] = useLessonSettings();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const order: ReviewOrder = random ? "random" : "learned";
  const [session, setSession] = useState<ReviewSessionState | null>(null);
  const [queuedFor, setQueuedFor] = useState<string | null>(null);
  // The empty state uses the study target from the same snapshot as its queue.
  const [nextLine, setNextLine] = useState<NextStudyLine | null>(null);
  const [notice, setNotice] = useState("");
  const [focusBoard, setFocusBoard] = useState(false);
  const queueKey = `${course.slug}#${chapterId ?? ""}#${lineId ?? ""}#${filter}`;
  if (ready && contentReady && queuedFor !== queueKey) {
    setQueuedFor(queueKey);
    setSession(startReviewSession(orderDueMoves(dueMoveQueue(scopedCourse, progress, new Date(), scope), order)));
    setNextLine(nextStudyLine(scopedCourse, progress, chapterId));
    setNotice("");
    setFocusBoard(false);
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
          <main id={MAIN_CONTENT_ID} tabIndex={-1} role="alert" className="mx-auto max-w-5xl px-4 py-10 outline-none">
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

  // SIG-1701: inside the playing/summary header these controls merge into
  // ReviewHeader (right on desktop, compact line on phones) so the board
  // gains the old filter row's space. The empty state has no ReviewHeader,
  // so it keeps the standalone row below.
  const filterControls = (
    <>
      <LessonSettingsTrigger locale={locale} onOpen={() => setSettingsOpen(true)} open={settingsOpen} />
      {settingsOpen ? (
        <LessonSettingsDialog
          locale={locale}
          settings={lessonSettings}
          onChange={updateLessonSettings}
          onReset={resetLessonSettings}
          onClose={() => setSettingsOpen(false)}
        />
      ) : null}
      <StudyFilterSelect locale={locale} href={reviewHref(course.slug, chapterPosition ?? undefined, lineId)} filter={filter} />
      <ReviewOrderToggle
        locale={locale}
        order={order}
        onChange={(next) => {
          setRandom(next === "random");
          setSession((state) => (state ? reviewSessionReducer(state, { type: "reorder", order: next }) : state));
        }}
      />
    </>
  );
  const filterControl = (
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-studio-border px-4 py-2">
      {filterControls}
    </div>
  );

  if (!session) {
    return <ReviewSkeleton locale={locale} admin={admin} isAdmin={isAdmin} />;
  }
  if (session.total === 0) {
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

  const { total } = session;
  const current = session.queue[Math.min(session.index, session.queue.length - 1)];
  const summary = session.phase === "summary";
  // SIG-1389: the queue is frozen when the session opens, so look at the saved
  // progress again at the end. `saveVariationProgress` updates the module cache
  // synchronously, before it awaits the account write, so this also sees moves
  // answered moments ago (a missed move comes due again in hours and is not
  // offered yet).
  const summaryProgress = summary ? loadProgress(effectiveCourse) : null;
  const againDue = summaryProgress
    ? dueMoveQueue(scopedCourse, summaryProgress, new Date(), scope)
    : [];

  function answer(correct: boolean) {
    if (!session || session.phase !== "playing") {
      return;
    }
    const item = session.queue[session.index];
    if (item && !item.retry) {
      // Only the first attempt is graded; retries just bring the move back.
      const { variationId, key } = item.move;
      const saved = loadProgress(effectiveCourse)[variationId];
      const write = saveVariationProgress(
        variationId,
        { step: saved?.step ?? 0, learned: saved?.learned ?? false },
        effectiveCourse,
        { mode: "review", answers: { [key]: correct ? 0 : 1 } },
      );
      void write.then((error) => {
        if (error === PROGRESS_BROWSER_ONLY) {
          setNotice(tCourse(locale, "course.lesson.browserOnlyFallback"));
        } else if (error) {
          setNotice(error);
        }
      });
    }
    setFocusBoard(!correct);
    setSession(reviewSessionReducer(session, { type: "answer", correct }));
  }

  // SIG-1389: another round with the same scope (whole course, the chapter or
  // the line in the URL). The route does not change, so the session resets in
  // place from the progress saved by the round that just ended, not from the
  // `progress` snapshot taken when the page hydrated.
  function restartSession() {
    const saved = loadProgress(effectiveCourse);
    setSession(startReviewSession(orderDueMoves(dueMoveQueue(scopedCourse, saved, new Date(), scope), order)));
    setNextLine(nextStudyLine(scopedCourse, saved, chapterId));
    setNotice("");
    setFocusBoard(false);
  }

  const noticeBanner = notice ? (
    <p
      role="alert"
      className="border-b border-studio-border bg-studio-chrome px-4 py-2 text-center text-caption text-studio-warning-fg"
    >
      {notice}
    </p>
  ) : null;
  const reviewBar = (
    <ReviewHeader
      locale={locale}
      courseSlug={course.slug}
      courseTitle={course.title}
      filter={filter}
      lineTitle={summary ? undefined : current?.move.variationTitle}
      chapterTitle={summary ? undefined : current?.move.chapterTitle}
      position={summary ? total : Math.min(session.resolved + 1, total)}
      total={total}
      completed={session.resolved}
      controls={filterControls}
    />
  );

  // SIG-1745: the playing phase has no <main> of its own (ReviewMove is a
  // StudyLayout), so the bar + move sit inside the page's one <main>; the
  // summary phase keeps ReviewSummary's own <main> instead.
  if (summary) {
    return (
      <div className="flex h-dvh flex-col overflow-hidden bg-studio-bg">
        <CourseChrome admin={admin} isAdmin={isAdmin} />
        {reviewBar}
        {noticeBanner}
        <ReviewSummary
          locale={locale}
          courseSlug={course.slug}
          nextLine={summaryProgress ? nextStudyLine(scopedCourse, summaryProgress, chapterId) : nextLine}
          filter={filter}
          results={lineResults(session.outcomes, (id) => {
            const updated = summaryProgress?.[id];
            return firstDueDate(updated) ?? new Date().toISOString();
          })}
          onReviewAgain={
            againDue.length > 0 ? restartSession : undefined
          }
        />
      </div>
    );
  }

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-studio-bg">
      <CourseChrome admin={admin} isAdmin={isAdmin} />
      <main id={MAIN_CONTENT_ID} tabIndex={-1} className="flex min-h-0 flex-1 flex-col outline-none">
        {reviewBar}
        {noticeBanner}
        <ReviewMove
          key={`${queueKey}:${session.index}`}
          locale={locale}
          course={effectiveCourse}
          item={current}
          autoFocusBoard={focusBoard}
          onAnswer={answer}
          settings={lessonSettings}
          settingsOpen={settingsOpen}
        />
      </main>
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
        id={MAIN_CONTENT_ID}
        tabIndex={-1}
        role="status"
        aria-label={tCourse(locale, "course.lesson.loadingAria")}
        className="mx-auto grid max-w-5xl gap-6 px-4 py-6 outline-none lg:grid-cols-[minmax(0,520px)_minmax(0,1fr)]"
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
