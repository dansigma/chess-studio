import { openablePgn } from "@/src/chess/pgn";
import { sideFromFen } from "@/src/chess/move-notation";
import { findPathForFen, getFenAt, type GameTree, type Path } from "@/src/chess/tree";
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
  return (path.at(-1) ?? 0) > 0 &&
    sideFromFen(getFenAt(tree, path.slice(0, -1))) === (color === "white" ? "w" : "b");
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
