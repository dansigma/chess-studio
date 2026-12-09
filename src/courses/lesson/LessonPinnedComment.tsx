"use client";

// SIG-1700: the viewed move's comment, pinned above the scrolling move list
// so it never leaves view. Past comments stay quieter in the list below.
// SIG-1718: the viewed position's sidelines pin here too, so the reading is
// available on phone widths where the move list itself is hidden.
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
  });
  if (!model.comment && !guidance && !model.sidelines.length) {
    return null;
  }
  return (
    <div
      data-lesson-pinned=""
      data-lesson-guide={guide !== undefined ? "" : undefined}
      className="shrink-0 border-b border-studio-border bg-studio-elevated px-4 py-3"
    >
      {model.label ? (
        <p className="text-caption text-studio-muted">{model.label}</p>
      ) : null}
      {model.comment ? (
        <p className="mt-1 max-w-[58ch] text-[14px] leading-[1.6] text-studio-fg [[data-text-size=large]_&]:text-[15px]">
          {model.comment}
        </p>
      ) : null}
      {guidance ? (
        <p className="mt-2 text-body font-semibold text-studio-accent-text">{guidance}</p>
      ) : null}
      {model.sidelines.length ? (
        <LessonSidelines
          sidelines={model.sidelines}
          heading={locale ? tCourse(locale, "course.lesson.sidelines") : undefined}
          className="mt-3 max-w-[58ch] text-body leading-relaxed text-studio-muted"
        />
      ) : null}
    </div>
  );
}
