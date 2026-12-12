"use client";

import { useEffect, useMemo, useRef, type KeyboardEvent } from "react";
import { tCourse } from "@/src/i18n/course-strings";
import type { SiteLocale } from "@/src/i18n/locale";
import type { LessonFrame } from "../lesson.ts";
import { LessonSidelines } from "./LessonSidelines.tsx";
import { commentaryModel, type SidelineTrail } from "./commentary-model.ts";
import { tCommentary } from "./commentary-strings.ts";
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
    // SIG-1700/SIG-1798: keep the current move in view; smooth only without
    // reduced motion. Scrolling into view only — this never moves keyboard
    // focus (no `.focus()`), and merely scrolling the panel never changes
    // the step: only board/selection actions drive `step` here.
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

/** Arrow keys move focus between move buttons (selection stays Enter/Space/click). */
function moveFocusOnArrow(event: KeyboardEvent<HTMLDivElement>) {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") {
    return;
  }
  const target = event.target as HTMLElement | null;
  const current = target?.closest?.("[data-move-step]") as HTMLButtonElement | null;
  if (!current) {
    return;
  }
  const buttons = [
    ...event.currentTarget.querySelectorAll<HTMLButtonElement>("[data-move-step]"),
  ];
  const index = buttons.indexOf(current);
  if (index < 0) return;
  const next = buttons[index + (event.key === "ArrowDown" ? 1 : -1)];
  if (next) {
    event.preventDefault();
    next.focus();
  }
}

/**
 * SIG-1798: the per-move commentary feed. Each reached move is one block:
 * button heading with its localized notation (the student's moves carry a
 * "Your move" badge), the authored comment beneath it, and the nested
 * sidelines branching at the position before it. Selecting a main move
 * only changes the viewed step (mouse, touch or keyboard — these are real
 * buttons, and the global focus ring applies); selecting a sideline move
 * reports the entered position through the trail instead. Neither path
 * touches saved progress. The viewed move's comment and sidelines live in
 * the pinned block above, so they are not repeated here (SIG-1700).
 *
 * While Learn waits, the pinned block shows the guide explanation instead,
 * so the viewed entry keeps its muted comment and sidelines in the list.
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
  finished = false,
  guide,
  sidelineTrail,
  onSidelineTrailChange,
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
  /** SIG-1798: finished/full reading may also enter sidelines at the last frame. */
  finished?: boolean;
  /** Learn waiting only: pinned block shows the guide, not the viewed entry. */
  guide?: string;
  /** SIG-1798: sideline positions currently on the board (deepest last). */
  sidelineTrail?: SidelineTrail;
  /** SIG-1798: report an entered/left sideline position; view-only, never progress. */
  onSidelineTrailChange?: (next: SidelineTrail) => void;
}) {
  const model = useMemo(() => commentaryModel(frames, reachedStep, viewStep, {
    locale,
    showComments,
    showOpening,
    showSidelines,
    finished,
  }), [frames, reachedStep, viewStep, locale, showComments, showOpening, showSidelines, finished]);
  const currentRef = useKeepInView(viewStep);
  // SIG-1718: the pinned block already shows the viewed position's sidelines
  // (except while Learn waits on the guide), so the list skips that one set
  // instead of repeating it.
  const pinnedSidelineStep =
    showSidelines && guide === undefined ? Math.max(viewStep, 1) : null;
  const lastStep = Math.max(frames.length - 1, 0);
  return (
    <div
      data-lesson-move-list=""
      className="hidden px-4 py-3 lg:block"
      onKeyDown={moveFocusOnArrow}
    >
      {showOpening && model.opening && viewStep !== 0 ? (
        <p className="mb-3 text-body leading-relaxed text-studio-muted">
          {model.opening}
        </p>
      ) : null}
      <ol className="space-y-3">
        {model.entries.map((entry) => {
          // The viewed comment is in the pinned block, except while Learn
          // waits: then the pinned block explains the move to play instead.
          const commentPinned = entry.current && guide === undefined;
          return (
            <li key={entry.step} data-commentary-entry={entry.step}>
              <p className="flex flex-wrap items-center gap-x-1 gap-y-1">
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
                  aria-label={tCommentary(
                    locale,
                    entry.student
                      ? "course.commentary.studentMoveAria"
                      : "course.commentary.moveAria",
                    { label: entry.label, san: entry.san },
                  )}
                  onClick={() => onSelect(entry.step)}
                  className={moveClass(entry.current)}
                >
                  {entry.san}
                </button>
                {entry.student ? (
                  <span
                    data-student-move=""
                    className="rounded-[5px] bg-studio-hover px-1.5 py-0.5 text-[11px] font-semibold leading-4 text-studio-accent-text"
                  >
                    {tCommentary(locale, "course.commentary.yourMove")}
                  </span>
                ) : null}
              </p>
              {showComments && entry.comment && !commentPinned ? (
                <p className="mt-1 text-body leading-relaxed text-studio-muted">
                  {entry.comment}
                </p>
              ) : null}
              {showSidelines && entry.sidelines.length && entry.step !== pinnedSidelineStep ? (
                <LessonSidelines
                  sidelines={entry.sidelines}
                  locale={locale}
                  heading={tCourse(locale, "course.lesson.sidelines")}
                  branchStep={entry.step - 1}
                  sidelineTrail={sidelineTrail}
                  onSidelineTrailChange={onSidelineTrailChange}
                  className="mt-1 pl-2 text-body leading-relaxed text-studio-muted"
                />
              ) : null}
            </li>
          );
        })}
      </ol>
      {showSidelines && model.closingSidelines.length ? (
        <LessonSidelines
          sidelines={model.closingSidelines}
          locale={locale}
          heading={tCourse(locale, "course.lesson.sidelines")}
          branchStep={lastStep}
          sidelineTrail={sidelineTrail}
          onSidelineTrailChange={onSidelineTrailChange}
          className="mt-3 pl-2 text-body leading-relaxed text-studio-muted"
        />
      ) : null}
      {model.pending ? (
        <p data-your-turn="" className="mt-3 flex items-center gap-x-1">
          <span className="pl-1 text-sm tabular-nums text-studio-muted">
            {model.pending.label}
          </span>
          <span className="rounded-[5px] bg-studio-hover px-1.5 py-0.5 text-[13px] font-semibold text-studio-accent-text">
            {tCourse(locale, "course.lesson.yourTurn")}
          </span>
        </p>
      ) : null}
    </div>
  );
}

/**
 * Phone: horizontal strip of reached moves. SIG-1700: the viewed comment is
 * not repeated below the strip — the pinned block above the scroll carries
 * it (and the guidance line) on every screen size. SIG-1720: buttons are
 * 44px touch targets, and while Learn waits the pinned block also carries
 * the last played move's comment here (the list below `lg` is hidden).
 * Sideline entry on phones goes through the pinned block's sidelines for
 * the viewed position.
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
