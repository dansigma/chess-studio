// SIG-1798: pure model behind the interactive per-move commentary panel.
//
// One entry per visible main-line move, grouped with its localized notation
// and authored text. Sidelines join the entry whose move follows the
// branching position, nested sidelines keep their own branching context,
// and a sideline trail records the exact positions the student entered so
// returning restores the branching position (SIG-1798 acceptance).
//
// Reveal guards live here as well as in the components: a sideline may only
// be read when its branching frame is strictly before the reached frontier
// (or the session is finished / the caller is doing a full reading pass).
// That is what keeps a pending Train/Test question's solution — its text,
// notation, marks and sideline links — out of the panel: the frontier
// frame's own sidelines never render until that move has been reached.
//
// Browsing is view-only by construction: everything here is a pure function
// of frames + steps. Callers wire `onSelect` to their view action (the
// lesson's `go`, the reader's step setter); none of these helpers touches
// progress, mistakes or schedules. A future Read Mode (SIG-1788) gets the
// full annotated line by passing `reachedStep = lastStep` with
// `fullReadingVisibility()` — no separate renderer needed.
import { formatSanForLocale } from "@/src/chess/move-notation";
import type { BoardMarks } from "@/src/chess/marks";
import type { SiteLocale } from "@/src/i18n/locale";
import type { LessonFrame, LessonSidelineMove } from "../lesson.ts";
import { moveListModel, type MoveListModel } from "./move-list.ts";

export type CommentaryVisibility = {
  showComments: boolean;
  showOpening: boolean;
  showSidelines: boolean;
  /** A finished session (or a full reading pass) may read every sideline. */
  finished: boolean;
};

/**
 * Visibility for a full reading pass over the whole annotated line: every
 * comment, the opening and every sideline (including ones branching at the
 * final position). Future Read Mode passes this with the last step as the
 * reached frontier; the informational reader already reads this way.
 */
export function fullReadingVisibility(): CommentaryVisibility {
  return { showComments: true, showOpening: true, showSidelines: true, finished: true };
}

/** A sideline at `branchStep` is readable only past the frontier, or finished. */
export function canReadSidelinesAt(
  branchStep: number,
  reachedStep: number,
  finished: boolean,
): boolean {
  return finished || branchStep < reachedStep;
}

export type CommentaryModel = MoveListModel & {
  /**
   * Sidelines branching at the final position. They have no following main
   * move, so no entry carries them; a finished/full reading pass shows them
   * after the last entry instead of dropping them.
   */
  closingSidelines: LessonSidelineMove[][];
};

/**
 * The commentary feed for `frames`: opening (when allowed), one grouped
 * entry per reached move with comment/sidelines stripped unless readable,
 * and the pending "your turn" marker (never revealing its SAN). Unreached
 * frames contribute nothing — no notation, comment, marks or sidelines.
 */
export function commentaryModel(
  frames: LessonFrame[],
  reachedStep: number,
  viewStep: number,
  opts: { locale?: SiteLocale } & Partial<CommentaryVisibility> = {},
): CommentaryModel {
  const locale = opts.locale ?? "en";
  const showComments = opts.showComments ?? true;
  const visibility: CommentaryVisibility = {
    showComments,
    showOpening: opts.showOpening ?? showComments,
    showSidelines: opts.showSidelines ?? showComments,
    finished: opts.finished ?? false,
  };
  const base = moveListModel(frames, reachedStep, viewStep, { locale });
  const last = Math.max(frames.length - 1, 0);
  const entries = base.entries.map((entry) => ({
    ...entry,
    comment: visibility.showComments ? entry.comment : "",
    sidelines:
      visibility.showSidelines &&
      canReadSidelinesAt(entry.step - 1, reachedStep, visibility.finished)
        ? entry.sidelines
        : [],
  }));
  return {
    opening: visibility.showOpening ? base.opening : "",
    entries,
    pending: base.pending,
    closingSidelines:
      visibility.showSidelines &&
      visibility.finished &&
      frames[last]?.sidelines?.length
        ? (frames[last].sidelines ?? [])
        : [],
  };
}

function parseFen(fen: string): { color: "w" | "b"; fullmove: number } {
  const parts = fen.split(/\s+/);
  const fullmove = Number.parseInt(parts[5] ?? "1", 10);
  return {
    color: parts[1] === "b" ? "b" : "w",
    fullmove: Number.isFinite(fullmove) && fullmove > 0 ? fullmove : 1,
  };
}

/**
 * "4. c3" for the move that produced `frames[branchStep]`, or null at the
 * start position (branchStep 0) and past the end of the line.
 */
export function branchPositionLabel(
  frames: LessonFrame[],
  branchStep: number,
  locale: SiteLocale = "en",
): string | null {
  if (branchStep < 1) {
    return null;
  }
  const before = frames[branchStep - 1];
  const move = frames[branchStep];
  if (!before || !move?.san) {
    return null;
  }
  const { color, fullmove } = parseFen(before.fen);
  const number = color === "w" ? `${fullmove}.` : `${fullmove}…`;
  return `${number} ${formatSanForLocale(move.san, locale)}`;
}

/**
 * One entered sideline position on the trail. `id` is stable across the
 * page (`<branchStep>:<path>`) so the clicked button can be found again
 * when focus returns to it; `branchStep` is the main-line step of the
 * position the sideline branched from (kept through nesting, so exiting
 * the whole trail lands back on that main position).
 */
export type SidelineTrailEntry = {
  id: string;
  fen: string;
  marks?: BoardMarks;
  /** Localized "1… c5" heading for the browsed position. */
  label: string;
  branchStep: number;
};

export type SidelineTrail = readonly SidelineTrailEntry[];

/** The trail entry for one sideline move, or null when it has no position. */
export function sidelineTrailEntry(
  move: LessonSidelineMove,
  branchStep: number,
  path: string,
  locale: SiteLocale = "en",
): SidelineTrailEntry | null {
  if (!move.fen) {
    return null;
  }
  return {
    id: `${branchStep}:${path}`,
    fen: move.fen,
    ...(move.marks ? { marks: move.marks } : {}),
    label: `${move.label} ${formatSanForLocale(move.san, locale)}`,
    branchStep,
  };
}

/** Enter a sideline position. Re-entering the current top is a no-op. */
export function pushSidelineTrail(
  trail: SidelineTrail,
  entry: SidelineTrailEntry,
): SidelineTrail {
  return trail[trail.length - 1]?.id === entry.id ? trail : [...trail, entry];
}

/** Leave the deepest sideline position; the new top (if any) takes over. */
export function popSidelineTrail(trail: SidelineTrail): SidelineTrail {
  return trail.slice(0, -1);
}

export function sidelineTrailTop(trail: SidelineTrail): SidelineTrailEntry | null {
  return trail[trail.length - 1] ?? null;
}

/** Main-line step to restore when the trail empties, or null on the main line. */
export function sidelineTrailBranchStep(trail: SidelineTrail): number | null {
  return trail[0]?.branchStep ?? null;
}
