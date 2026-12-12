"use client";

import { VariationReader } from "./lesson/VariationReader";
import { isTrainable, matchesStudyFilter, STUDY_FILTER_PARAM, studyFilter, withStudyFilter } from "./variation-types";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Chess, type Square } from "chess.js";
import { Dumbbell, ExternalLink, GitBranch, GraduationCap, Lightbulb, Swords } from "lucide-react";
import { formatSanForLocale } from "@/src/chess/move-notation";
import { importPgn } from "@/src/chess/pgn";
import { START_FEN } from "@/src/chess/tree";
import { isTestChapter } from "./types";
import { colorToSide, hasCustomStart, lineStudentColor } from "./student-side";
import { MARK_FILL } from "@/src/chess/marks";
import { playMoveSound } from "@/src/chess/move-sound";
import { shareBoardUrl, writeCourseStudyImport } from "@/src/chess/share-board";
import { useStudioStore } from "@/src/store/studio-store";
import { useHydrateLocalSettingsOnce } from "@/src/store/hooks";
import { usePreferencesStore } from "@/src/store/preferences-store";
import { Button, buttonClasses } from "@/src/studio/ui/Button";
import { MoveNavBar } from "@/src/studio/ui/MoveNavBar";
import { AddToRepertoireDialog } from "./ui/AddToRepertoireDialog";
import { playFromHere } from "./ui/PlayFromHereButton";
import { repertoireImport } from "./studio-bridge";
import { Skeleton } from "@/src/site/ui/Skeleton";
import { lineAnswers, newMoveSteps, studentMoveKey, type MoveResult } from "./move-progress";
import { useProjectedCourseProgress } from "./use-course-progress";
import { nextLineHref } from "./next-line";
import {
  lessonFrames,
  progressAfterStep,
  classifyStudentMove,
  sidelineCommentForMove,
  studentMoveSan,
} from "./lesson.ts";
import { canReadSidelinesAt, sidelineTrailTop, type SidelineTrail } from "./lesson/commentary-model";
import {
  PROGRESS_BROWSER_ONLY,
  findVariation,
  loadProgress,
  saveVariationProgress,
} from "./store";
import { recordEnrollment } from "./enrollment";
import { trackFunnelEventOnce } from "@/src/lib/analytics-reporter";
import { loginHref } from "@/src/lib/auth/redirect-path";
import { createBrowserSupabase } from "@/src/lib/supabase/client";
import { tCourse } from "@/src/i18n/course-strings";
import { formatInteger } from "@/src/i18n/format";
import { useCourseData } from "./use-courses";
import { useCourseContent, type ContentState } from "./use-course-content";
import { useUrlSearchParams } from "./use-url-params";
import { LessonStaticText } from "./lesson/LessonStaticText";
import { LockedLesson } from "./LockedLesson";
import { LineCommunity } from "./community/LineCommunity";
import { CourseChrome } from "./CourseChrome";
import { SiteFooter } from "@/src/site/SiteFooter";
import { MAIN_CONTENT_ID } from "@/src/site/SkipLink";
import { AdminPreviewBanner } from "./ui/AdminPreviewBanner";
import { StudyBoard } from "./ui/StudyBoard";
import { LessonHeader } from "./lesson/LessonHeader";
import { LessonDisplayControls } from "./lesson/LessonDisplayControls";
import {
  LessonChapterDrawer,
  LessonChapterSidebar,
  LessonSidebarTrigger,
} from "./lesson/LessonChapterSidebar";
import { useFixedHeader, useSidebarCollapsed } from "./lesson/lesson-display";
import { chapterSummary } from "./progress-summary";
import { reviewHref } from "./review-queue";
import { StudyLayout } from "./lesson/StudyLayout";
import { useLessonVideos } from "./lesson/use-lesson-videos";
import { courseMoveNavLabels, StudyTransport } from "./lesson/StudyTransport";
import { ShortcutsDialog } from "./lesson/ShortcutsDialog";
import { LessonSettingsDialog, LessonSettingsTrigger } from "./lesson/LessonSettingsDialog";
import { scaledDelayMs, useLessonSettings } from "./lesson/lesson-settings";
import { LessonMoveList, LessonMoveStrip } from "./lesson/LessonMoveList";
import { LessonPinnedComment } from "./lesson/LessonPinnedComment";
import { Segmented } from "@/src/studio/ui/Controls";
import { LessonSummaryPanel } from "./lesson/LessonSummary";
import { chapterSegments, lessonShortcut } from "./lesson/model";
import {
  INITIAL_LESSON_SESSION,
  autoAdvance,
  guideArrows,
  guideComment,
  hintArrows,
  hintSquares,
  lessonOpenStep,
  lessonSessionReducer,
  lessonSummary,
  lessonWaiting,
  quizCounter,
  quizResults,
  type LessonMode,
  type LessonSession,
} from "./lesson/session.ts";
import type { Course, CourseChapter, CourseVariation } from "./types";

export function LessonView({
  course,
  variationId,
  previewBasePath,
  previewQueueHref,
  initialContent,
}: {
  course: Course;
  variationId: string;
  previewBasePath?: string;
  previewQueueHref?: string;
  /** SIG-1714: server-loaded gated content (free) or locked seed (premium). */
  initialContent?: ContentState;
}) {
  const router = useRouter();
  useHydrateLocalSettingsOnce();
  const isPreview = Boolean(previewBasePath || previewQueueHref);
  // SIG-1119: the gated lesson payload. Seed/local courses ship full content
  // (contentLoaded undefined) and skip the fetch; outline rows load it here.
  // SIG-1714: a server-seeded payload renders the real lesson on the server
  // already (free courses), so no skeleton/flash and crawlers see the text.
  const [attempt, setAttempt] = useState(0);
  const content = useCourseContent(course, attempt, true, initialContent);
  const effectiveCourse = useMemo<Course>(
    () =>
      content.status === "ready" && course.contentLoaded === false
        ? { ...course, chapters: content.chapters, contentLoaded: true }
        : course,
    [content, course],
  );
  // SIG-1373: one reducer for the guided pass (Aprender) and the test pass
  // (Treinar). Browsing back only moves the view and never saves progress.
  const [session, setSession] = useState<LessonSession>(INITIAL_LESSON_SESSION);
  const [notice, setNotice] = useState("");
  // SIG-1756: the rejected move at the open question (wrong or accepted
  // alternative) and the author's sideline comment on it, if any. Cleared
  // wherever `notice` is cleared (advance, browse, restart, reopen).
  const [playedMove, setPlayedMove] = useState<{ san: string; sidelineComment: string } | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [flipped, setFlipped] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  // SIG-1792: the gear's per-device lesson preferences; the modal pauses
  // autoplay and lesson shortcuts while it is open (see below).
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [lessonSettings, updateLessonSettings, resetLessonSettings] = useLessonSettings();
  // SIG-1799: the header's fixed preference (per device); toggling it only
  // re-renders the bar — the session above is never reset by display changes.
  const [fixedHeader] = useFixedHeader();
  // SIG-1787: the chapter sidebar's persisted collapse (display controls)
  // and the below-`xl` drawer that serves the same list on narrow windows.
  const [sidebarCollapsed, setSidebarCollapsed, clearSidebarCollapsed] = useSidebarCollapsed();
  const [sidebarDrawerOpen, setSidebarDrawerOpen] = useState(false);
  const [addToRepertoire, setAddToRepertoire] = useState(false);
  const [lessonKey, setLessonKey] = useState<string | null>(null);
  // SIG-1700: panel tabs live in session state only (never persisted).
  const [panelTab, setPanelTab] = useState<"lesson" | "discussion">("lesson");
  // SIG-1798: sideline positions entered from the commentary panel, deepest
  // last. View-only browse state — it never writes progress (see `go`).
  const [sidelineTrail, setSidelineTrail] = useState<SidelineTrail>([]);
  const [discussionCount, setDiscussionCount] = useState<number | null>(null);
  // Moves first learned here keep the first-pass Train scheduling rule.
  const learnedInSession = useRef(new Map<string, Set<string>>());
  const continueButtonRef = useRef<HTMLButtonElement>(null);
  const boardContainerRef = useRef<HTMLDivElement>(null);
  const wasRevealingRef = useRef(false);
  const locale = usePreferencesStore((state) => state.locale);
  const moveSound = useStudioStore((state) => state.settings.moveSound);
  const {
    progress: savedProgress,
    moveProgress,
    refreshProgress,
    admin,
    isAdmin,
    ready: progressReady,
    signedIn,
    userId,
  } = useCourseData();

  const contentReadable = course.contentLoaded !== false || content.status === "ready";
  const effectiveProgress = useProjectedCourseProgress(
    effectiveCourse, savedProgress, moveProgress, !isPreview && progressReady,
  );
  const effectiveReady = isPreview || progressReady;

  const loaded: {
    course: Course;
    chapter: CourseChapter;
    variation: CourseVariation;
  } | null = useMemo(() => {
    const found = findVariation(effectiveCourse, variationId);
    return found
      ? {
          course: effectiveCourse,
          chapter: found.chapter,
          variation: found.variation,
        }
      : null;
  }, [effectiveCourse, variationId]);
  const lessonVideos = useLessonVideos(course.id, loaded?.chapter, loaded?.variation, signedIn && !isPreview);
  const frames = useMemo(() => {
    if (!loaded) {
      return [];
    }
    return lessonFrames(
      importPgn(loaded.variation.pgn).tree,
      loaded.course.color,
    );
  }, [loaded]);

  const informational = loaded?.variation.kind === "informational";
  // SIG-1647: a Test chapter goes straight to the quiz; the author's text is the solution after the answer.
  const isTest = isTestChapter(loaded?.chapter);
  // SIG-1714: study filter from URL state (CourseView pattern) — reading it
  // via useSearchParams bailed this tree out of the ISR prerender.
  const filterParam = useUrlSearchParams().get(STUDY_FILTER_PARAM);
  const filter = useMemo(() => studyFilter(filterParam), [filterParam]);
  const lastStep = Math.max(frames.length - 1, 0);
  const currentLessonKey = `${course.slug}/${variationId}`;
  if (lessonKey !== currentLessonKey && effectiveReady && contentReadable && loaded && !informational) {
    setLessonKey(currentLessonKey);
    const saved = effectiveProgress[variationId];
    const steps = newMoveSteps(frames, saved?.studentMoves);
    const firstNewStep = steps.values().next().value;
    const allKnown = steps.size === 0 && frames.some((frame) => frame.move?.student);
    // SIG-1757: a fully known line is training material, not new learning —
    // reopening it starts in Treinar instead of "Aprender · 0 lances novos".
    const mode: LessonMode = isTest || allKnown ? "train" : lessonModeFromUrl();
    setSession(
      lessonSessionReducer(INITIAL_LESSON_SESSION, {
        type: "open",
        mode,
        // Fresh passes animate the opening. Resumes open at the later frontier.
        step: allKnown && mode === "learn"
          ? lastStep
          : lessonOpenStep(mode, saved, lastStep, saved?.step ? firstNewStep : undefined),
        newSteps: allKnown && mode === "train" ? undefined : steps,
        lastStep,
      }),
    );
    setFlipped(false);
    setShowShortcuts(false);
    setNotice("");
    setPlayedMove(null);
    setSelected(null);
    setSidelineTrail([]);
    setPanelTab("lesson");
    setDiscussionCount(null);
    setSidebarDrawerOpen(false);
  }

  const frame = frames[Math.min(session.viewStep, lastStep)];
  const waiting = lessonWaiting(session, frame);
  const knownStudentMove = Boolean(frame?.move?.student && session.newSteps && !session.newSteps.has(session.viewStep));
  const firstNewStep = session.newSteps?.values().next().value;
  const fastForward = knownStudentMove || (firstNewStep !== undefined && session.viewStep < firstNewStep);
  const canPlayWholeLine = Boolean(session.newSteps && frames.some(
    (frame, step) => frame.move?.student && !session.newSteps?.has(step),
  ));
  const finished = session.phase === "summary";
  // SIG-1718/SIG-1798: sideline reading in Learn and, once the quiz is
  // finished, in the summary — never while a (non-test) question is open.
  // The panel additionally only offers sidelines branching before the
  // reached frontier, so a pending question's solution stays hidden.
  const showSidelines = !session.revealing && (session.mode === "learn" || isTest || finished);
  const browsedSideline = sidelineTrailTop(sidelineTrail);
  const summary = lessonSummary(session, frames);
  const studentColor = loaded ? lineStudentColor(loaded.course.color, frames[0]?.fen ?? START_FEN) : "white";
  const studentSide = colorToSide(studentColor);
  // SIG-1374: Treinar continues along the course order; the course page is
  // both the after-the-last-line target and the "Curso concluído" label.
  const courseHref = previewBasePath ?? (loaded ? `/courses/${loaded.course.slug}` : "");
  const backHref = withStudyFilter(courseHref, filter);
  const nextHref = loaded ? nextLineHref(loaded.course, variationId, courseHref, filter) : "";
  const atCourseEnd = nextHref === backHref;

  // SIG-1052: first open per signed-in user and course, only when the lesson
  // content is actually readable. Seed/local courses ship full content
  // (contentLoaded undefined) and record normally; gated rows record once the
  // fetch resolves to ready. Locked/loading/error lessons record nothing.
  useEffect(() => {
    if (isPreview || isAdmin || !signedIn || !userId || course.builtin || course.status !== "published" || !contentReadable) {
      return;
    }
    const supabase = createBrowserSupabase();
    if (!supabase) {
      return;
    }
    void recordEnrollment(supabase, userId, course.id);
  }, [isPreview, isAdmin, signedIn, userId, course.builtin, course.id, course.status, contentReadable]);

  // SIG-1736: first lesson started in this browser (once per browser via a
  // localStorage flag; the reporter swallows all failures). Fires for any
  // readable lesson — signed-in or guest — but not for admins or previews.
  useEffect(() => {
    if (isPreview || isAdmin || !contentReadable || !loaded) {
      return;
    }
    trackFunnelEventOnce({ event: "first_lesson_started", locale });
  }, [isPreview, isAdmin, contentReadable, loaded, locale]);

  function persist() {
    // SIG-1798: advancing the real session leaves any sideline browse behind.
    setSidelineTrail([]);
    const advanced = lessonSessionReducer(session, { type: "advance", lastStep });
    const completed = advanced.phase === "summary";
    const nextStep = advanced.reachedStep;
    if (session.mode === "learn" && completed) {
      startMode("train");
    } else {
      setSession(advanced);
    }
    if (moveSound && !fastForward && session.reachedStep < lastStep) {
      playMoveSound();
    }
    setNotice("");
    setPlayedMove(null);
    setSelected(null);
    if (isPreview || (!completed && (session.mode === "train" || fastForward))) {
      return;
    }
    const current = loadProgress(effectiveCourse)[variationId];
    const next = progressAfterStep(current, session.reachedStep, nextStep, frames.length);
    let result: MoveResult | undefined;
    const key = waiting && frame ? studentMoveKey(frame) : null;
    let firstTrain = learnedInSession.current.get(currentLessonKey);
    if (!firstTrain) {
      firstTrain = new Set();
      learnedInSession.current.set(currentLessonKey, firstTrain);
    }
    if (session.mode === "learn" && (key || nextStep >= lastStep)) {
      // A legacy resume step may already be past student moves that have no
      // schedule. Completing Learn credits those moves as part of this pass.
      const answers = nextStep >= lastStep ? lineAnswers(frames, {}, session.newSteps) : {};
      if (key) {
        answers[key] = session.mistakesByStep?.[session.reachedStep] ?? 0;
      }
      const known = new Set(current?.studentMoves?.filter((move) => move.progress).map((move) => move.key));
      for (const answered of Object.keys(answers)) {
        if (!known.has(answered)) {
          firstTrain.add(answered);
        }
      }
      result = { mode: "learn", answers };
    } else if (session.mode === "train" && nextStep >= lastStep) {
      result = { mode: "train", answers: lineAnswers(frames, advanced.againByStep, session.newSteps), firstTrain };
      learnedInSession.current.delete(currentLessonKey);
    }
    // A replay can change the schedule while the saved Learn frontier stays put.
    void saveVariationProgress(variationId, { step: next.step, learned: next.learned || completed }, effectiveCourse, result).then(
      (error) => {
        if (error === PROGRESS_BROWSER_ONLY) {
          setNotice(tCourse(locale, "course.lesson.browserOnlyFallback"));
        } else if (error) {
          setNotice(error);
        }
      },
    );
    refreshProgress();
  }

  /**
   * SIG-1798: enter/leave a sideline from the commentary panel. View-only:
   * it changes only what the board shows, never the session or progress.
   * The panel only offers readable sidelines, and this re-checks the same
   * reveal rules so a pending Train/Test solution can never be exposed
   * through a sideline link, its notation or its marks.
   */
  function handleSidelineTrailChange(next: SidelineTrail) {
    const top = sidelineTrailTop(next);
    if (top && (!showSidelines || !canReadSidelinesAt(top.branchStep, session.reachedStep, finished))) {
      return;
    }
    setSelected(null);
    setSidelineTrail(next);
  }

  // Navigation only: never persists, never reveals frames past the reached one.
  function go(nextStep: number) {
    if (session.revealing) {
      return;
    }
    // SIG-1798: main-line navigation exits any browsed sideline.
    setSidelineTrail([]);
    if (moveSound && nextStep > session.viewStep && session.viewStep < Math.min(session.reachedStep, lastStep)) {
      playMoveSound();
    }
    setSession((state) =>
      lessonSessionReducer(state, { type: "view", step: nextStep, lastStep }),
    );
    setNotice("");
    setPlayedMove(null);
    setSelected(null);
  }

  function playExpected() {
    // The toolbar, keyboard and pending opponent timer share this action.
    if (browsedSideline) return;
    if (session.viewStep < session.reachedStep) {
      go(session.viewStep + 1);
      return;
    }
    if (session.revealing || autoAdvance(session, frame)) {
      persist();
    }
  }

  function tryStudentMove(from: string, to: string): boolean {
    if (browsedSideline || !waiting || !frame?.move?.student || from === to) {
      return false;
    }
    const result = classifyStudentMove(frame, from, to);
    // SIG-1756: remember the rejected move so the feedback can name it and,
    // when the author wrote it as a sideline, quote that sideline's comment.
    // A sideline move at a student turn classifies as an accepted
    // alternative, so this covers that soft-fail path as well as a plain
    // wrong move; the correct move/comment stay hidden until a mistake
    // actually reveals them (Train), exactly as before.
    const playedSan = studentMoveSan(frame.fen, from, to) ?? `${from}-${to}`;
    const rejectedMove = {
      san: playedSan,
      sidelineComment: sidelineCommentForMove(frame, playedSan),
    };
    if (result === "alternative") {
      setPlayedMove(rejectedMove);
      setNotice(tCourse(locale, "course.lesson.alternativeMove"));
      setSelected(null);
      return false;
    }
    if (result === "wrong") {
      // SIG-1792: reduce first so the feedback knows whether this attempt
      // reveals. An immediate retry still pending must not name the correct
      // move (or quote the played move's sideline) — in a Test chapter that
      // would leak the answer before the final attempt.
      const nextSession = lessonSessionReducer(session, {
        type: "wrong",
        immediateRetry: lessonSettings.immediateRetry,
        maxAttempts: lessonSettings.maxAttempts,
      });
      setSession(nextSession);
      if (nextSession.revealing) {
        setPlayedMove(rejectedMove);
        setNotice(
          tCourse(locale, "course.lesson.quiz.answer", {
            played: formatSanForLocale(playedSan, locale),
            move: formatSanForLocale(frame.move.san, locale),
          }),
        );
      } else if (session.mode === "train") {
        setPlayedMove(null);
        setNotice(tCourse(locale, "course.lesson.settings.tryAgain"));
      } else {
        setPlayedMove(rejectedMove);
        setNotice(tCourse(locale, "course.lesson.notInLine"));
      }
      setSelected(null);
      // The board rejects the move and keeps the student on the same frame.
      return false;
    }
    persist();
    return true;
  }

  function revealHint() {
    setSidelineTrail([]);
    setSession((state) => lessonSessionReducer(state, { type: "hint" }));
  }

  // The address keeps the selected mode on reload.
  function startMode(requested: LessonMode, wholeLine = session.newSteps?.size === 0) {
    setSidelineTrail([]);
    const mode: LessonMode = isTest ? "train" : requested;
    setSession((state) =>
      lessonSessionReducer(state, { type: "start", mode, lastStep, wholeLine }),
    );
    setNotice("");
    setPlayedMove(null);
    setSelected(null);
    syncModeUrl(mode);
  }

  const endStep = session.reachedStep;
  const quiz = session.mode === "train" && !finished ? quizCounter(session, frames) : undefined;
  const actions = useRef({
    go,
    playExpected,
    startTrain: () => startMode("train"),
    step: session.viewStep,
    waiting,
    revealing: Boolean(session.revealing),
    done: finished,
    mode: session.mode,
    nextHref,
    endStep,
    ready: Boolean(frame) && effectiveReady && contentReadable && !informational,
    dialogOpen: false,
  });
  useEffect(() => {
    actions.current = {
      go,
      playExpected,
      startTrain: () => startMode("train"),
      step: session.viewStep,
      waiting,
      revealing: Boolean(session.revealing),
      done: finished,
      mode: session.mode,
      nextHref,
      endStep,
      ready: Boolean(frame) && effectiveReady && contentReadable && !informational,
      dialogOpen: showShortcuts || sidebarDrawerOpen || settingsOpen,
    };
  });

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const current = actions.current;
      if (!current.ready) {
        return;
      }
      const action = lessonShortcut(event, { dialogOpen: current.dialogOpen });
      if (!action) {
        return;
      }
      // Space / Enter act as Continue after a mistake or the summary's primary
      // button; otherwise they keep their normal browser behaviour.
      if (action === "primary" && !current.done && !current.revealing) {
        return;
      }
      event.preventDefault();
      if (action === "start") {
        current.go(0);
      } else if (action === "back") {
        current.go(current.step - 1);
      } else if (action === "forward") {
        if (!current.waiting && !current.done) {
          current.playExpected();
        }
      } else if (action === "end") {
        if (current.endStep > current.step) {
          current.go(current.endStep);
        }
      } else if (action === "flip") {
        setFlipped((value) => !value);
      } else if (action === "primary") {
        if (current.revealing) {
          current.playExpected();
        } else if (current.mode === "train") {
          router.push(current.nextHref);
        } else {
          current.startTrain();
        }
      } else {
        setShowShortcuts(true);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router]);

  // SIG-1682: move focus to "Continuar" on a mistake so Enter/Space advances,
  // and return focus to the board container once the student continues.
  useEffect(() => {
    if (session.revealing) {
      continueButtonRef.current?.focus();
    } else if (wasRevealingRef.current) {
      boardContainerRef.current?.focus();
    }
    wasRevealingRef.current = Boolean(session.revealing);
  }, [session.revealing]);

  // SIG-1373: the opponent answers by itself after a short pause. SIG-1374
  // keeps that rule in Treinar, where only the student's own moves wait.
  // Reduced motion means no pause animation: advance right away.
  const shouldAutoAdvance =
    lessonKey === currentLessonKey &&
    effectiveReady &&
    !informational &&
    !sidebarDrawerOpen &&
    // SIG-1792: nothing auto-plays behind the settings modal.
    !settingsOpen &&
    !browsedSideline &&
    autoAdvance(session, frame);
  useEffect(() => {
    if (!shouldAutoAdvance) {
      return;
    }
    const reduced =
      window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;
    const timer = window.setTimeout(
      () => actions.current.playExpected(),
      // SIG-1792: teach/quiz speed scales the pause; reduced motion wins.
      scaledDelayMs(
        fastForward ? 100 : 500,
        session.mode === "train" ? lessonSettings.quizSpeed : lessonSettings.teachSpeed,
        reduced,
      ),
    );
    return () => window.clearTimeout(timer);
  }, [shouldAutoAdvance, fastForward, session.mode, session.viewStep, session.reachedStep, lessonSettings.teachSpeed, lessonSettings.quizSpeed]);

  const dests = useMemo(() => {
    if (!selected || !frame || !waiting) {
      return [] as string[];
    }
    try {
      const chess = new Chess(frame.fen);
      return chess
        .moves({ square: selected as Square, verbose: true })
        .map((move) => move.to);
    } catch {
      return [] as string[];
    }
  }, [frame, selected, waiting]);

  const previewBanner = previewQueueHref ? (
    <AdminPreviewBanner href={previewQueueHref} locale={locale} />
  ) : null;

  if (!loaded) {
    return (
      <div className="min-h-full bg-studio-bg">
        <CourseChrome admin={admin} isAdmin={isAdmin} />
        {previewBanner}
        <main id={MAIN_CONTENT_ID} tabIndex={-1} className="px-6 py-10 text-studio-muted outline-none">
          {tCourse(locale, "course.lesson.notFound")}
        </main>
        <SiteFooter />
      </div>
    );
  }
  // SIG-1119: the database refused course_content (or the fetch is still in
  // flight / failed): no PGN is available, so show the outline + next step
  // instead of the board. Seed/local courses always resolve ready above.
  if (course.contentLoaded === false && content.status !== "ready") {
    if (content.status === "locked") {
      return (
        <div className="min-h-full bg-studio-bg">
          <CourseChrome admin={admin} isAdmin={isAdmin} />
          {previewBanner}
          <LockedLesson course={course} courseHref={courseHref || undefined} variationTitle={loaded.variation.title} />
          <SiteFooter />
        </div>
      );
    }
    return (
      <div className="min-h-full bg-studio-bg">
        <CourseChrome admin={admin} isAdmin={isAdmin} />
        {previewBanner}
        {content.status === "error" ? (
          <main id={MAIN_CONTENT_ID} tabIndex={-1} className="mx-auto max-w-5xl px-4 py-10 outline-none" role="alert">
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
        ) : (
          <LessonSkeleton
            label={tCourse(locale, "course.lesson.loadingAria")}
          />
        )}
        <SiteFooter />
      </div>
    );
  }
  if (!frame || !effectiveReady) {
    // SIG-1714: content is readable but per-user progress has not loaded
    // yet (always true on the server). Show the lesson's real text — the
    // same markup the first client render produces, so hydration matches
    // and no-JS crawlers get the title, prose and move list — instead of
    // a skeleton. The interactive board swaps in once progress resolves.
    // A Test chapter's text is the quiz solution (SIG-1647): never print it
    // before the student answers, so those keep the skeleton.
    if (loaded && frames.length > 0 && !isTest) {
      return (
        <div className="min-h-full bg-studio-bg">
          <CourseChrome admin={admin} isAdmin={isAdmin} />
          {previewBanner}
          <main id={MAIN_CONTENT_ID} tabIndex={-1} className="outline-none">
            <LessonStaticText
              courseTitle={loaded.course.title}
              chapterTitle={loaded.chapter.title}
              title={loaded.variation.title}
              frames={frames}
              locale={locale}
            />
          </main>
          <SiteFooter />
        </div>
      );
    }
    return (
      <div className="min-h-full bg-studio-bg">
        <CourseChrome admin={admin} isAdmin={isAdmin} />
        {previewBanner}
        <LessonSkeleton label={tCourse(locale, "course.lesson.loadingAria")} />
        <SiteFooter />
      </div>
    );
  }

  // SIG-1787: all chapters of the course, expandable, in the left sidebar
  // (and in the drawer below `xl`). Preview has no review route, so its
  // Review tab is omitted there, matching the line cards' preview rule.
  const sidebarContent = (
    <LessonChapterSidebar
      locale={locale}
      course={loaded.course}
      courseHref={courseHref}
      currentVariationId={variationId}
      filter={filter}
      progress={effectiveProgress}
      reviewHref={isPreview ? undefined : withStudyFilter(reviewHref(loaded.course.slug), filter)}
      onNavigate={() => setSidebarDrawerOpen(false)}
    />
  );
  const sidebarButton = (
    <span className="xl:hidden">
      <LessonSidebarTrigger
        locale={locale}
        open={sidebarDrawerOpen}
        onClick={() => setSidebarDrawerOpen(true)}
      />
    </span>
  );
  const displayControls = (
    <LessonDisplayControls
      locale={locale}
      sidebarCollapsed={sidebarCollapsed}
      onToggleSidebar={() => setSidebarCollapsed(!sidebarCollapsed)}
      onResetSidebar={clearSidebarCollapsed}
    />
  );
  const sidebarDrawer = sidebarDrawerOpen ? (
    <LessonChapterDrawer locale={locale} onClose={() => setSidebarDrawerOpen(false)}>
      {sidebarContent}
    </LessonChapterDrawer>
  ) : null;

  if (informational) {
    return (
      <div className="flex h-dvh flex-col overflow-hidden bg-studio-bg">
        <CourseChrome admin={admin} isAdmin={isAdmin} />
        {previewBanner}
        <VariationReader
          key={variationId}
          navigation={{ sidebarContent, sidebarCollapsed, sidebarButton, sidebarDrawerOpen, sidebarDrawer, displayControls }}
          id={variationId}
          title={loaded.variation.title}
          courseTitle={loaded.course.title}
          courseHref={backHref}
          color={studentColor}
          frames={frames}
          locale={locale}
          videoUrl={loaded.chapter.videoUrl}
          videoTitle={loaded.chapter.title}
          videos={lessonVideos.videos}
          watched={lessonVideos.watched}
          onWatched={lessonVideos.onWatched}
        />
        {/* SIG-1743: shared site footer on lesson pages, reader included;
            hidden below lg in this h-dvh shell so phones keep the board. */}
        <SiteFooter hideBelowLg />
      </div>
    );
  }

  // SIG-1792: the finished recap can hide hint marks when asked to.
  const hideRecapHint = finished && lessonSettings.hideHintInRecap && session.hintsUsed > 0;
  const showMarks = (session.mode === "learn" || finished) && !hideRecapHint;
  const displayedPosition = browsedSideline ?? frame;
  const previous =
    session.viewStep > 0 ? frames[session.viewStep - 1]?.move : null;
  const squareStyles: Record<
    string,
    { backgroundColor?: string; backgroundImage?: string; boxShadow?: string }
  > = {};
  // Treinar hides every guide while playing; only the hint ladder may light
  // a square, and the plan comes back on the summary.
  if (previous && session.mode === "learn") {
    squareStyles[previous.from] = {
      backgroundColor: "rgba(186, 202, 68, 0.72)",
    };
    squareStyles[previous.to] = { backgroundColor: "rgba(186, 202, 68, 0.72)" };
  }
  for (const square of hintSquares(session, frame)) {
    squareStyles[square] = {
      ...(squareStyles[square] ?? {}),
      backgroundColor: MARK_FILL.B,
    };
  }
  if (selected) {
    squareStyles[selected] = {
      ...(squareStyles[selected] ?? {}),
      boxShadow: "inset 0 0 0 3px rgba(255, 255, 255, 0.55)",
    };
  }
  // SIG-1792: legal-move dots are a preference (click-to-move still uses
  // `dests` above, so hiding the dots never breaks click-to-click play).
  if (lessonSettings.highlightLegalMoves) {
    for (const square of dests) {
      squareStyles[square] = {
        ...(squareStyles[square] ?? {}),
        backgroundImage:
          "radial-gradient(circle, rgba(0,0,0,0.28) 22%, transparent 23%)",
      };
    }
  }
  // Aprender's blue guide arrow and Treinar's second hint/mistake reveal never overlap.
  // SIG-1792: per-mode guided arrows from the gear (a pending Test question
  // is never guided — see `guideArrows`).
  const arrows = hideRecapHint
    ? []
    : [
        ...guideArrows(session, frame, {
          guidedWhileLearning: lessonSettings.guidedWhileLearning,
          guidedWhileReviewing: lessonSettings.guidedWhileReviewing,
          testChapter: isTest,
        }),
        ...hintArrows(session, frame),
      ];
  const revealComment = session.revealing ? guideComment(frames, session.viewStep) : "";
  const orientation =
    (studentColor === "white") !== flipped ? "white" : "black";
  const segments = chapterSegments({
    variations: loaded.chapter.variations.filter((line) => isTrainable(line) && matchesStudyFilter(line, filter)),
  }, effectiveProgress, variationId);
  // SIG-1787: the summary's chapter tally. `chapterSummary` reads the saved
  // progress snapshot, which may not include the pass that just finished,
  // so a finished line this pass counts itself when it is not counted yet.
  let chapterCompleted;
  if (summary) {
    const { learned, total } = chapterSummary(loaded.chapter, effectiveProgress, new Date());
    const justLearned = finished && isTrainable(loaded.variation) && !effectiveProgress[variationId]?.learned;
    chapterCompleted = { learned: justLearned ? learned + 1 : learned, total };
  }

  // SIG-1700: the guidance line lives only in the pinned block; the footer
  // renders only when it holds an interactive control. Tabs appear only
  // where the community block itself renders (signed-in, published course).
  const communityUserId = isPreview ? null : userId;
  const showCommunityTabs = Boolean(
    communityUserId && !loaded.course.builtin && loaded.course.status === "published",
  );
  const activePanelTab = showCommunityTabs ? panelTab : "lesson";
  const lessonGuide =
    waiting && session.mode === "learn" ? guideComment(frames, session.viewStep) : undefined;
  const guidance = waiting
    ? tCourse(
        locale,
        session.mode === "train" && session.hintLevel === 0
          ? "course.lesson.hintHidden"
          : "course.lesson.hintShown",
      )
    : null;
  const discussionLabel =
    discussionCount === null
      ? tCourse(locale, "course.lesson.tab.discussion")
      : tCourse(locale, "course.lesson.tab.discussionCount", {
          count: formatInteger(locale, discussionCount),
        });

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-studio-bg">
      <CourseChrome admin={admin} isAdmin={isAdmin} />
      {previewBanner}
      {/* SIG-1745: one <main> for the lesson (the header bar inside it is
          not a second banner landmark); the site header above is the banner. */}
      <main id={MAIN_CONTENT_ID} tabIndex={-1} className={`flex min-h-0 flex-1 flex-col outline-none ${fixedHeader ? "" : "overflow-y-auto [&>[data-study-grid]]:min-h-full max-lg:[&>[data-study-grid]]:overflow-visible max-lg:[&>[data-study-grid]]:flex-none"}`}>
      <LessonHeader
        locale={locale}
        courseSlug={loaded.course.slug}
        courseHref={courseHref}
        filter={filter}
        courseTitle={loaded.course.title}
        chapterTitle={loaded.chapter.title}
        lineTitle={loaded.variation.title}
        mode={session.mode}
        // SIG-1757: `newSteps` is the snapshot of new moves at open and stays
        // Train's question set after Learn completes, when those moves are no
        // longer new — the count belongs to Aprender only.
        newMoveCount={session.mode === "learn" ? session.newSteps?.size : undefined}
        onPlayWholeLine={canPlayWholeLine ? () => startMode(session.mode, true) : undefined}
        quiz={quiz && quiz.total > 0 ? { ...quiz, color: studentColor } : undefined}
        deferQuizHref={quiz ? backHref : undefined}
        segments={segments}
        progress={effectiveProgress}
        onShortcuts={() => setShowShortcuts(true)}
        fixed={fixedHeader}
        sidebarButton={sidebarButton}
        displayControls={(
          <>
            <LessonSettingsTrigger locale={locale} onOpen={() => setSettingsOpen(true)} open={settingsOpen} />
            {displayControls}
          </>
        )}
        actions={[
          ...(hasCustomStart(frames[0]?.fen ?? START_FEN) ? [] : [{
            id: "add-to-repertoire",
            label: tCourse(locale, "course.studio.addLineToRepertoire"),
            icon: <GitBranch size={14} aria-hidden="true" />,
            onSelect: () => setAddToRepertoire(true),
          }]),
          {
            id: "play-from-here",
            label: tCourse(locale, "course.studio.playFromHere"),
            icon: <Swords size={14} aria-hidden="true" />,
            onSelect: () => playFromHere(
              `${loaded.course.title} — ${loaded.variation.title}`,
              displayedPosition.fen,
              studentColor,
              (href) => router.push(href),
            ),
          },
          {
            id: "open-in-studio",
            label: tCourse(locale, "course.lesson.openInStudio"),
            icon: <ExternalLink size={14} aria-hidden="true" />,
            onSelect: () => {
              const title = `${loaded.course.title} — ${loaded.variation.title}`;
              const written = writeCourseStudyImport({
                title,
                pgn: loaded.variation.pgn,
                atFen: displayedPosition.fen,
              });
              if (written) {
                router.push("/studio");
              } else {
                router.push(shareBoardUrl(window.location.origin, displayedPosition.fen));
              }
            },
          },
        ]}
      />
      {addToRepertoire ? (
        <AddToRepertoireDialog
          locale={locale}
          scope={loaded.variation.title}
          lineCount={1}
          color={loaded.course.color}
          onClose={() => setAddToRepertoire(false)}
          onConfirm={() => {
            setAddToRepertoire(false);
            const payload = repertoireImport(
              `${loaded.course.title} — ${loaded.variation.title}`, loaded.course.color, [loaded.variation],
            );
            if (payload && writeCourseStudyImport(payload)) router.push("/studio");
          }}
        />
      ) : null}
      <StudyLayout
        locale={locale}
        sidebar={sidebarContent}
        sidebarCollapsed={sidebarCollapsed}
        videoUrl={loaded.chapter.videoUrl}
        videoTitle={loaded.chapter.title}
        videos={lessonVideos.videos}
        watched={lessonVideos.watched}
        onWatched={lessonVideos.onWatched}
        board={
          <div ref={boardContainerRef} tabIndex={-1} className="size-full outline-none">
            <StudyBoard
              id={`lesson-${variationId}`}
              fen={displayedPosition.fen}
              orientation={orientation}
              arrows={browsedSideline ? [] : arrows}
              marks={showMarks ? displayedPosition.marks : undefined}
              squareStyles={browsedSideline ? undefined : squareStyles}
              interactive={waiting && !browsedSideline}
              canDragPiece={({ piece }) =>
                (piece.pieceType.startsWith("w") ? "w" : "b") === studentSide
              }
              onMove={tryStudentMove}
              onSquareClick={({ square, piece }) => {
                if (selected && dests.includes(square)) {
                  tryStudentMove(selected, square);
                  return;
                }
                if (piece) {
                  const color = piece.pieceType.startsWith("w") ? "w" : "b";
                  if (color === studentSide) {
                    setSelected(square);
                    return;
                  }
                }
                setSelected(null);
              }}
            />
          </div>
        }
        boardControls={
          <>
            <MoveNavBar
              atStart={session.viewStep === 0}
              canForward={!browsedSideline && !waiting && !finished}
              canEnd={endStep > session.viewStep}
              labels={courseMoveNavLabels(locale)}
              onStart={() => go(0)}
              onBack={() => go(session.viewStep - 1)}
              onForward={playExpected}
              onEnd={() => go(endStep)}
            />
            <StudyTransport
              locale={locale}
              onFlip={() => setFlipped((value) => !value)}
              onHelp={() => setShowShortcuts(true)}
              onRepeat={session.revealing ? undefined : () => startMode(session.mode)}
              repeatDisabled={session.viewStep === 0 && session.reachedStep === 0 && !finished}
              nextHref={browsedSideline || atCourseEnd ? undefined : nextHref}
              exitHref={backHref}
            />
          </>
        }
        controls={
          <>
            {showCommunityTabs ? (
              <Segmented
                compact
                ariaLabel={tCourse(locale, "course.lesson.panelTabs")}
                value={panelTab}
                options={[
                  {
                    value: "lesson",
                    label: tCourse(locale, "course.lesson.tab.lesson"),
                  },
                  { value: "discussion", label: discussionLabel },
                ]}
                onChange={setPanelTab}
              />
            ) : null}
            <span className="ml-auto px-2 text-caption tabular-nums text-studio-muted">
              {tCourse(locale, "course.lesson.stepCounter", {
                current: formatInteger(locale, session.viewStep + 1),
                total: formatInteger(locale, frames.length),
              })}
            </span>
          </>
        }
        pinned={
          activePanelTab === "lesson" ? (
            <LessonPinnedComment
              locale={locale}
              frames={frames}
              reachedStep={session.reachedStep}
              viewStep={session.viewStep}
              showComments={session.mode === "learn" || isTest}
              showOpening={session.mode === "learn" || (isTest && finished)}
              showSidelines={showSidelines}
              finished={finished}
              guide={lessonGuide}
              guidance={guidance}
              sidelineTrail={sidelineTrail}
              onSidelineTrailChange={handleSidelineTrailChange}
              onSelectStep={go}
            />
          ) : undefined
        }
        footer={
          browsedSideline ? undefined : summary ? (
            <div className="flex flex-wrap gap-2">
              {session.mode === "train" ? (
                <>
                  {!atCourseEnd ? (
                    <Link
                      href={nextHref}
                      data-lesson-next
                      className={buttonClasses({ variant: "primary", className: "max-sm:h-11" })}
                    >
                      <GraduationCap size={14} aria-hidden="true" />
                      {tCourse(locale, "course.lesson.summary.next")}
                    </Link>
                  ) : null}
                  <Link
                    href={backHref}
                    data-lesson-next={atCourseEnd || undefined}
                    data-course-end={atCourseEnd && filter === "all" ? "true" : undefined}
                    className="inline-flex h-8 items-center px-3.5 text-body font-medium text-studio-accent-text max-sm:h-11"
                  >
                    {tCourse(locale, "course.lesson.backToCourse")}
                  </Link>
                </>
              ) : (
                <>
                  <Button
                    variant="secondary"
                    className="max-sm:h-11"
                    onClick={() => startMode("learn")}
                  >
                    {tCourse(locale, "course.lesson.summary.restart")}
                  </Button>
                  <Button
                    variant="primary"
                    className="max-sm:h-11"
                    onClick={() => startMode("train")}
                  >
                    <Dumbbell size={14} aria-hidden="true" />
                    {tCourse(locale, "course.lesson.summary.review")}
                  </Button>
                </>
              )}
            </div>
          ) : session.revealing ? (
            <Button
              ref={continueButtonRef}
              variant="primary"
              className="max-sm:h-11"
              data-lesson-continue
              onClick={playExpected}
            >
              {tCourse(locale, "course.review.continue")}
            </Button>
          ) : waiting ? (
            // SIG-1700: Learn waiting has no footer control (the guidance
            // line is in the pinned block); Train keeps the Hint button only.
            session.mode === "train" ? (
              <Button
                variant="secondary"
                className="max-sm:h-11"
                data-lesson-hint
                data-hint-level={session.hintLevel}
                disabled={session.hintLevel >= 2}
                onClick={revealHint}
              >
                <Lightbulb size={14} aria-hidden="true" />
                {tCourse(locale, "course.lesson.hint")}
              </Button>
            ) : undefined
          ) : finished ? (
            <Link
              href={backHref}
              className="inline-flex items-center text-body font-medium text-studio-accent-text max-sm:min-h-11"
            >
              {tCourse(locale, "course.lesson.backToCourse")}
            </Link>
          ) : (
            <Button
              variant="primary"
              className="max-sm:h-11"
              onClick={playExpected}
            >
              {tCourse(locale, "course.lesson.next")}
            </Button>
          )
        }
      >
        <div className={activePanelTab === "lesson" ? undefined : "hidden"}>
          <LessonMoveList
            locale={locale}
            frames={frames}
            reachedStep={session.reachedStep}
            viewStep={session.viewStep}
            onSelect={go}
            showComments={session.mode === "learn" || isTest}
            showOpening={session.mode === "learn" || (isTest && finished)}
            showSidelines={showSidelines}
            finished={finished}
            guide={lessonGuide}
            sidelineTrail={sidelineTrail}
            onSidelineTrailChange={handleSidelineTrailChange}
          />
          <LessonMoveStrip
            locale={locale}
            frames={frames}
            reachedStep={session.reachedStep}
            viewStep={session.viewStep}
            onSelect={go}
          />
          <div className="space-y-3 p-4 text-body leading-relaxed text-studio-fg">
            {frame.alternatives?.length ? (
              <p className="text-caption text-studio-muted">
                {tCourse(locale, "course.lesson.alsoAccepted", {
                  moves: frame.alternatives
                    .map(({ san }) => formatSanForLocale(san, locale))
                    .join(", "),
                })}
              </p>
            ) : null}
            {notice ? (
              <p
                role="alert"
                className="rounded-lg bg-studio-warning-bg px-3 py-2 text-studio-warning-fg"
              >
                {notice}
              </p>
            ) : null}
            {revealComment ? (
              <p data-lesson-reveal-comment className="text-studio-comment">
                {revealComment}
              </p>
            ) : null}
            {playedMove?.sidelineComment ? (
              <p data-lesson-wrong-sideline-comment className="text-studio-comment">
                {tCourse(locale, "course.lesson.quiz.wrongSideline", {
                  move: formatSanForLocale(playedMove.san, locale),
                  comment: playedMove.sidelineComment,
                })}
              </p>
            ) : null}
            {summary ? (
              <LessonSummaryPanel
                locale={locale}
                moves={summary.moves}
                mistakes={summary.mistakes}
                hints={summary.hints}
                chapterCompleted={chapterCompleted}
                quiz={session.mode === "train" ? quizResults(session, frames) : undefined}
                comment={summary.comment}
                guestSignupHref={!signedIn && !isPreview ? loginHref(backHref, "signup") : undefined}
              />
            ) : null}
            {finished && !summary ? (
              <p className="rounded-lg bg-studio-hover px-3 py-2 text-studio-success">
                {tCourse(locale, "course.lesson.complete")}
              </p>
            ) : null}
          </div>
        </div>
        {showCommunityTabs ? (
          <div className={activePanelTab === "discussion" ? undefined : "hidden"}>
            <LineCommunity course={loaded.course} chapter={loaded.chapter} variation={loaded.variation} locale={locale} userId={communityUserId} isAdmin={isAdmin} moveData={moveProgress?.[loaded.course.id]} onCommentsCount={setDiscussionCount} />
          </div>
        ) : null}
      </StudyLayout>
      {sidebarDrawer}
      </main>
      {/* SIG-1743 review: h-dvh shell — footer from lg up only. */}
      <SiteFooter hideBelowLg />
      {showShortcuts ? (
        <ShortcutsDialog
          locale={locale}
          onClose={() => setShowShortcuts(false)}
        />
      ) : null}
      {settingsOpen ? (
        <LessonSettingsDialog
          locale={locale}
          settings={lessonSettings}
          onChange={updateLessonSettings}
          onReset={resetLessonSettings}
          onClose={() => setSettingsOpen(false)}
        />
      ) : null}
    </div>
  );
}

/** SIG-1373: `?modo=treinar` resumes the test pass after a reload. */
function lessonModeFromUrl(): LessonMode {
  if (typeof window === "undefined") {
    return "learn";
  }
  const modo = new URLSearchParams(window.location.search).get("modo");
  return modo === "treinar" ? "train" : "learn";
}

/** Keep the mode in the address without a navigation or a server round trip. */
function syncModeUrl(mode: LessonMode) {
  if (typeof window === "undefined") {
    return;
  }
  const url = new URL(window.location.href);
  if (mode === "train") {
    url.searchParams.set("modo", "treinar");
  } else {
    url.searchParams.delete("modo");
  }
  window.history.replaceState(
    null,
    "",
    `${url.pathname}${url.search}${url.hash}`,
  );
}

function LessonSkeleton({ label }: { label: string }) {
  // SIG-1699/1704: mirrors StudyLayout (board track `1fr`, default 420px panel capped at 45vw).
  return (
    <main
      id={MAIN_CONTENT_ID}
      tabIndex={-1}
      role="status"
      aria-label={label}
      className="mx-auto grid w-full max-w-[1480px] gap-3 px-3 pb-3 pt-4 outline-none lg:grid-cols-[minmax(0,1fr)_min(420px,45vw)] lg:gap-6 lg:px-6"
    >
      <Skeleton className="aspect-square w-full max-w-[min(calc(100vw-24px),46dvh)] justify-self-center lg:max-w-[780px] lg:justify-self-end" />
      <div className="space-y-3">
        <Skeleton className="w-2/3" />
        <Skeleton lines={4} />
      </div>
    </main>
  );
}
