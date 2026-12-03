// SIG-1646: the course → Studio bridge. Pure builders for the handoff record
// (`CourseStudyImport`) that /studio consumes once in `applyStudioEntryImport`:
// "analyze" (open a line at the current position), "play" (a fresh game from a
// position, the student's side at the bottom) and "repertoire" (merge course
// lines into the student's repertoire).
import { importPgn } from "@/src/chess/pgn";
import { cloneTree, createEmptyTree, START_FEN, type GameTree, type TreeNode } from "@/src/chess/tree";
import type { CourseStudyImport } from "@/src/chess/share-board";
import { hasCustomStart, lineStudentColor } from "./student-side";
import type { CourseColor, CourseVariation } from "./types";

function union(target: TreeNode[], incoming: TreeNode[]): void {
  for (const node of incoming) {
    const existing = target.find((child) => child.uci === node.uci);
    if (existing) {
      union(existing.children, node.children);
    } else {
      target.push(node);
    }
  }
}

/**
 * Union of several course lines into one tree: a move shared by two lines
 * appears once, a different reply becomes a variation. Lines that do not start
 * from the standard position, or that fail to parse, are skipped.
 */
export function bookFromPgns(pgns: readonly string[]): GameTree {
  const book = createEmptyTree(START_FEN);
  for (const pgn of pgns) {
    try {
      const { tree } = importPgn(pgn);
      if (tree.startFen !== START_FEN) continue;
      union(book.children, cloneTree(tree).children);
    } catch {
      // A broken line must not stop the rest of the chapter.
    }
  }
  return book;
}

/** The student's side in a PGN line (side to move for an exercise, else the course color). */
export function pgnStudentColor(course: CourseColor, pgn: string): CourseColor {
  try {
    return lineStudentColor(course, importPgn(pgn).tree);
  } catch {
    return course;
  }
}

/** A line that starts from a set-up position instead of the standard one. */
export function isExercisePgn(pgn: string): boolean {
  try {
    return hasCustomStart(importPgn(pgn).tree.startFen);
  } catch {
    return false;
  }
}

export function lineAnalysisImport(
  courseTitle: string,
  variation: CourseVariation,
  atFen?: string,
): CourseStudyImport {
  return {
    title: `${courseTitle} — ${variation.title}`,
    pgn: variation.pgn,
    ...(atFen ? { atFen } : {}),
  };
}

export function repertoireImport(
  title: string,
  color: CourseColor,
  variations: readonly CourseVariation[],
): CourseStudyImport | null {
  // SIG-1647: exercises start from a set-up position; they never join a repertoire.
  const pgns = variations.map((line) => line.pgn).filter((pgn) => pgn.trim().length > 0 && !isExercisePgn(pgn));
  if (pgns.length === 0) return null;
  return { title, pgn: pgns[0], pgns, orientation: color, intent: "repertoire" };
}

/** A game that starts from `fen`; the student's side sits at the bottom. */
export function playFromHereImport(title: string, fen: string, side: CourseColor): CourseStudyImport {
  return {
    title,
    pgn: `[SetUp "1"]\n[FEN "${fen}"]\n\n*`,
    atFen: fen,
    orientation: side,
    intent: "play",
  };
}
