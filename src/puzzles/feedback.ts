import type { PuzzleTheme } from "./types";
import type { SiteLocale } from "@/src/i18n/locale";
import { tPuzzle, type PuzzleStringKey } from "@/src/i18n/puzzle-strings";

// SIG-1070: coaching copy resolves through the puzzle string table so the
// trainer panel follows the store locale. Helpers stay pure (locale is an
// explicit parameter) to keep the node unit tests intact.
// SIG-1722: goal priority is unchanged, but a theme goal is only a prompt in
// Themes mode (see bubbleCopy); elsewhere it surfaces as the post-attempt
// reveal, and while playing only a mate-in-N goal may show.
const GOAL_PRIORITY: readonly { theme: PuzzleTheme; key: PuzzleStringKey }[] = [
  { theme: "mateIn1", key: "puzzle.goal.mateIn1" },
  { theme: "mateIn2", key: "puzzle.goal.mateIn2" },
  { theme: "promotion", key: "puzzle.goal.promotion" },
  { theme: "fork", key: "puzzle.goal.fork" },
  { theme: "pin", key: "puzzle.goal.pin" },
  { theme: "skewer", key: "puzzle.goal.skewer" },
  { theme: "discoveredAttack", key: "puzzle.goal.discoveredAttack" },
  { theme: "backRank", key: "puzzle.goal.backRank" },
  { theme: "sacrifice", key: "puzzle.goal.sacrifice" },
  { theme: "mate", key: "puzzle.goal.mate" },
];

/** The primary theme goal for a puzzle, or null when no theme has one. */
export function puzzleThemeGoal(themes: readonly PuzzleTheme[], locale: SiteLocale): string | null {
  for (const { theme, key } of GOAL_PRIORITY) {
    if (themes.includes(theme)) {
      return tPuzzle(locale, key);
    }
  }
  return null;
}

/** The only goal a non-Themes prompt may show: mate in one/two (SIG-1722). */
export function puzzleMateGoal(themes: readonly PuzzleTheme[], locale: SiteLocale): string | null {
  if (themes.includes("mateIn1")) {
    return tPuzzle(locale, "puzzle.goal.mateIn1");
  }
  if (themes.includes("mateIn2")) {
    return tPuzzle(locale, "puzzle.goal.mateIn2");
  }
  return null;
}

export function puzzleGoal(themes: readonly PuzzleTheme[], locale: SiteLocale): string {
  return puzzleThemeGoal(themes, locale) ?? tPuzzle(locale, "puzzle.goal.fallback");
}

export function solvedPraise(streak: number, locale: SiteLocale): string {
  if (streak >= 5) {
    return tPuzzle(locale, "puzzle.praise.streak5");
  }
  if (streak === 4) {
    return tPuzzle(locale, "puzzle.praise.streak4");
  }
  if (streak === 3) {
    return tPuzzle(locale, "puzzle.praise.streak3");
  }
  if (streak === 2) {
    return tPuzzle(locale, "puzzle.praise.streak2");
  }
  return tPuzzle(locale, "puzzle.praise.fallback");
}

export function squareAnchor(square: string, orientation: "white" | "black"): { x: number; y: number } | null {
  if (!/^[a-h][1-8]$/.test(square)) {
    return null;
  }
  const file = square.charCodeAt(0) - 97;
  const rank = Number(square[1]) - 1;
  const x = orientation === "white" ? file : 7 - file;
  const y = orientation === "white" ? 7 - rank : rank;
  return { x: (x + 0.5) / 8, y: (y + 0.08) / 8 };
}
