// SIG-1647: the ONE place that decides which side the student plays in a line.
// A line that starts from a custom position (exercise, `[SetUp "1"] [FEN ...]`)
// is played by the side to move; every other line follows the course color.
import { START_FEN } from "@/src/chess/tree";
import type { CourseColor } from "./types";

function placementAndSide(fen: string): string {
  return fen.trim().split(/\s+/).slice(0, 2).join(" ");
}

/** True when the line starts from something other than the standard position. */
export function hasCustomStart(startFen: string): boolean {
  return placementAndSide(startFen) !== placementAndSide(START_FEN);
}

/** The side the student plays in a line, from its start FEN (or a parsed tree). */
export function lineStudentColor(course: CourseColor, line: string | { startFen: string }): CourseColor {
  const startFen = typeof line === "string" ? line : line.startFen;
  if (!hasCustomStart(startFen)) {
    return course;
  }
  return startFen.trim().split(/\s+/)[1] === "b" ? "black" : "white";
}

export function colorToSide(color: CourseColor): "w" | "b" {
  return color === "white" ? "w" : "b";
}
