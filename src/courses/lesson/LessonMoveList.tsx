"use client";

import { useEffect, useRef } from "react";
import { tCourse } from "@/src/i18n/course-strings";
import type { SiteLocale } from "@/src/i18n/locale";
import type { LessonFrame } from "../lesson.ts";
import { LessonSidelines } from "./LessonSidelines.tsx";
import { moveListModel } from "./move-list.ts";

// SIG-1700: 13px semibold tokens, like the Studio's NotationMoves.
const MOVE_BUTTON =
  "rounded-[5px] px-1.5 py-0.5 text-[13px] font-semibold leading-5";
// SIG-1720: the phone strip only renders below `lg`, so its buttons carry
// a full 44px touch target (`min-h-11`, like the footer's `max-sm:h-11`).
const STRIP_MOVE_BUTTON =
  "inline-flex min-h-11 min-w-11 items-center justify-center rounded-[5px] px-2.5 text-[13px] font-semibold leading-5";

function moveClass(current: boolean, base = MOVE_BUTTON): string {
  return `${base} ${
    current
      ? "bg-studio-accent-move text-studio-accent-fg"
      : "text-studio-fg hover:bg-studio-hover-strong"
  }`;
}

function useKeepInView(step: number) {
  const ref = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    // SIG-1700: keep the current move in view; smooth only without reduced motion.
    const reduced =
      window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;
    ref.current?.scrollIntoView?.({
      block: "nearest",
      inline: "nearest",
      behavior: reduced ? "auto" : "smooth",
    });
  }, [step]);
  return ref;
}

/**
 * Frames-based move list: the moves reached so far with each author comment
 * beneath it. Moves not yet reached are never rendered. Selecting a move only
 * changes the viewed step; it never touches saved progress.
 *
 * SIG-1700: past comments are muted; the viewed move's comment (and the
 * opening at the start) lives in the pinned block above, so it is not
 * repeated here. While Learn is waiting, the pinned block shows the guide
 * explanation of the move to play instead, so the viewed entry keeps its
 * (muted) comment in the list.
 */
export function LessonMoveList({
  locale,
  frames,
  reachedStep,
  viewStep,
  onSelect,
  showComments = true,
  showOpening = showComments,
  showSidelines = showComments,
  guide,
}: {
  locale: SiteLocale;
  frames: LessonFrame[];
  reachedStep: number;
  viewStep: number;
  onSelect: (step: number) => void;
  /** Treinar hides every author comment; only the moves remain. */
  showComments?: boolean;
  /** SIG-1647: the author's intro; a Test chapter keeps it back until the end. */
  showOpening?: boolean;
  /** SIG-1718: sideline reading; follows `showComments` unless overridden. */
  showSidelines?: boolean;
  /** Learn waiting only: pinned block shows the guide, not the viewed entry. */
  guide?: string;
}) {
  const model = moveListModel(frames, reachedStep, viewStep, { locale });
  const currentRef = useKeepInView(viewStep);
  // SIG-1718: the pinned block already shows the viewed position's sidelines
  // (except while Learn waits on the guide), so the list skips that one set
  // instead of repeating it.
  const pinnedSidelineStep =
    showSidelines && guide === undefined ? Math.max(viewStep, 1) : null;
  return (
    <div data-lesson-move-list="" className="hidden px-4 py-3 lg:block">
      {showOpening && model.opening && viewStep !== 0 ? (
        <p className="mb-2 text-body leading-relaxed text-studio-muted">
          {model.opening}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-x-0.5 gap-y-1">
        {model.entries.map((entry) => {
          // The viewed comment is in the pinned block, except while Learn
          // waits: then the pinned block explains the move to play instead.
          const commentPinned = entry.current && guide === undefined;
          return (
            <span key={entry.step} className="contents">
              {entry.showNumber ? (
                <span className="pl-1 text-sm tabular-nums text-studio-muted">
                  {entry.label}
                </span>
              ) : null}
              <button
                type="button"
                ref={entry.current ? currentRef : undefined}
                data-move-step={entry.step}
                aria-current={entry.current ? "step" : undefined}
                onClick={() => onSelect(entry.step)}
                className={moveClass(entry.current)}
              >
                {entry.san}
              </button>
              {showComments && entry.comment && !commentPinned ? (
                <p className="my-1 basis-full text-body leading-relaxed text-studio-muted">
                  {entry.comment}
                </p>
              ) : null}
              {showSidelines && entry.sidelines.length && entry.step !== pinnedSidelineStep ? (
                <LessonSidelines
                  sidelines={entry.sidelines}
                  locale={locale}
                  heading={tCourse(locale, "course.lesson.sidelines")}
                  className="my-1 basis-full pl-2 text-body leading-relaxed text-studio-muted"
                />
              ) : null}
            </span>
          );
        })}
        {model.pending ? (
          <span data-your-turn="" className="contents">
            <span className="pl-1 text-sm tabular-nums text-studio-muted">
              {model.pending.label}
            </span>
            <span className="rounded-[5px] bg-studio-hover px-1.5 py-0.5 text-[13px] font-semibold text-studio-accent-text">
              {tCourse(locale, "course.lesson.yourTurn")}
            </span>
          </span>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Phone: horizontal strip of reached moves. SIG-1700: the viewed comment is
 * not repeated below the strip — the pinned block above the scroll carries
 * it (and the guidance line) on every screen size. SIG-1720: buttons are
 * 44px touch targets, and while Learn waits the pinned block also carries
 * the last played move's comment here (the list below `lg` is hidden).
 */
export function LessonMoveStrip({
  locale,
  frames,
  reachedStep,
  viewStep,
  onSelect,
}: {
  locale: SiteLocale;
  frames: LessonFrame[];
  reachedStep: number;
  viewStep: number;
  onSelect: (step: number) => void;
}) {
  const model = moveListModel(frames, reachedStep, viewStep, { locale });
  const currentRef = useKeepInView(viewStep);
  return (
    <div data-lesson-move-strip="" className="lg:hidden">
      <div className="flex min-w-0 items-center gap-1 overflow-x-auto border-b border-studio-border-subtle bg-studio-panel px-2 py-1.5">
        {model.entries.map((entry) => (
          <button
            key={entry.step}
            type="button"
            ref={entry.current ? currentRef : undefined}
            data-move-step={entry.step}
            aria-current={entry.current ? "step" : undefined}
            onClick={() => onSelect(entry.step)}
            className={`shrink-0 ${moveClass(entry.current, STRIP_MOVE_BUTTON)}`}
          >
            {entry.showNumber ? `${entry.label} ` : ""}
            {entry.san}
          </button>
        ))}
        {model.pending ? (
          <span className="inline-flex min-h-11 shrink-0 items-center rounded-[5px] bg-studio-hover px-2.5 text-[13px] font-semibold text-studio-accent-text">
            {model.pending.label} {tCourse(locale, "course.lesson.yourTurn")}
          </span>
        ) : null}
      </div>
    </div>
  );
}
