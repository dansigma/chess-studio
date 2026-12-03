import { openablePgn } from "@/src/chess/pgn";
import { findPathForFen, getFenAt, type GameTree, type Path } from "@/src/chess/tree";
import { isAcceptedAlternativeAt } from "./accepted-alternative";
import { lineStudentColor } from "./student-side";
import type { CourseChapter, CourseColor } from "./types";

export type CourseLineStudioEdit = {
  lineId: string;
  title: string;
  sourcePgn: string;
  exportedPgn: string;
  fen: string;
};

/** Same rule as chapter import: student-side siblings after the first child. */
export function isAcceptedAlternative(tree: GameTree, path: Path, color: CourseColor): boolean {
  return isAcceptedAlternativeAt(getFenAt(tree, path.slice(0, -1)), path.at(-1) ?? 0, lineStudentColor(color, tree));
}

export function findPositionInCourse(chapters: readonly CourseChapter[], currentId: string, fen: string) {
  return chapters.flatMap((chapter) =>
    chapter.variations.flatMap((line) => {
      if (line.id === currentId || !line.pgn.trim()) return [];
      const game = openablePgn(line.pgn);
      const path = game && findPathForFen(game.tree, fen);
      return path ? [{ chapter, line, path }] : [];
    }),
  );
}
