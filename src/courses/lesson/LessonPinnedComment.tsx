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
import { tCourse } from "@/src/i18n/course-strings";
import type { SiteLocale } from "@/src/i18n/locale";
import type { LessonFrame } from "../lesson.ts";
import { LessonSidelines } from "./LessonSidelines.tsx";
import { pinnedCommentModel } from "./move-list.ts";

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
}) {
  const model = pinnedCommentModel(frames, reachedStep, viewStep, {
    showComments,
    showOpening,
    guide,
    showSidelines,
    finished,
    locale,
  });
  if (!model.comment && !guidance && !model.sidelines.length && !model.lastPlayed) {
    return null;
  }
  return (
    <div
      data-lesson-pinned=""
      data-lesson-guide={guide !== undefined ? "" : undefined}
      className="flex min-h-0 flex-1 flex-col border-b border-studio-border bg-studio-elevated px-4 py-3"
    >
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
            locale={locale ?? "en"}
            heading={locale ? tCourse(locale, "course.lesson.sidelines") : undefined}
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
