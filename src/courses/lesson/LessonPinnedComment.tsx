"use client";

// SIG-1700: the viewed move's comment, pinned above the scrolling move list
// so it never leaves view. Past comments stay quieter in the list below.
import type { LessonFrame } from "../lesson.ts";
import { pinnedCommentModel } from "./move-list.ts";

/**
 * Renders nothing when there is no comment and no guidance (no empty box).
 * `guide` is the Learn-waiting explanation of the move to play; `guidance`
 * is the single "play the indicated move" line shown while the student must
 * play. The `data-lesson-guide` marker stays Learn-only, as before.
 */
export function LessonPinnedComment({
  frames,
  reachedStep,
  viewStep,
  showComments = true,
  showOpening = showComments,
  guide,
  guidance,
}: {
  frames: LessonFrame[];
  reachedStep: number;
  viewStep: number;
  /** Treinar hides every author comment; only the guidance line remains. */
  showComments?: boolean;
  /** SIG-1647: the author's intro; a Test chapter keeps it back until the end. */
  showOpening?: boolean;
  /** Learn waiting only: explanation of the move to play. */
  guide?: string;
  /** The guidance line while the student must play; null otherwise. */
  guidance?: string | null;
}) {
  const model = pinnedCommentModel(frames, reachedStep, viewStep, {
    showComments,
    showOpening,
    guide,
  });
  if (!model.comment && !guidance) {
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
    </div>
  );
}
