// SIG-1648: most-missed moves of a line. The database function
// `course_missed_moves` already aggregates anonymously; this module re-applies
// the same privacy threshold as defence in depth and maps move keys to SAN.
import { importPgn } from "@/src/chess/pgn";
import { lessonFrames } from "../lesson.ts";
import { studentMoveKey } from "../move-progress.ts";
import type { CourseColor } from "../types.ts";

/** A move is reported only when at least this many distinct students missed it
 * (mirrors `having count(*) >= 3` in 20261204270000_course_community.sql). */
export const MISSED_MOVE_MIN_STUDENTS = 3;
export const MISSED_MOVES_SHOWN = 5;

export type MissedMoveRow = { move_key: string; students: number; mistakes: number };
export type MissedMove = { key: string; san: string; mistakes: number };

export function missedMoveLabels(pgn: string, color: CourseColor): Record<string, string> {
  const labels: Record<string, string> = Object.create(null);
  if (!pgn.trim()) return labels;
  for (const frame of lessonFrames(importPgn(pgn).tree, color)) {
    const key = studentMoveKey(frame);
    if (key && frame.move) labels[key] = frame.move.san;
  }
  return labels;
}

/** Rows below the threshold, without a mistake or not part of this line are dropped. */
export function visibleMissedMoves(rows: readonly MissedMoveRow[], labels: Readonly<Record<string, string>>): MissedMove[] {
  return rows
    .filter((row) => row.students >= MISSED_MOVE_MIN_STUDENTS && row.mistakes > 0 && labels[row.move_key])
    .map((row) => ({ key: row.move_key, san: labels[row.move_key], mistakes: Number(row.mistakes) }))
    .sort((a, b) => b.mistakes - a.mistakes || a.san.localeCompare(b.san))
    .slice(0, MISSED_MOVES_SHOWN);
}
