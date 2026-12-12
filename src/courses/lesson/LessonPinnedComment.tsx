"use client";

// SIG-1700: the viewed move's comment, pinned above the scrolling move list
// so it never leaves view. Past comments stay quieter in the list below.
// SIG-1718: the viewed position's sidelines pin here too, so the reading is
// available on phone widths where the move list itself is hidden.
// SIG-1720: while Learn waits, the last played move's comment pins above
// the guide below `lg` (the desktop list already carries it), and the
// guidance line sits outside the scrolling comments so it is always fully
// visible — StudyLayout caps the pinned block, and the root here is a
// `min-h-0` flex column whose comments area scrolls instead.
// SIG-1798: while a sideline position is on the board, a return bar (also
// outside the scrolling comments, like the guidance) names it and offers
// the way back: popping the deepest entry restores its parent sideline or,
// at the trail's base, the main-line branching position.
import { tCourse } from "@/src/i18n/course-strings";
import type { SiteLocale } from "@/src/i18n/locale";
import { Button } from "@/src/studio/ui/Button";
import type { LessonFrame } from "../lesson.ts";
import { LessonSidelines } from "./LessonSidelines.tsx";
import {
  branchPositionLabel,
  popSidelineTrail,
  sidelineTrailTop,
  type SidelineTrail,
} from "./commentary-model.ts";
import { tCommentary } from "./commentary-strings.ts";
import { pinnedCommentModel } from "./move-list.ts";

/** Focus the first rendered match (desktop list or phone strip, whichever shows). */
function focusFirstMatch(selector: string) {
  const nodes = [...document.querySelectorAll<HTMLElement>(selector)];
  const visible = nodes.find((node) => node.offsetParent !== null) ?? nodes[0];
  visible?.focus();
}

/**
 * Renders nothing when there is no comment and no guidance (no empty box).
 * `guide` is the Learn-waiting explanation of the move to play; `guidance`
 * is the single "play the indicated move" line shown while the student must
 * play. The `data-lesson-guide` marker stays Learn-only, as before.
 */
export function LessonPinnedComment({
  locale,
  frames,
  reachedStep,
  viewStep,
  showComments = true,
  showOpening = showComments,
  showSidelines = showComments,
  finished = false,
  guide,
  guidance,
  sidelineTrail,
  onSidelineTrailChange,
  onSelectStep,
}: {
  locale?: SiteLocale;
  frames: LessonFrame[];
  reachedStep: number;
  viewStep: number;
  /** Treinar hides every author comment; only the guidance line remains. */
  showComments?: boolean;
  /** SIG-1647: the author's intro; a Test chapter keeps it back until the end. */
  showOpening?: boolean;
  /** SIG-1718: sideline reading; follows `showComments` unless overridden. */
  showSidelines?: boolean;
  /** SIG-1718: finished sessions may read sidelines ahead of the frontier. */
  finished?: boolean;
  /** Learn waiting only: explanation of the move to play. */
  guide?: string;
  /** The guidance line while the student must play; null otherwise. */
  guidance?: string | null;
  /** SIG-1798: sideline positions currently on the board (deepest last). */
  sidelineTrail?: SidelineTrail;
  /** SIG-1798: report entering/leaving a sideline position; view-only. */
  onSidelineTrailChange?: (next: SidelineTrail) => void;
  /** SIG-1798: main-line navigation used to restore the branching position. */
  onSelectStep?: (step: number) => void;
}) {
  const model = pinnedCommentModel(frames, reachedStep, viewStep, {
    showComments,
    showOpening,
    guide,
    showSidelines,
    finished,
    locale,
  });
  const trail = sidelineTrail ?? [];
  const browsed = sidelineTrailTop(trail);
  const resolvedLocale = locale ?? "en";
  // Same branching frame the pinned model reads sidelines from.
  const sidelineFrame = Math.max(viewStep - 1, 0);

  function handleReturn() {
    if (!browsed || !onSidelineTrailChange) {
      return;
    }
    const popped = browsed;
    const next = popSidelineTrail(trail);
    onSidelineTrailChange(next);
    if (next.length === 0) {
      // Back on the main line at the branching position; focus follows the
      // restore (the branching move's entry, or the origin sideline button
      // when the branch is the start position, which has no entry button).
      onSelectStep?.(popped.branchStep);
      focusFirstMatch(
        popped.branchStep >= 1
          ? `[data-move-step="${popped.branchStep}"]`
          : `[data-sideline-id="${popped.id}"]`,
      );
    } else {
      focusFirstMatch(`[data-sideline-id="${popped.id}"]`);
    }
  }

  if (!model.comment && !guidance && !model.sidelines.length && !model.lastPlayed && !browsed) {
    return null;
  }
  const branchLabel = browsed
    ? branchPositionLabel(frames, browsed.branchStep, resolvedLocale)
    : null;
  return (
    <div
      data-lesson-pinned=""
      data-lesson-guide={guide !== undefined ? "" : undefined}
      className="flex min-h-0 flex-1 flex-col border-b border-studio-border bg-studio-elevated px-4 py-3"
    >
      {browsed ? (
        <div
          data-lesson-sideline-browsing=""
          className="mb-2 flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1"
        >
          <p className="text-body font-semibold text-studio-fg">
            {tCommentary(resolvedLocale, "course.commentary.browsingSideline", {
              move: browsed.label,
            })}
          </p>
          <Button
            variant="secondary"
            size="sm"
            className="max-sm:min-h-11"
            data-lesson-sideline-return=""
            aria-label={
              branchLabel
                ? tCommentary(resolvedLocale, "course.commentary.returnToPosition", {
                    label: branchLabel,
                  })
                : tCommentary(resolvedLocale, "course.commentary.returnToMainLine")
            }
            onClick={handleReturn}
          >
            {tCommentary(resolvedLocale, "course.commentary.returnToMainLine")}
          </Button>
        </div>
      ) : null}
      {/* SIG-1720: only the comments scroll; the guidance below never does. */}
      <div data-lesson-pinned-scroll="" tabIndex={0} className="min-h-0 overflow-y-auto">
        {model.lastPlayed ? (
          <div data-lesson-last-played="" className="mb-3 lg:hidden">
            <p className="text-caption text-studio-muted">{model.lastPlayed.label}</p>
            <p className="mt-1 max-w-[58ch] text-body leading-relaxed text-studio-muted">
              {model.lastPlayed.comment}
            </p>
          </div>
        ) : null}
        {model.label ? (
          <p className="text-caption text-studio-muted">{model.label}</p>
        ) : null}
        {model.comment ? (
          <p className="mt-1 max-w-[58ch] text-[14px] leading-[1.6] text-studio-fg [[data-text-size=large]_&]:text-[15px]">
            {model.comment}
          </p>
        ) : null}
        {model.sidelines.length ? (
          <LessonSidelines
            sidelines={model.sidelines}
            locale={resolvedLocale}
            heading={locale ? tCourse(locale, "course.lesson.sidelines") : undefined}
            branchStep={sidelineFrame}
            sidelineTrail={trail}
            onSidelineTrailChange={onSidelineTrailChange}
            className="mt-3 max-w-[58ch] text-body leading-relaxed text-studio-muted"
          />
        ) : null}
      </div>
      {guidance ? (
        <p className="mt-2 shrink-0 text-body font-semibold text-studio-accent-text">{guidance}</p>
      ) : null}
    </div>
  );
}
