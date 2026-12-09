import assert from "node:assert/strict";
import test from "node:test";
import { MARK_HEX } from "@/src/chess/marks";
import { PUZZLE_CATALOG } from "./catalog.ts";
import { compilePuzzle, type CompiledPuzzle } from "./engine.ts";
import {
  boardHighlights,
  bubbleCopy,
  continueLabelFor,
  destinationSquares,
  modeLabelFor,
  orientationFor,
  playingPrompt,
  solvedCountLabel,
  solverIndexFor,
  solverMovesFor,
} from "./use-puzzle-feedback";
import type { Miss, Status } from "./use-puzzle-session";

const template = compilePuzzle(PUZZLE_CATALOG[0]);

function puzzleWith(overrides: Partial<CompiledPuzzle>): CompiledPuzzle {
  return { ...template, ...overrides };
}

const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const MISS: Miss = { fen: START_FEN, from: "d1", to: "h5", san: "Qh5" };

test("orientationFor reads the side to move from the puzzle fen", () => {
  assert.equal(orientationFor(puzzleWith({ fen: "k7/8/8/8/8/8/8/K7 w - - 0 1" })), "white");
  assert.equal(orientationFor(puzzleWith({ fen: "k7/8/8/8/8/8/8/K7 b - - 0 1" })), "black");
  assert.equal(orientationFor(null), "white");
});

test("solverMovesFor counts the solver's moves in the line", () => {
  assert.equal(solverMovesFor(puzzleWith({ uci: ["e2e4"] })), 1);
  assert.equal(solverMovesFor(puzzleWith({ uci: ["e2e4", "e7e5", "g1f3"] })), 2);
  assert.equal(solverMovesFor(null), 1);
});

test("solverIndexFor tracks the solver's move number", () => {
  assert.equal(solverIndexFor(0), 1);
  assert.equal(solverIndexFor(2), 2);
  assert.equal(solverIndexFor(3), 2);
});

test("modeLabelFor names each mode", () => {
  assert.equal(modeLabelFor("daily", "en"), "Daily puzzle");
  assert.equal(modeLabelFor("streak", "en"), "Streak");
  assert.equal(modeLabelFor("rush", "en"), "Rush");
  assert.equal(modeLabelFor("rated", "en"), "Rated");
  assert.equal(modeLabelFor("mistakes", "en"), "My mistakes");
});

test("modeLabelFor renders Portuguese labels", () => {
  assert.equal(modeLabelFor("daily", "pt-br"), "Exercício do dia");
  assert.equal(modeLabelFor("streak", "pt-br"), "Sequência");
  assert.equal(modeLabelFor("rush", "pt-br"), "Rush");
  assert.equal(modeLabelFor("rated", "pt-br"), "Com rating");
  assert.equal(modeLabelFor("mistakes", "pt-br"), "Meus erros");
});

test("continueLabelFor only offers a next puzzle when the session keeps going", () => {
  assert.equal(continueLabelFor("rated", false, "en"), "Next puzzle");
  assert.equal(continueLabelFor("mistakes", false, "en"), "Next puzzle");
  assert.equal(continueLabelFor("streak", false, "en"), "Next puzzle");
  assert.equal(continueLabelFor("rated", true, "en"), null);
  assert.equal(continueLabelFor("mistakes", true, "en"), null);
  assert.equal(continueLabelFor("daily", false, "en"), null);
  assert.equal(continueLabelFor("rush", false, "en"), null);
  assert.equal(continueLabelFor("rated", false, "pt-br"), "Próximo exercício");
});

test("solvedCountLabel pluralises the rush tally", () => {
  assert.equal(solvedCountLabel(0, "en"), "0 puzzles solved");
  assert.equal(solvedCountLabel(1, "en"), "1 puzzle solved");
  assert.equal(solvedCountLabel(7, "en"), "7 puzzles solved");
  assert.equal(solvedCountLabel(1, "pt-br"), "1 exercício resolvido");
  assert.equal(solvedCountLabel(5, "pt-br"), "5 exercícios resolvidos");
});

test("bubbleCopy titles the rush session states", () => {
  const base = {
    mode: "rush" as const,
    reveal: false,
    miss: null,
    hintLevel: 0,
    userTurn: false,
    themes: [],
    runStreak: 0,
    sessionSolved: 4,
    sideToMove: "White",
    locale: "en" as const,
  };
  assert.equal(
    bubbleCopy({ ...base, sessionOver: true, secondsLeft: 0, status: "playing" }).title,
    "Time is up",
  );
  assert.equal(
    bubbleCopy({ ...base, sessionOver: true, secondsLeft: 12, status: "playing" }).title,
    "Three misses",
  );
});

test("bubbleCopy titles the remaining statuses", () => {
  const base = {
    mode: "rated" as const,
    secondsLeft: 0,
    reveal: false,
    miss: null,
    hintLevel: 0,
    userTurn: true,
    themes: [],
    runStreak: 0,
    sessionSolved: 0,
    sideToMove: "Black",
    locale: "en" as const,
  };
  assert.equal(bubbleCopy({ ...base, sessionOver: true, status: "failed" }).title, "Streak over");
  assert.equal(bubbleCopy({ ...base, sessionOver: false, status: "solved" }).title, "Solved");
  assert.equal(bubbleCopy({ ...base, sessionOver: false, status: "failed" }).title, "Incorrect");
  assert.equal(bubbleCopy({ ...base, sessionOver: false, status: "playing" }).title, "Black to move");
});

test("bubbleCopy body follows the session state", () => {
  const base = {
    mode: "rated" as const,
    secondsLeft: 0,
    sessionOver: false,
    reveal: false,
    miss: null,
    hintLevel: 0,
    userTurn: true,
    themes: [] as const,
    runStreak: 1,
    sessionSolved: 0,
    sideToMove: "White",
    locale: "en" as const,
  };
  assert.equal(bubbleCopy({ ...base, status: "solved" }).body, "Great stuff!");
  assert.equal(bubbleCopy({ ...base, status: "solved", runStreak: 3 }).body, "1-2-3 in a row. Great work!");
  assert.equal(bubbleCopy({ ...base, status: "failed", reveal: true, miss: MISS }).body, "Best move: Qh5");
  assert.equal(bubbleCopy({ ...base, status: "failed" }).body, "Look at the marked move.");
  assert.equal(bubbleCopy({ ...base, status: "playing", hintLevel: 2 }).body, "The move is marked.");
  assert.equal(bubbleCopy({ ...base, status: "playing", hintLevel: 1 }).body, "The piece to move is highlighted.");
  // SIG-1722: without a chosen Themes theme the prompt gives no theme away.
  assert.equal(bubbleCopy({ ...base, status: "playing", themes: ["fork"] }).body, "");
  assert.equal(bubbleCopy({ ...base, status: "playing" }).body, "");
  assert.equal(bubbleCopy({ ...base, status: "playing", userTurn: false }).body, "Best move. Keep going.");
});

test("bubbleCopy prompt hides the theme outside Themes mode and reveals it after the attempt (SIG-1722)", () => {
  const base = {
    secondsLeft: 0,
    sessionOver: false,
    reveal: false,
    miss: null,
    hintLevel: 0,
    userTurn: true,
    runStreak: 1,
    sessionSolved: 0,
    sideToMove: "White",
    locale: "en" as const,
  };
  // Rated/streak/rush: only the side to move (title), at most a mate-in-N goal.
  for (const mode of ["rated", "streak", "rush"] as const) {
    const playing = bubbleCopy({ ...base, mode, status: "playing", themes: ["fork"] });
    assert.equal(playing.title, "White to move");
    assert.equal(playing.body, "");
    assert.equal(playing.themeReveal, null);
  }
  assert.equal(
    bubbleCopy({ ...base, mode: "rated", status: "playing", themes: ["mateIn2", "mate"] }).body,
    "Mate in two moves.",
  );
  // A chosen theme does not unlock the prompt outside rated Themes sessions.
  assert.equal(
    bubbleCopy({ ...base, mode: "streak", status: "playing", themes: ["fork"], chosenTheme: "fork" }).body,
    "",
  );
  // Themes mode: the chosen theme is the prompt while playing.
  const themed = bubbleCopy({
    ...base,
    mode: "rated",
    status: "playing",
    themes: ["fork", "middlegame"],
    chosenTheme: "fork",
  });
  assert.equal(themed.body, "One move attacks two pieces. Find the fork.");
  assert.equal(themed.themeReveal, null);
  // After the attempt the theme goal is revealed; praise/best-move bodies stay.
  const solved = bubbleCopy({ ...base, mode: "rated", status: "solved", themes: ["fork"] });
  assert.equal(solved.body, "Great stuff!");
  assert.equal(solved.themeReveal, "One move attacks two pieces. Find the fork.");
  const failed = bubbleCopy({ ...base, mode: "rush", status: "failed", themes: ["promotion"] });
  assert.equal(failed.themeReveal, "Promote the pawn.");
  // Themes without a goal reveal nothing.
  assert.equal(bubbleCopy({ ...base, mode: "rated", status: "solved", themes: ["middlegame"] }).themeReveal, null);
});

test("bubbleCopy corrected theme goals render in Themes mode (SIG-1722)", () => {
  const base = {
    mode: "rated" as const,
    secondsLeft: 0,
    sessionOver: false,
    reveal: false,
    miss: null,
    hintLevel: 0,
    userTurn: true,
    runStreak: 1,
    sessionSolved: 0,
    sideToMove: "White",
    locale: "en" as const,
  };
  assert.equal(
    bubbleCopy({ ...base, status: "playing", themes: ["pin"], chosenTheme: "pin" }).body,
    "A piece is pinned. Exploit the pin.",
  );
  assert.equal(
    bubbleCopy({ ...base, status: "playing", themes: ["skewer"], chosenTheme: "skewer" }).body,
    "One piece is skewered. Win the piece behind it.",
  );
  assert.equal(
    bubbleCopy({ ...base, status: "playing", themes: ["discoveredAttack"], chosenTheme: "discoveredAttack" }).body,
    "Step aside and uncover an attack.",
  );
});

test("bubbleCopy renders Portuguese prompts and reveals without the corrected-away claims (SIG-1722)", () => {
  const base = {
    mode: "rated" as const,
    secondsLeft: 0,
    sessionOver: false,
    reveal: false,
    miss: null,
    hintLevel: 0,
    userTurn: true,
    runStreak: 1,
    sessionSolved: 0,
    sideToMove: "Pretas",
    locale: "pt-br" as const,
  };
  const playing = bubbleCopy({ ...base, status: "playing", themes: ["fork"] });
  assert.equal(playing.title, "Pretas a jogar");
  assert.equal(playing.body, "");
  assert.equal(playing.themeReveal, null);
  assert.equal(
    bubbleCopy({ ...base, status: "solved", themes: ["fork"] }).themeReveal,
    "Um lance ataca duas peças. Ache o garfo.",
  );
  assert.equal(
    bubbleCopy({ ...base, status: "playing", themes: ["pin"], chosenTheme: "pin" }).body,
    "Uma peça está cravada. Aproveite a cravada.",
  );
  assert.equal(
    bubbleCopy({ ...base, status: "playing", themes: ["skewer"], chosenTheme: "skewer" }).body,
    "Espeto: ataque a peça da frente e ganhe a de trás.",
  );
  assert.equal(
    bubbleCopy({ ...base, status: "playing", themes: ["discoveredAttack"], chosenTheme: "discoveredAttack" }).body,
    "Saia do caminho e revele um ataque.",
  );
  assert.equal(
    bubbleCopy({ ...base, status: "playing", themes: ["mateIn1"] }).body,
    "Mate em um lance.",
  );
});

test("playingPrompt shows the theme goal only in Themes mode, else mate-in-N or nothing (SIG-1722)", () => {
  assert.equal(
    playingPrompt({ mode: "rated", chosenTheme: "fork", themes: ["fork"], locale: "en" }),
    "One move attacks two pieces. Find the fork.",
  );
  assert.equal(playingPrompt({ mode: "rated", chosenTheme: null, themes: ["fork"], locale: "en" }), "");
  assert.equal(playingPrompt({ mode: "streak", chosenTheme: "fork", themes: ["fork"], locale: "en" }), "");
  assert.equal(playingPrompt({ mode: "rush", chosenTheme: null, themes: ["pin"], locale: "en" }), "");
  assert.equal(
    playingPrompt({ mode: "rush", chosenTheme: null, themes: ["mateIn1"], locale: "en" }),
    "Mate in one move.",
  );
  assert.equal(playingPrompt({ mode: "rated", chosenTheme: null, themes: null, locale: "pt-br" }), "");
});

test("bubbleCopy announces the rush tally when the run is over", () => {
  const { body } = bubbleCopy({
    mode: "rush",
    secondsLeft: 0,
    sessionOver: true,
    status: "failed",
    reveal: false,
    miss: null,
    hintLevel: 0,
    userTurn: false,
    themes: [],
    runStreak: 0,
    sessionSolved: 5,
    sideToMove: "White",
    locale: "en",
  });
  assert.equal(body, "5 puzzles solved");
});

test("bubbleCopy renders Portuguese titles and bodies", () => {
  const base = {
    mode: "rated" as const,
    secondsLeft: 0,
    sessionOver: false,
    reveal: false,
    miss: null,
    hintLevel: 0,
    userTurn: true,
    themes: [] as const,
    runStreak: 1,
    sessionSolved: 0,
    sideToMove: "Brancas",
    locale: "pt-br" as const,
  };
  assert.equal(bubbleCopy({ ...base, status: "solved", sideToMove: "Brancas" }).body, "Muito bem!");
  assert.equal(
    bubbleCopy({ ...base, status: "failed", reveal: true, miss: MISS }).body,
    "Melhor lance: Dh5",
  );
  assert.equal(
    bubbleCopy({ ...base, status: "playing", sideToMove: "Pretas" }).title,
    "Pretas a jogar",
  );
});

// SIG-1758: puzzle feedback names the best move with Portuguese letters in
// pt-BR (stored miss SAN unchanged) and standard SAN in English.
test("bubbleCopy localizes the best-move SAN by locale (promotion, capture, check, castling)", () => {
  const base = {
    mode: "rated" as const,
    secondsLeft: 0,
    sessionOver: false,
    reveal: true,
    hintLevel: 0,
    userTurn: true,
    themes: [] as const,
    runStreak: 1,
    sessionSolved: 0,
    sideToMove: "White",
  };
  const miss = (san: string): Miss => ({ fen: START_FEN, from: "e2", to: "e4", san });
  assert.equal(bubbleCopy({ ...base, status: "failed", miss: miss("Nf3"), locale: "en" }).body, "Best move: Nf3");
  assert.equal(bubbleCopy({ ...base, status: "failed", miss: miss("Nf3"), locale: "pt-br" }).body, "Melhor lance: Cf3");
  assert.equal(bubbleCopy({ ...base, status: "failed", miss: miss("e8=Q"), locale: "pt-br" }).body, "Melhor lance: e8=D");
  assert.equal(bubbleCopy({ ...base, status: "failed", miss: miss("e8=Q"), locale: "en" }).body, "Best move: e8=Q");
  assert.equal(bubbleCopy({ ...base, status: "failed", miss: miss("Rf8+"), locale: "pt-br" }).body, "Melhor lance: Tf8+");
  assert.equal(bubbleCopy({ ...base, status: "failed", miss: miss("Kxh7"), locale: "pt-br" }).body, "Melhor lance: Rxh7");
  assert.equal(bubbleCopy({ ...base, status: "failed", miss: miss("O-O"), locale: "pt-br" }).body, "Melhor lance: O-O");
  assert.equal(miss("Nf3").san, "Nf3");
});

test("destinationSquares lists legal targets for the selected piece", () => {
  assert.deepEqual(destinationSquares(START_FEN, "e2", true).sort(), ["e3", "e4"]);
  assert.deepEqual(destinationSquares(START_FEN, "e2", false), []);
  assert.deepEqual(destinationSquares(START_FEN, null, true), []);
  assert.deepEqual(destinationSquares(START_FEN, "z9", true), []);
  assert.deepEqual(destinationSquares("", "e2", true), []);
  assert.deepEqual(destinationSquares("not-a-fen", "e2", true), []);
});

test("boardHighlights colours the last move red on a miss and green otherwise", () => {
  const base = {
    hintLevel: 0,
    userTurn: false,
    expected: undefined,
    selected: null,
    miss: null,
    dests: [],
  };
  const failed = boardHighlights({ ...base, last: { from: "e2", to: "e4" }, status: "failed", reveal: false });
  assert.deepEqual(failed.squareStyles.e2, { backgroundColor: "rgba(239, 68, 68, 0.55)" });
  assert.deepEqual(failed.squareStyles.e4, { backgroundColor: "rgba(239, 68, 68, 0.55)" });

  const revealed = boardHighlights({ ...base, last: { from: "e2", to: "e4" }, status: "failed", reveal: true });
  assert.deepEqual(revealed.squareStyles.e4, { backgroundColor: "rgba(186, 202, 68, 0.72)" });

  const solved = boardHighlights({ ...base, last: { from: "e2", to: "e4" }, status: "solved", reveal: false });
  assert.deepEqual(solved.squareStyles.e2, { backgroundColor: "rgba(186, 202, 68, 0.72)" });
});

test("boardHighlights layers hint, selection and destination marks", () => {
  const highlighted = boardHighlights({
    last: { from: "e2", to: "e4" },
    status: "playing",
    reveal: false,
    hintLevel: 1,
    userTurn: true,
    expected: "e2e4",
    selected: "e4",
    miss: null,
    dests: ["e5", "e6"],
  });

  assert.deepEqual(highlighted.squareStyles.e2, { backgroundColor: "rgba(234, 179, 8, 0.7)" });
  assert.deepEqual(highlighted.squareStyles.e4, {
    backgroundColor: "rgba(186, 202, 68, 0.72)",
    boxShadow: "inset 0 0 0 3px rgba(255, 255, 255, 0.55)",
  });
  assert.deepEqual(highlighted.squareStyles.e5, {
    backgroundImage: "radial-gradient(circle, rgba(0,0,0,0.28) 22%, transparent 23%)",
  });
});

test("boardHighlights hides the hint square when it is not the solver's turn", () => {
  const highlighted = boardHighlights({
    last: null,
    status: "playing",
    reveal: false,
    hintLevel: 2,
    userTurn: false,
    expected: "e2e4",
    selected: null,
    miss: null,
    dests: [],
  });
  assert.deepEqual(highlighted.squareStyles, {});
});

test("boardHighlights arrows the revealed move green and the deep hint yellow", () => {
  const base = {
    status: "playing" as const,
    hintLevel: 0,
    userTurn: true,
    expected: "e2e4" as string | undefined,
    selected: null,
    dests: [],
  };

  const revealed = boardHighlights({ ...base, last: null, reveal: true, miss: MISS });
  assert.deepEqual(revealed.arrows, [{ startSquare: "d1", endSquare: "h5", color: MARK_HEX.G }]);

  const hinted = boardHighlights({ ...base, last: null, reveal: false, miss: null, hintLevel: 2 });
  assert.deepEqual(hinted.arrows, [{ startSquare: "e2", endSquare: "e4", color: MARK_HEX.Y }]);

  const none = boardHighlights({ ...base, last: null, reveal: false, miss: null, hintLevel: 1 });
  assert.deepEqual(none.arrows, []);
});

test("boardHighlights arrows nothing while the line has no expected move", () => {
  const highlighted = boardHighlights({
    last: null,
    status: "playing" as Status,
    reveal: false,
    hintLevel: 2,
    userTurn: true,
    expected: undefined,
    selected: null,
    miss: null,
    dests: [],
  });
  assert.deepEqual(highlighted.arrows, []);
});

test("boardHighlights respects viewPly when scrubbing after a failure", () => {
  const base = {
    last: { from: "e2", to: "e4" },
    status: "failed" as Status,
    hintLevel: 0,
    userTurn: false,
    expected: undefined,
    selected: null,
    miss: MISS,
    dests: [],
    ply: 2,
  };

  // Before reveal while scrubbing, last move uses the normal green highlight (not miss red).
  const scrubbedBeforeReveal = boardHighlights({ ...base, reveal: false, viewPly: 1 });
  assert.deepEqual(scrubbedBeforeReveal.squareStyles.e2, { backgroundColor: "rgba(186, 202, 68, 0.72)" });

  // After reveal, miss arrow only displays when viewing the miss ply (or not scrubbing).
  const atMissPly = boardHighlights({ ...base, reveal: true, viewPly: 2 });
  assert.deepEqual(atMissPly.arrows, [{ startSquare: "d1", endSquare: "h5", color: MARK_HEX.G }]);

  const awayFromMissPly = boardHighlights({ ...base, reveal: true, viewPly: 3 });
  assert.deepEqual(awayFromMissPly.arrows, []);
});

test("boardHighlights pulses destination square on player's correct moves only (SIG-1422)", () => {
  const base = {
    last: { from: "e2", to: "e4" },
    reveal: false,
    hintLevel: 0,
    userTurn: false,
    expected: undefined,
    selected: null,
    miss: null,
    dests: [],
    viewPly: null,
  };

  // Player's intermediate correct move (ply 1, playing)
  const playerMove1 = boardHighlights({ ...base, status: "playing", ply: 1, correctTick: 1 });
  assert.match(playerMove1.squareStyles.e4?.animation ?? "", /^puzzle-square-pulse /);
  assert.equal(playerMove1.squareStyles.e2?.animation, undefined);

  // Opponent's reply (ply 2, playing) does not pulse
  const opponentReply = boardHighlights({ ...base, status: "playing", ply: 2, correctTick: 1 });
  assert.equal(opponentReply.squareStyles.e4?.animation, undefined);

  // Player's final solving move (solved) alternates animation name on next correctTick
  const solveMove = boardHighlights({ ...base, status: "solved", ply: 3, correctTick: 2 });
  assert.match(solveMove.squareStyles.e4?.animation ?? "", /^puzzle-square-pulse-alt /);

  // Scrubbing does not pulse
  const scrubbed = boardHighlights({ ...base, status: "solved", ply: 3, correctTick: 2, viewPly: 1 });
  assert.equal(scrubbed.squareStyles.e4?.animation, undefined);
});
