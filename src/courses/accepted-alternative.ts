import { sideFromFen } from "@/src/chess/move-notation";
import type { CourseColor } from "./types";

/** A sibling after the main move is accepted only on the student's turn. */
export function isAcceptedAlternativeAt(fen: string, childIndex: number, color: CourseColor): boolean {
  return childIndex > 0 && sideFromFen(fen) === (color === "white" ? "w" : "b");
}
