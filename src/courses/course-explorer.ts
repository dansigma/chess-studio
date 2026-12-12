// SIG-1794: the merged "Explore this course" tree. A pure builder over the
// course's accessible trainable lines: every line's mainline moves become
// edges of a position graph keyed by the same normalized position + UCI as
// `move-progress.ts` (`repertoireMoveKey`), so shared trunks and
// transpositions collapse into one node and repetitions become cycles the
// navigation can walk without looping. Test chapters are excluded on
// purpose: their PGNs are the quiz solutions, and browsing them here would
// leak the answers. Informational lines carry no trainable moves and are
// excluded too. Per-move status is derived from the projected progress
// (shared moves included), mirroring `line-status.ts` for lines.
import { importPgn } from "@/src/chess/pgn";
import { createEmptyTree, fenKey, type GameTree, type TreeNode } from "@/src/chess/tree";
import { lessonFrames } from "./lesson.ts";
import { dueMoves } from "./progress";
import type { CourseMoveProgress } from "./move-progress";
import type { Course, CourseColor, VariationProgress } from "./types";
import { isTestChapter } from "./types";
import { isTrainable } from "./variation-types";

export type CourseExplorerMoveStatus =
  | "notLearned"
  | "learning"
  | "mature"
  | "difficult"
  | "paused"
  | "due";

export const COURSE_EXPLORER_STATUSES: readonly CourseExplorerMoveStatus[] = [
  "notLearned",
  "learning",
  "mature",
  "difficult",
  "paused",
  "due",
];

export type CourseExplorerLine = {
  id: string;
  chapterId: string;
  chapterTitle: string;
  title: string;
};

export type CourseExplorerOccurrence = {
  lineId: string;
  /** Lesson frame (step) at which this line plays the move. */
  frame: number;
};

export type CourseExplorerEdge = {
  /** Normalized move key: `fenKey(from):uci`, the `move-progress.ts` key. */
  key: string;
  from: string;
  to: string;
  uci: string;
  san: string;
  /** Full FEN after the move (first occurrence); position keys ignore counters. */
  toFen: string;
  /** True when the move is a student move in at least one source line. */
  student: boolean;
  /** Projected status for student moves; null for opponent moves. */
  status: CourseExplorerMoveStatus | null;
  /** Distinct lines through this move, in course order. */
  lines: CourseExplorerOccurrence[];
};

/** Serializable graph (no Maps/Sets) so it can ride the Studio handoff payload. */
export type CourseExplorerModel = {
  lines: Record<string, CourseExplorerLine>;
  fenByPosition: Record<string, string>;
  /** Position key → edge keys leaving it, in first-appearance order. */
  children: Record<string, string[]>;
  edges: Record<string, CourseExplorerEdge>;
  /** Distinct start-position keys (a course may mix the start position with set-up lines). */
  roots: string[];
  rootLines: Record<string, string[]>;
};

export type CourseExploreRoot = {
  startFen: string;
  fenKey: string;
  tree: GameTree;
};

export type CourseExplorePayload = {
  courseId: string;
  courseSlug: string;
  courseTitle: string;
  color: CourseColor;
  /** One merged board tree (as PGN) per start position, for board sync. */
  roots: { startFen: string; pgn: string }[];
  model: CourseExplorerModel;
};

const RECENT_REVIEW_MS = 7 * 24 * 3_600_000;

/** Insert one mainline into a merged tree by UCI at each level (shared prefixes once). */
function insertMainline(children: TreeNode[], nodes: readonly TreeNode[]): void {
  const [node, ...rest] = nodes;
  if (!node) return;
  let existing = children.find((child) => child.uci === node.uci);
  if (!existing) {
    existing = { ...node, children: [] };
    children.push(existing);
  }
  insertMainline(existing.children, rest);
}

function mainlineNodes(tree: GameTree): TreeNode[] {
  const nodes: TreeNode[] = [];
  let current = tree.children[0];
  while (current) {
    nodes.push(current);
    current = current.children[0];
  }
  return nodes;
}

export function buildCourseExplorer(
  course: Course,
  progress: Readonly<Record<string, VariationProgress | undefined>>,
  now: Date = new Date(),
): { model: CourseExplorerModel; roots: CourseExploreRoot[] } | null {
  // Outline-only courses (contentLoaded: false) expose titles only; building
  // a tree from them would either be empty or, worse, tempt a fallback to
  // protected content. The rail hides the entry point in that state.
  if (course.contentLoaded === false) return null;

  const lines: Record<string, CourseExplorerLine> = {};
  const fenByPosition: Record<string, string> = {};
  const children: Record<string, string[]> = {};
  const edges: Record<string, CourseExplorerEdge> = {};
  const roots: string[] = [];
  const rootLines: Record<string, string[]> = {};
  const trees = new Map<string, GameTree>();
  const lineIds: string[] = [];

  for (const chapter of course.chapters) {
    if (isTestChapter(chapter)) continue;
    for (const variation of chapter.variations) {
      if (!isTrainable(variation) || !variation.pgn.trim()) continue;
      let tree: GameTree;
      let frames: ReturnType<typeof lessonFrames>;
      try {
        tree = importPgn(variation.pgn).tree;
        frames = lessonFrames(tree, course.color);
      } catch {
        continue;
      }
      const nodes = mainlineNodes(tree);
      if (nodes.length === 0 || frames.length < 2) continue;

      const rootKey = fenKey(tree.startFen);
      if (!trees.has(rootKey)) {
        trees.set(rootKey, createEmptyTree(tree.startFen));
        roots.push(rootKey);
      }
      insertMainline(trees.get(rootKey)!.children, nodes);
      (rootLines[rootKey] ??= []).push(variation.id);
      lineIds.push(variation.id);
      lines[variation.id] = {
        id: variation.id,
        chapterId: chapter.id,
        chapterTitle: chapter.title,
        title: variation.title,
      };

      frames.forEach((frame, step) => {
        if (!frame.move) return;
        const next = frames[step + 1];
        if (!next) return;
        const from = fenKey(frame.fen);
        const to = fenKey(next.fen);
        fenByPosition[from] ??= frame.fen;
        fenByPosition[to] ??= next.fen;
        const key = `${from}:${frame.move.uci}`;
        let edge = edges[key];
        if (!edge) {
          edge = {
            key,
            from,
            to,
            uci: frame.move.uci,
            san: frame.move.san,
            toFen: next.fen,
            student: frame.move.student,
            status: null,
            lines: [],
          };
          edges[key] = edge;
          (children[from] ??= []).push(key);
        }
        if (frame.move.student) edge.student = true;
        // Distinct lines per edge; a repetition inside one line keeps its
        // first frame, so the count below is a count of lines, not visits.
        if (!edge.lines.some((occurrence) => occurrence.lineId === variation.id)) {
          edge.lines.push({ lineId: variation.id, frame: step });
        }
      });
    }
  }

  if (lineIds.length === 0 || Object.keys(edges).length === 0) return null;

  // Projected progress by move key (shared moves counted once, from any line
  // whose projection carries the schedule).
  const progressByKey = new Map<string, CourseMoveProgress>();
  for (const line of Object.values(progress)) {
    for (const move of line?.studentMoves ?? []) {
      if (move.progress && !progressByKey.has(move.key)) {
        progressByKey.set(move.key, move.progress);
      }
    }
  }
  const due = dueMoves(lineIds, progress, now);
  const pausedLine = (id: string) => Boolean(progress[id]?.paused);

  for (const edge of Object.values(edges)) {
    if (!edge.student) continue;
    const sourceIds = edge.lines.map((occurrence) => occurrence.lineId);
    const record = progressByKey.get(edge.key);
    let status: CourseExplorerMoveStatus;
    if (sourceIds.length > 0 && sourceIds.every(pausedLine)) {
      status = "paused";
    } else if (due.has(edge.key)) {
      status = "due";
    } else if (!record) {
      status = "notLearned";
    } else if (
      record.reviewLevel <= 1 &&
      record.lastReviewedAt &&
      now.getTime() - Date.parse(record.lastReviewedAt) >= 0 &&
      now.getTime() - Date.parse(record.lastReviewedAt) <= RECENT_REVIEW_MS &&
      record.mistakeCount >= 3
    ) {
      // Same rule as `lineStatus`, applied to the single move.
      status = "difficult";
    } else if (record.reviewLevel >= 5) {
      status = "mature";
    } else {
      status = "learning";
    }
    edge.status = status;
  }

  const model: CourseExplorerModel = { lines, fenByPosition, children, edges, roots, rootLines };
  const builtRoots = roots.map((key) => ({
    startFen: trees.get(key)!.startFen,
    fenKey: key,
    tree: trees.get(key)!,
  }));
  return { model, roots: builtRoots };
}

/** Edges leaving a position in the merged graph, in course order. */
export function courseExplorerEdgesAt(model: CourseExplorerModel, fen: string): CourseExplorerEdge[] {
  return (model.children[fen] ?? []).map((key) => model.edges[key]).filter(Boolean);
}

/** Every position reachable from `from` (inclusive). The visited set makes
 * repetition cycles terminate; navigation itself follows edge sequences. */
export function courseExplorerReachable(model: CourseExplorerModel, from: string): Set<string> {
  const seen = new Set<string>([from]);
  const queue = [from];
  while (queue.length > 0) {
    const current = queue.pop()!;
    for (const edge of courseExplorerEdgesAt(model, current)) {
      if (!seen.has(edge.to)) {
        seen.add(edge.to);
        queue.push(edge.to);
      }
    }
  }
  return seen;
}

export function courseExplorerHasDueAhead(model: CourseExplorerModel, from: string): boolean {
  for (const position of courseExplorerReachable(model, from)) {
    if (courseExplorerEdgesAt(model, position).some((edge) => edge.status === "due")) return true;
  }
  return false;
}

/** Lesson address opening the line at the frame where the move is played. */
export function courseExplorerLineHref(courseSlug: string, lineId: string, frame: number): string {
  return `/courses/${encodeURIComponent(courseSlug)}/${encodeURIComponent(lineId)}?passo=${frame}`;
}
