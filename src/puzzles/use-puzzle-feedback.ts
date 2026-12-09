"use client";

import { useMemo } from "react";
import { Chess, type Square } from "chess.js";
import { MARK_HEX } from "@/src/chess/marks";
import { formatSanForLocale } from "@/src/chess/move-notation";
import type { SiteLocale } from "@/src/i18n/locale";
import { tPuzzle } from "@/src/i18n/puzzle-strings";
import { levelFromXp, type CompiledPuzzle } from "./engine";
import { puzzleGoal, puzzleMateGoal, puzzleThemeGoal, solvedPraise } from "./feedback";
import type { PuzzleMode, PuzzleTheme } from "./types";
import type { Miss, PuzzleSession, Status } from "./use-puzzle-session";

export type SquareStyle = { backgroundColor?: string; backgroundImage?: string; boxShadow?: string; animation?: string };
export type BoardArrow = { startSquare: string; endSquare: string; color: string };

export function orientationFor(puzzle: CompiledPuzzle | null): "white" | "black" {
  return puzzle && new Chess(puzzle.fen).turn() === "b" ? "black" : "white";
}

export function solverMovesFor(puzzle: CompiledPuzzle | null): number {
  return puzzle ? Math.ceil(puzzle.uci.length / 2) : 1;
}

export function solverIndexFor(ply: number): number {
  return Math.floor(ply / 2) + 1;
}

export function modeLabelFor(mode: PuzzleMode, locale: SiteLocale): string {
  return tPuzzle(
    locale,
    mode === "daily"
      ? "puzzle.mode.daily"
      : mode === "streak"
        ? "puzzle.mode.streak"
        : mode === "rush"
          ? "puzzle.mode.rush"
          : mode === "mistakes"
            ? "puzzle.mode.mistakes"
            : "puzzle.mode.rated",
  );
}

export function continueLabelFor(mode: PuzzleMode, sessionOver: boolean, locale: SiteLocale): string | null {
  return mode === "daily" || mode === "rush" || sessionOver ? null : tPuzzle(locale, "puzzle.panel.continue");
}

export function solvedCountLabel(sessionSolved: number, locale: SiteLocale): string {
  return tPuzzle(
    locale,
    sessionSolved === 1 ? "puzzle.feedback.solvedCount.one" : "puzzle.feedback.solvedCount.other",
    { count: sessionSolved },
  );
}

/** SIG-1722: the prompt on the solver's turn. Themes mode (rated with a
 * chosen theme) shows the theme goal; otherwise only a mate-in-N goal may
 * show, and usually there is no body text at all — the title already says
 * whose move it is. The theme goal otherwise surfaces after the attempt. */
export function playingPrompt({
  mode,
  chosenTheme,
  themes,
  locale,
}: {
  mode: PuzzleMode;
  chosenTheme: PuzzleTheme | null;
  themes: readonly PuzzleTheme[] | null;
  locale: SiteLocale;
}): string {
  if (mode === "rated" && chosenTheme) {
    return puzzleGoal([chosenTheme], locale);
  }
  return puzzleMateGoal(themes ?? [], locale) ?? "";
}

export function bubbleCopy({
  mode,
  sessionOver,
  secondsLeft,
  status,
  reveal,
  miss,
  hintLevel,
  userTurn,
  themes,
  chosenTheme = null,
  runStreak,
  sessionSolved,
  sideToMove,
  locale,
}: {
  mode: PuzzleMode;
  sessionOver: boolean;
  secondsLeft: number;
  status: Status;
  reveal: boolean;
  miss: Miss | null;
  hintLevel: number;
  userTurn: boolean;
  themes: readonly PuzzleTheme[] | null;
  /** SIG-1722: the theme the user picked in Themes mode, if any. Themes
   * sessions are rated sessions with a chosen theme (dashboard cards link
   * `mode=rated&theme=…`); only then may the theme be the prompt. */
  chosenTheme?: PuzzleTheme | null;
  runStreak: number;
  sessionSolved: number;
  sideToMove: string;
  locale: SiteLocale;
}): { title: string; body: string; themeReveal: string | null } {
  const title =
    sessionOver && mode === "rush" && secondsLeft === 0
      ? tPuzzle(locale, "puzzle.feedback.timeUp")
      : sessionOver && mode === "rush"
        ? tPuzzle(locale, "puzzle.feedback.threeMisses")
        : sessionOver && status === "failed"
          ? tPuzzle(locale, "puzzle.feedback.streakOver")
          : status === "solved"
            ? tPuzzle(locale, "puzzle.feedback.solved")
            : status === "failed"
              ? tPuzzle(locale, "puzzle.feedback.incorrect")
              : tPuzzle(locale, "puzzle.feedback.sideToMove", { side: sideToMove });
  const body =
    sessionOver && mode === "rush"
      ? solvedCountLabel(sessionSolved, locale)
      : status === "solved"
        ? solvedPraise(runStreak, locale)
        : reveal && miss
          ? tPuzzle(locale, "puzzle.panel.bestMove", { san: formatSanForLocale(miss.san, locale) })
          : status === "failed"
            ? tPuzzle(locale, "puzzle.feedback.lookAtMarked")
            : hintLevel > 1 && userTurn
              ? tPuzzle(locale, "puzzle.feedback.moveMarked")
              : hintLevel === 1 && userTurn
                ? tPuzzle(locale, "puzzle.feedback.pieceHighlighted")
                : userTurn
                  ? playingPrompt({ mode, chosenTheme, themes, locale })
                  : tPuzzle(locale, "puzzle.feedback.bestMoveKeepGoing");
  const themeReveal =
    status !== "playing" && themes && themes.length > 0 ? puzzleThemeGoal(themes, locale) : null;
  return { title, body, themeReveal };
}

export function destinationSquares(fen: string, selected: string | null, userTurn: boolean): string[] {
  if (!selected || !userTurn || !fen) {
    return [];
  }
  try {
    const chess = new Chess(fen);
    if (!/^[a-h][1-8]$/.test(selected)) {
      return [];
    }
    return chess.moves({ square: selected as Square, verbose: true }).map((move) => move.to);
  } catch {
    return [];
  }
}

export function boardHighlights({
  last,
  status,
  reveal,
  hintLevel,
  userTurn,
  expected,
  selected,
  miss,
  dests,
  viewPly = null,
  ply = 0,
  correctTick = 0,
}: {
  last: { from: string; to: string } | null;
  status: Status;
  reveal: boolean;
  hintLevel: number;
  userTurn: boolean;
  expected: string | undefined;
  selected: string | null;
  miss: Miss | null;
  dests: readonly string[];
  viewPly?: number | null;
  ply?: number;
  correctTick?: number;
}): { squareStyles: Record<string, SquareStyle>; arrows: BoardArrow[] } {
  const squareStyles: Record<string, SquareStyle> = {};
  if (last) {
    const color = status === "failed" && !reveal && viewPly === null ? "rgba(239, 68, 68, 0.55)" : "rgba(186, 202, 68, 0.72)";
    const pulseCorrect =
      correctTick > 0 && viewPly === null && (status === "solved" || (status === "playing" && ply % 2 === 1));
    squareStyles[last.from] = { backgroundColor: color };
    squareStyles[last.to] = {
      backgroundColor: color,
      ...(pulseCorrect
        ? {
            animation: `${correctTick % 2 === 1 ? "puzzle-square-pulse" : "puzzle-square-pulse-alt"} 450ms ease-out`,
          }
        : {}),
    };
  }
  const hintFrom = hintLevel > 0 && userTurn && expected ? expected.slice(0, 2) : "";
  if (hintFrom) {
    squareStyles[hintFrom] = {
      ...(squareStyles[hintFrom] ?? {}),
      backgroundColor: "rgba(234, 179, 8, 0.7)",
    };
  }
  if (selected) {
    squareStyles[selected] = {
      ...(squareStyles[selected] ?? {}),
      boxShadow: "inset 0 0 0 3px rgba(255, 255, 255, 0.55)",
    };
  }
  for (const square of dests) {
    squareStyles[square] = {
      ...(squareStyles[square] ?? {}),
      backgroundImage: "radial-gradient(circle, rgba(0,0,0,0.28) 22%, transparent 23%)",
    };
  }
  const showMissArrow = Boolean(reveal && miss && (viewPly === null || viewPly === ply));
  const arrowFrom = showMissArrow && miss ? miss.from : hintLevel > 1 && expected ? expected.slice(0, 2) : "";
  const arrowTo = showMissArrow && miss ? miss.to : hintLevel > 1 && expected ? expected.slice(2, 4) : "";
  const arrows =
    arrowFrom && arrowTo
      ? [{ startSquare: arrowFrom, endSquare: arrowTo, color: showMissArrow ? MARK_HEX.G : MARK_HEX.Y }]
      : [];

  return { squareStyles, arrows };
}

export function usePuzzleFeedback({
  mode,
  session,
  locale,
  chosenTheme = null,
}: {
  mode: PuzzleMode;
  session: PuzzleSession;
  locale: SiteLocale;
  /** SIG-1722: theme picked in Themes mode; null outside it. */
  chosenTheme?: PuzzleTheme | null;
}) {
  const {
    puzzle,
    fen,
    ply,
    status,
    last,
    viewPly,
    selected,
    hintLevel,
    reveal,
    miss,
    correctTick,
    sessionSolved,
    sessionOver,
    secondsLeft,
    userTurn,
    expected,
    progress,
  } = session;

  const dests = useMemo(() => destinationSquares(fen, selected, userTurn), [fen, selected, userTurn]);
  const orientation = orientationFor(puzzle);
  const solverMoves = solverMovesFor(puzzle);
  const solverIndex = solverIndexFor(ply);
  const modeLabel = modeLabelFor(mode, locale);
  const continueLabel = continueLabelFor(mode, sessionOver, locale);
  const sideToMove = tPuzzle(locale, orientation === "black" ? "puzzle.side.black" : "puzzle.side.white");
  const runStreak = mode === "rush" ? sessionSolved : (progress?.streak ?? 0);
  const level = levelFromXp(progress?.xp ?? 0);
  const { title: bubbleTitle, body: bubbleBody, themeReveal } = bubbleCopy({
    mode,
    sessionOver,
    secondsLeft,
    status,
    reveal,
    miss,
    hintLevel,
    userTurn,
    themes: puzzle ? puzzle.themes : null,
    chosenTheme,
    runStreak,
    sessionSolved,
    sideToMove,
    locale,
  });
  const { squareStyles, arrows } = boardHighlights({
    last,
    status,
    reveal,
    hintLevel,
    userTurn,
    expected,
    selected,
    miss,
    dests,
    viewPly,
    ply,
    correctTick,
  });

  return {
    dests,
    orientation,
    solverMoves,
    solverIndex,
    modeLabel,
    continueLabel,
    sideToMove,
    runStreak,
    level,
    bubbleTitle,
    bubbleBody,
    themeReveal,
    squareStyles,
    arrows,
  };
}

export type PuzzleFeedback = ReturnType<typeof usePuzzleFeedback>;
