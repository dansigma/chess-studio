"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowLeft, BookOpen, Keyboard, Swords } from "lucide-react";
import { START_FEN } from "@/src/chess/tree";
import { tCourse } from "@/src/i18n/course-strings";
import type { SiteLocale } from "@/src/i18n/locale";
import { MoveNavBar } from "@/src/studio/ui/MoveNavBar";
import type { LessonFrame } from "../lesson";
import type { CourseColor } from "../types";
import { playFromHere } from "../ui/PlayFromHereButton";
import { StudyBoard } from "../ui/StudyBoard";
import { LessonMoveList, LessonMoveStrip } from "./LessonMoveList";
import { LessonPinnedComment } from "./LessonPinnedComment";
import { LessonActionsMenu } from "./LessonActionsMenu";
import { LessonDisplayControls } from "./LessonDisplayControls";
import { useFixedHeader } from "./lesson-display";
import { ShortcutsDialog } from "./ShortcutsDialog";
import type { LessonVideo } from "./LessonVideoPanel";
import { StudyLayout } from "./StudyLayout";
import { MAIN_CONTENT_ID } from "@/src/site/SkipLink";
import { courseMoveNavLabels, StudyTransport } from "./StudyTransport";
import { lessonShortcut } from "./model";
import {
  fullReadingVisibility,
  sidelineTrailTop,
  type SidelineTrail,
} from "./commentary-model";

/**
 * SIG-1798: the informational reader is the full-reading pass (every frame,
 * every sideline, marks on the board), so it is also where the reusable
 * commentary behavior is exercised end to end: per-move commentary blocks
 * synchronized with the board, clickable nested sidelines whose positions
 * (with the author's marks) take over the board, and a return that
 * restores the branching main position. Browsing here is view-only — the
 * reader has no progress to write.
 */
export function VariationReader({
  initialStep = 0, navigation, id, title, courseTitle, courseHref, color, frames, locale, videoUrl, videoTitle, videos, watched, onWatched,
}: {
  initialStep?: number;
  navigation?: {
    sidebarContent: ReactNode;
    sidebarButton: ReactNode;
    sidebarCollapsed: boolean;
    sidebarDrawerOpen: boolean;
    sidebarDrawer: ReactNode;
    displayControls: ReactNode;
  };
  id: string;
  title: string;
  courseTitle: string;
  courseHref: string;
  color: CourseColor;
  frames: LessonFrame[];
  locale: SiteLocale;
  videoUrl?: string;
  videoTitle: string;
  videos?: LessonVideo[];
  watched?: Readonly<Record<string, { percent: number } | undefined>>;
  onWatched?: (id: string, percent: number) => void;
}) {
  const [sidelineTrail, setSidelineTrail] = useState<SidelineTrail>([]);
  const [step, setStep] = useState(() => Math.max(0, Math.min(initialStep, frames.length - 1)));
  const [flipped, setFlipped] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  // SIG-1799: same per-device fixed-header preference as the lesson header.
  const [fixedHeader] = useFixedHeader();
  const last = Math.max(frames.length - 1, 0);
  const frame = frames[Math.min(step, last)];
  const browsedSideline = sidelineTrailTop(sidelineTrail);

  /** Main-line navigation always leaves any browsed sideline behind. */
  const selectMainStep = useCallback(
    (next: number | ((current: number) => number)) => {
      setSidelineTrail([]);
      setStep((current) => {
        const target = typeof next === "function" ? next(current) : next;
        return Math.max(0, Math.min(target, last));
      });
    },
    [last],
  );

  const dialogOpen = showShortcuts || (navigation?.sidebarDrawerOpen ?? false);
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const action = lessonShortcut(event, { dialogOpen });
      if (!action || action === "primary") return;
      event.preventDefault();
      switch (action) {
        case "start": selectMainStep(0); break;
        case "end": selectMainStep(last); break;
        case "back": selectMainStep((current) => current - 1); break;
        case "forward": selectMainStep((current) => current + 1); break;
        case "flip": setFlipped((value) => !value); break;
        case "help": setShowShortcuts(true); break;
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [last, dialogOpen, selectMainStep]);

  const moveList = {
    locale,
    frames,
    reachedStep: last,
    viewStep: step,
    onSelect: selectMainStep,
  };
  return (
    <>
      {/* SIG-1745: the reader bar + board/panel are the page's one <main>
          (the bar inside it is not a second banner landmark). */}
      <main id={MAIN_CONTENT_ID} tabIndex={-1} className={`flex min-h-0 flex-1 flex-col outline-none ${fixedHeader ? "" : "overflow-y-auto [&>[data-study-grid]]:min-h-full max-lg:[&>[data-study-grid]]:overflow-visible max-lg:[&>[data-study-grid]]:flex-none"}`}>
      {/* SIG-1699: one line, like the lesson header; secondary actions in "⋯". */}
      <header data-fixed-header={fixedHeader || undefined} className={`${fixedHeader ? "sticky top-0" : "relative"} z-20 flex h-10 shrink-0 items-center gap-2 border-b border-studio-border bg-studio-chrome px-2 sm:h-11 sm:px-3`}>
        <Link
          href={courseHref}
          aria-label={tCourse(locale, "course.lesson.headerBack", { course: courseTitle })}
          title={tCourse(locale, "course.lesson.headerBack", { course: courseTitle })}
          className="flex size-7 shrink-0 items-center justify-center rounded-md text-studio-muted hover:bg-studio-hover-strong hover:text-studio-fg"
        >
          <ArrowLeft size={16} aria-hidden="true" />
        </Link>
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <Link href={courseHref} className="hidden min-h-6 min-w-0 shrink-[3] items-center truncate text-caption text-studio-muted hover:text-studio-fg md:inline-flex">{courseTitle}</Link>
          <span aria-hidden className="hidden shrink-0 text-caption text-studio-faint md:inline">/</span>
          <h1 className="min-w-12 shrink truncate text-body font-semibold text-studio-fg">{title}</h1>
          <span className="inline-flex shrink-0 items-center gap-1 text-caption text-studio-muted"><BookOpen size={14} aria-hidden="true" />{tCourse(locale, "course.variation.reader")}</span>
        </div>
        {navigation?.sidebarButton}
        {navigation?.displayControls ?? <LessonDisplayControls locale={locale} />}
        <LessonActionsMenu
          label={tCourse(locale, "course.lesson.menu")}
          actions={[
            ...(frame ? [{
              id: "play-from-here",
              label: tCourse(locale, "course.studio.playFromHere"),
              icon: <Swords size={14} aria-hidden="true" />,
              onSelect: () => playFromHere(`${courseTitle} — ${title}`, browsedSideline?.fen ?? frame.fen, color),
            }] : []),
            {
              id: "shortcuts",
              label: tCourse(locale, "course.lesson.shortcuts.open"),
              icon: <Keyboard size={14} aria-hidden="true" />,
              onSelect: () => setShowShortcuts(true),
            },
          ]}
        />
      </header>
      <StudyLayout
        sidebar={navigation?.sidebarContent}
        sidebarCollapsed={navigation?.sidebarCollapsed}
        locale={locale}
        videoUrl={videoUrl}
        videoTitle={videoTitle}
        videos={videos}
        watched={watched}
        onWatched={onWatched}
        pinned={
          // SIG-1700: the shared list no longer repeats the viewed comment.
          <LessonPinnedComment
            locale={locale}
            frames={frames}
            reachedStep={last}
            viewStep={step}
            finished
            sidelineTrail={sidelineTrail}
            onSidelineTrailChange={setSidelineTrail}
            onSelectStep={selectMainStep}
          />
        }
        board={
          <StudyBoard
            id={`reader-${id}`}
            fen={browsedSideline?.fen ?? frame?.fen ?? START_FEN}
            orientation={(color === "white") !== flipped ? "white" : "black"}
            marks={browsedSideline ? browsedSideline.marks : frame?.marks}
            interactive={false}
          />
        }
        boardControls={
          <>
            <MoveNavBar
              atStart={step === 0}
              canForward={step < last}
              canEnd={step < last}
              labels={courseMoveNavLabels(locale)}
              onStart={() => selectMainStep(0)}
              onBack={() => selectMainStep((current) => current - 1)}
              onForward={() => selectMainStep((current) => current + 1)}
              onEnd={() => selectMainStep(last)}
            />
            <StudyTransport
              locale={locale}
              onFlip={() => setFlipped(!flipped)}
              onHelp={() => setShowShortcuts(true)}
            />
          </>
        }
      >
        <LessonMoveList
          {...moveList}
          {...fullReadingVisibility()}
          sidelineTrail={sidelineTrail}
          onSidelineTrailChange={setSidelineTrail}
        />
        <LessonMoveStrip {...moveList} />
      </StudyLayout>
      {navigation?.sidebarDrawer}
      </main>
      {showShortcuts ? <ShortcutsDialog locale={locale} onClose={() => setShowShortcuts(false)} /> : null}
    </>
  );
}
