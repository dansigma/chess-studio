// SIG-1371: pure model behind the lesson move list, driven by lesson frames.
import { stripMarkTokens } from "@/src/chess/marks";
import { formatSanForLocale } from "@/src/chess/move-notation";
import type { SiteLocale } from "@/src/i18n/locale";
import type { LessonFrame, LessonSidelineMove } from "../lesson.ts";

export type MoveListEntry = {
  /** Frame index reached by this move (>= 1). */
  step: number;
  san: string;
  /** SIG-1798: the student's own move (the side the course trains). */
  student: boolean;
  color: "w" | "b";
  /** "1." for White, "1…" for Black. */
  label: string;
  /** White always shows its number; Black only first or after a comment. */
  showNumber: boolean;
  /** Author comment with [%cal]/[%csl] tokens stripped. */
  comment: string;
  /** SIG-1718: sidelines branching at the position before this move. */
  sidelines: LessonSidelineMove[][];
  current: boolean;
};

export type MoveListModel = {
  opening: string;
  entries: MoveListEntry[];
  /** The move the student still has to play (never revealing its SAN). */
  pending: { label: string; color: "w" | "b" } | null;
};

/**
 * SIG-1700: what the pinned block explains. `label` is the move the comment
 * belongs to ("4. c3"); at the start there is no move yet, so it is null and
 * the comment is the author's opening text.
 */
export type PinnedCommentModel = {
  label: string | null;
  comment: string;
  /**
   * SIG-1720: while Learn waits on the guide, the comment of the move just
   * played (by either side) that produced the viewed position. Below `lg`
   * the move list is hidden, so the pinned block carries it above the guide;
   * on `lg` the list already shows it muted, so it stays null there in
   * effect (the component renders this only below `lg`). Null whenever
   * there is no guide, no move played yet, or the played move has no
   * comment — and never with sidelines, which stay held back while the
   * guide is open (SIG-1718).
   */
  lastPlayed: { label: string; comment: string } | null;
  /**
   * SIG-1718: sidelines branching at the viewed position (before the viewed
   * move, or before the first move at the start). Empty while a question is
   * open (Learn guide / hidden comments), like the main comment.
   */
  sidelines: LessonSidelineMove[][];
};

function parseFen(fen: string): { color: "w" | "b"; fullmove: number } {
  const parts = fen.split(/\s+/);
  const fullmove = Number.parseInt(parts[5] ?? "1", 10);
  return {
    color: parts[1] === "b" ? "b" : "w",
    fullmove: Number.isFinite(fullmove) && fullmove > 0 ? fullmove : 1,
  };
}

function labelFor(color: "w" | "b", fullmove: number): string {
  return color === "w" ? `${fullmove}.` : `${fullmove}…`;
}

/** Clamp a requested view to the frames the student has reached. */
export function clampViewStep(target: number, reached: number): number {
  return Math.max(0, Math.min(target, Math.max(reached, 0)));
}

export function moveListModel(
  frames: LessonFrame[],
  reached: number,
  view: number,
  opts: { locale?: SiteLocale } = {},
): MoveListModel {
  // SIG-1758: entry SAN is the display form; frames keep the stored English SAN.
  const locale = opts.locale ?? "en";
  const last = Math.max(frames.length - 1, 0);
  const limit = Math.max(0, Math.min(reached, last));
  const entries: MoveListEntry[] = [];
  for (let i = 1; i <= limit; i++) {
    const frame = frames[i];
    const before = parseFen(frames[i - 1].fen);
    const previousComment = i > 1 ? stripMarkTokens(frames[i - 1].comment) : "";
    entries.push({
      step: i,
      san: formatSanForLocale(frame.san ?? "", locale),
      // SIG-1798: the move that produced this frame, played by the student.
      student: Boolean(frames[i - 1].move?.student),
      color: before.color,
      label: labelFor(before.color, before.fullmove),
      showNumber: before.color === "w" || i === 1 || previousComment !== "",
      comment: stripMarkTokens(frame.comment),
      // SIG-1718: i <= limit <= reached, so frames[i - 1] is always before
      // the frontier — the reached rule holds for entries by construction.
      sidelines: frames[i - 1].sidelines ?? [],
      current: i === view,
    });
  }
  const at = frames[limit];
  let pending: MoveListModel["pending"] = null;
  if (at?.move?.student && limit < last) {
    const parsed = parseFen(at.fen);
    pending = { label: labelFor(parsed.color, parsed.fullmove), color: parsed.color };
  }
  return {
    opening: frames[0] ? stripMarkTokens(frames[0].comment) : "",
    entries,
    pending,
  };
}

/** "4. c3" / "4… c6": the move played from `before`, or null when there is none. */
export function moveLabel(
  before: LessonFrame | undefined,
  next: LessonFrame | undefined,
  locale: SiteLocale = "en",
): string | null {
  if (!before || !next?.san) return null;
  const { color, fullmove } = parseFen(before.fen);
  return `${labelFor(color, fullmove)} ${formatSanForLocale(next.san, locale)}`;
}

/**
 * SIG-1700: the comment pinned above the move list for the viewed step.
 * Browsing shows the viewed move's own comment (the move that produced the
 * position). While the student must play in Learn, `guide` carries the
 * explanation of the move to play instead — the same label + comment the
 * pinned block shows once that move is played, so nothing repeats in the
 * list. At the start the opening text wins over the guide.
 *
 * SIG-1720: in the guide case the viewed entry is the move just played, so
 * its label + comment ride along as `lastPlayed` for the pinned block to
 * show above the guide below `lg` (where the list that carries it on
 * desktop is hidden).
 */
export function pinnedCommentModel(
  frames: LessonFrame[],
  reached: number,
  view: number,
  opts: {
    showComments?: boolean;
    /** SIG-1647: the author's intro; a Test chapter keeps it back until the end. */
    showOpening?: boolean;
    /** Learn waiting only: explanation of the move to play (`guideComment`). */
    guide?: string;
    /**
     * SIG-1718: sideline reading follows the comments by default; the quiz
     * summary passes true to read sidelines once no question is open.
     */
    showSidelines?: boolean;
    /** SIG-1718: a finished session may read every sideline, reached or not. */
    finished?: boolean;
    /** SIG-1758: display locale for SAN in labels; stored SAN is untouched. */
    locale?: SiteLocale;
  } = {},
): PinnedCommentModel {
  const showComments = opts.showComments ?? true;
  const showOpening = opts.showOpening ?? showComments;
  const locale = opts.locale ?? "en";
  const model = moveListModel(frames, reached, view, { locale });
  // Treinar hides every author comment, the Learn guide included.
  const guide = showComments ? opts.guide : undefined;
  const showSidelines = (opts.showSidelines ?? showComments) && guide === undefined;
  // SIG-1718: a frame's sidelines branch at the position before its move,
  // so they may only be read once that move has been reached (k < reached)
  // or the session is finished. At view 0 with nothing played yet (Test
  // chapter), frames[0].sidelines would otherwise leak the alternatives
  // for the question that is open.
  const sidelineFrame = Math.max(view - 1, 0);
  const sidelines = showSidelines && (opts.finished || sidelineFrame < reached)
    ? (frames[sidelineFrame]?.sidelines ?? [])
    : [];
  if (view <= 0) {
    // The opening wins at the start; without one, the first move's guide
    // explanation (Learn waiting) is the thing to pin instead.
    if (showOpening && model.opening) {
      return { label: null, comment: model.opening, sidelines, lastPlayed: null };
    }
    if (guide !== undefined) {
      return {
        label: moveLabel(frames[0], frames[1], locale),
        comment: stripMarkTokens(guide),
        sidelines,
        // No move played yet, so there is no last-played comment to pin.
        lastPlayed: null,
      };
    }
    return { label: null, comment: "", sidelines, lastPlayed: null };
  }
  if (guide !== undefined) {
    // SIG-1720: the viewed entry is the last move played; pin its comment
    // above the guide. Only reached entries exist, and the entry comment
    // is already mark-token stripped. Sidelines stay held back above.
    const played = model.entries.find((candidate) => candidate.step === view);
    return {
      label: moveLabel(frames[view], frames[view + 1], locale),
      comment: stripMarkTokens(guide),
      sidelines,
      lastPlayed:
        played?.comment
          ? { label: `${played.label} ${played.san}`, comment: played.comment }
          : null,
    };
  }
  const entry = model.entries.find((candidate) => candidate.step === view);
  return {
    label: entry ? `${entry.label} ${entry.san}` : null,
    comment: showComments ? (entry?.comment ?? "") : "",
    sidelines,
    lastPlayed: null,
  };
}
