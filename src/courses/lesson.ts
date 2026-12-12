import { Chess, type Square } from "chess.js";
import { stripMarkTokens, type BoardMarks } from "@/src/chess/marks";
import { sideFromFen } from "@/src/chess/move-notation";
import type { GameTree, TreeNode } from "@/src/chess/tree";
import type { SiteLocale } from "@/src/i18n/locale";
import { tCourse } from "@/src/i18n/course-strings";
import { isAcceptedAlternativeAt } from "./accepted-alternative";
import { colorToSide, lineStudentColor } from "./student-side";
import type { CourseColor, VariationProgress } from "./types";

export type LessonMove = {
  uci: string;
  san: string;
  from: string;
  to: string;
  student: boolean;
};

export type LessonFrame = {
  fen: string;
  comment: string;
  san: string | null;
  move: LessonMove | null;
  alternatives?: Pick<LessonMove, "uci" | "san">[];
  /**
   * SIG-1718: every sideline branching at this position (siblings after the
   * main move), as read-only sequences with their comments. Unlike
   * `alternatives` (student-turn only, first move only, for move matching),
   * these cover opponent sidelines too and keep each variation's full
   * continuation and nested sub-sidelines, so no author commentary is lost.
   */
  sidelines?: LessonSidelineMove[][];
  /** The author's arrows and highlighted squares for this position. */
  marks?: BoardMarks;
};

/**
 * One move inside a sideline variation (SIG-1718); read-only, never quizzed.
 * SIG-1798: `lessonFrames` also carries the resulting position (and the
 * author's marks on it) so the commentary panel can put that exact position
 * on the board when the sideline move is selected. Hand-built sidelines
 * (tests, static text) may omit them; those stay plain reading text.
 */
export type LessonSidelineMove = {
  san: string;
  /** "4." for White, "4…" for Black. */
  label: string;
  /** Author comment (before-move and after-move text joined), marks stripped. */
  comment: string;
  /** Sub-sidelines branching off this move, each a full sequence. */
  variations: LessonSidelineMove[][];
  /** Position after this sideline move, when known. */
  fen?: string;
  /** The author's arrows/circles on that position, when authored. */
  marks?: BoardMarks;
  uci?: string;
  from?: string;
  to?: string;
};

function sidelineLabel(fenBefore: string): string {
  const fullmove = Number.parseInt(fenBefore.split(/\s+/)[5] ?? "1", 10);
  const moveNumber = Number.isFinite(fullmove) && fullmove > 0 ? fullmove : 1;
  return sideFromFen(fenBefore) === "w" ? `${moveNumber}.` : `${moveNumber}…`;
}

function sidelineComment(node: TreeNode): string {
  const before = stripMarkTokens(node.commentBefore ?? "").trim();
  const after = stripMarkTokens(node.comment ?? "").trim();
  return [before, after]
    .filter((text, index, all) => text !== "" && all.indexOf(text) === index)
    .join(" ");
}

/** Flatten one sideline subtree: its main continuation, then nested branches. */
function sidelineSequence(node: TreeNode, fenBefore: string): LessonSidelineMove[] {
  const sequence: LessonSidelineMove[] = [];
  let current: TreeNode | undefined = node;
  let fen = fenBefore;
  while (current) {
    const node: TreeNode = current;
    sequence.push({
      san: node.san,
      label: sidelineLabel(fen),
      comment: sidelineComment(node),
      variations: node.children.slice(1).map((child) => sidelineSequence(child, node.fen)),
      // SIG-1798: the resulting position + marks, for board sync from the panel.
      fen: node.fen,
      ...(node.marks ? { marks: node.marks } : {}),
      uci: node.uci,
      from: node.from,
      to: node.to,
    });
    fen = node.fen;
    current = node.children[0];
  }
  return sequence;
}

/** `courseColor` is the default; a line with a custom start position is played by the side to move (SIG-1647). */
export function lessonFrames(tree: GameTree, courseColor: CourseColor): LessonFrame[] {
  const student = lineStudentColor(courseColor, tree);
  const studentSide = colorToSide(student);
  const frames: LessonFrame[] = [];
  let children = tree.children;
  let fen = tree.startFen;
  let comment = stripMarkTokens(tree.startComment ?? "");
  let marks: BoardMarks | undefined = tree.startMarks;
  let san: string | null = null;

  while (true) {
    const node = children[0];
    const move: LessonMove | null = node
      ? {
          uci: node.uci,
          san: node.san,
          from: node.from,
          to: node.to,
          student: sideFromFen(fen) === studentSide,
        }
      : null;
    const frame: LessonFrame = marks ? { fen, comment, san, move, marks } : { fen, comment, san, move };
    if (children.length > 1 && isAcceptedAlternativeAt(fen, 1, student)) {
      frame.alternatives = children.slice(1).map(({ uci, san }) => ({ uci, san }));
    }
    // SIG-1718: keep every sideline at this position readable, on either
    // turn — student alternatives and opponent variations alike.
    if (children.length > 1) {
      frame.sidelines = children.slice(1).map((child) => sidelineSequence(child, fen));
    }
    frames.push(frame);
    if (!node) {
      break;
    }
    fen = node.fen;
    // SIG-1756: join the before- and after-move comments like sidelines do;
    // keeping only `comment` dropped a before-move explanation whenever an
    // after-move text was also present, so the Train/Review reveal
    // (`guideComment`) never showed that explanation for the move.
    comment = sidelineComment(node);
    marks = node.marks;
    san = node.san;
    children = node.children;
  }

  return frames;
}

/** The marks of the last move: the line's strategic plan. */
export function planMarks(frames: LessonFrame[]): BoardMarks | undefined {
  return frames[frames.length - 1]?.marks;
}

export function moveMatches(frame: LessonFrame, uci: string): boolean {
  return Boolean(frame.move?.student && frame.move.uci === uci);
}

/** Candidate UCI strings for a student's attempted move — four promotions on the last rank, one otherwise. */
export function studentMoveCandidates(fen: string, from: string, to: string): string[] {
  const chess = new Chess(fen);
  const piece = chess.get(from as Square);
  if (!piece) {
    return [];
  }
  const promotionRank = piece.color === "w" ? "8" : "1";
  const promotions: Array<string | undefined> =
    piece.type === "p" && to[1] === promotionRank ? ["q", "r", "b", "n"] : [undefined];
  const ucis: string[] = [];
  for (const promotion of promotions) {
    const probe = new Chess(fen);
    try {
      const move = probe.move({ from, to, promotion });
      if (move) {
        ucis.push(`${move.from}${move.to}${move.promotion ?? ""}`);
      }
    } catch {
      // illegal candidate — skip
    }
  }
  return ucis;
}

/** Whether the student's attempted move (from → to) resolves to the line's expected move, promotion included. */
export function studentMoveMatches(frame: LessonFrame, from: string, to: string): boolean {
  return classifyStudentMove(frame, from, to) === "expected";
}

/**
 * SIG-1756: SAN of the move the board reports by squares alone (queen
 * promotion on the last rank), so mistake feedback can name the played move.
 * Null when no legal move goes from `from` to `to`.
 */
export function studentMoveSan(fen: string, from: string, to: string): string | null {
  const chess = new Chess(fen);
  const piece = chess.get(from as Square);
  if (!piece) {
    return null;
  }
  const promotionRank = piece.color === "w" ? "8" : "1";
  const promotions: Array<string | undefined> =
    piece.type === "p" && to[1] === promotionRank ? ["q", "r", "b", "n"] : [undefined];
  for (const promotion of promotions) {
    const probe = new Chess(fen);
    try {
      const move = probe.move({ from, to, promotion });
      if (move) {
        return move.san;
      }
    } catch {
      // illegal candidate — skip
    }
  }
  return null;
}

/**
 * SIG-1756: the author's comment on a sideline whose first move is `san`, at
 * the position branching off `frame`. Sideline moves carry SAN only (no UCI),
 * and SAN is unique per legal move at a position, so it identifies the move.
 */
export function sidelineCommentForMove(frame: LessonFrame, san: string): string {
  return frame.sidelines?.find((sequence) => sequence[0]?.san === san)?.[0]?.comment ?? "";
}

export function classifyStudentMove(frame: LessonFrame, from: string, to: string): "expected" | "alternative" | "wrong" {
  if (!frame.move?.student) {
    return "wrong";
  }
  const candidates = studentMoveCandidates(frame.fen, from, to);
  // The board supplies squares only. Prefer the course move if the same
  // squares can produce both the expected promotion and an alternative.
  if (candidates.some((uci) => moveMatches(frame, uci))) {
    return "expected";
  }
  return frame.alternatives?.some(({ uci }) => candidates.includes(uci)) ? "alternative" : "wrong";
}

export function lineProgressLabel(
  progress: VariationProgress | undefined,
  frameCount: number | null,
  locale: SiteLocale,
): string {
  if (progress?.learned) {
    return tCourse(locale, "course.line.learned");
  }
  const step = progress?.step ?? 0;
  if (step <= 0) {
    return tCourse(locale, "course.line.notStarted");
  }
  if (frameCount !== null && frameCount > 0) {
    const place = Math.min(step + 1, frameCount);
    return tCourse(locale, "course.line.continue", { place, total: frameCount });
  }
  return tCourse(locale, "course.line.inProgress");
}

/** Learned sticks once earned, and only a one-step advance onto the last frame earns it. */
export function progressAfterStep(
  current: VariationProgress | undefined,
  step: number,
  nextStep: number,
  frameCount: number,
): VariationProgress {
  const last = Math.max(frameCount - 1, 0);
  const clamped = Math.max(0, Math.min(nextStep, last));
  const already = current?.learned ?? false;
  const learned = already || (clamped === step + 1 && frameCount > 0 && clamped === last);
  // Keep the review schedule (SIG-1351): stepping through a learned line must
  // not drop it.
  return { ...current, step: clamped, learned };
}
