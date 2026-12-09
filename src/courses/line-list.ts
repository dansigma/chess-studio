// SIG-1641: pure helpers behind the chapter line list.
import { formatSanForLocale } from "@/src/chess/move-notation";
import type { SiteLocale } from "@/src/i18n/locale";
import type { LessonFrame } from "./lesson.ts";
import type { LineStatus } from "./line-status";
import type { CourseVariation } from "./types";
import { isTrainable } from "./variation-types";

export type LineAction = "learn" | "review" | "view";

/**
 * The single contextual button of a line row: Learn N while it has new moves,
 * else Review N while moves are due, else View (informational, paused, or
 * learned with nothing due).
 */
export function lineAction(input: {
  trainable: boolean;
  paused?: boolean;
  newMoves: number;
  dueMoves: number;
}): LineAction {
  if (!input.trainable || input.paused) return "view";
  if (input.newMoves > 0) return "learn";
  if (input.dueMoves > 0) return "review";
  return "view";
}

/** The main line as "1. e4 e5 2. Nf3": black gets "1..." only when it opens the line. */
export function lineNotation(frames: readonly LessonFrame[], locale: SiteLocale = "en"): string {
  const parts: string[] = [];
  let first = true;
  for (const frame of frames) {
    const move = frame.move;
    if (!move) continue;
    const [, side = "w", , , , full = "1"] = frame.fen.split(" ");
    const san = formatSanForLocale(move.san, locale);
    if (side === "w") parts.push(`${full}. ${san}`);
    else parts.push(first ? `${full}... ${san}` : san);
    first = false;
  }
  return parts.join(" ");
}

export type LineTag = "priority" | "quickstart" | "informational" | "difficult";

export function lineTags(variation: Pick<CourseVariation, "kind" | "priority" | "quickstart">, status: LineStatus): LineTag[] {
  const tags: LineTag[] = [];
  if (variation.priority) tags.push("priority");
  if (variation.quickstart) tags.push("quickstart");
  if (!isTrainable(variation)) tags.push("informational");
  if (status === "difficult") tags.push("difficult");
  return tags;
}
