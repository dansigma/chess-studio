import assert from "node:assert/strict";
import test from "node:test";
import { Chess } from "chess.js";
import { PUZZLE_CATALOG } from "./catalog.ts";
import {
  applyResult,
  compilePuzzle,
  emptyProgress,
  validateAttemptMoves,
  type CompiledPuzzle,
} from "./engine.ts";
import { applyPuzzleResult } from "./use-puzzle-scoring.ts";
import type { PuzzleMode, PuzzleProgress } from "./types.ts";

const PUZZLES = PUZZLE_CATALOG.map(compilePuzzle);

function solverMoves(puzzle: CompiledPuzzle): string[] {
  return puzzle.uci.filter((_, index) => index % 2 === 0);
}

function wrongFirstMove(puzzle: CompiledPuzzle): string {
  const chess = new Chess(puzzle.fen);
  const move = chess
    .moves({ verbose: true })
    .find((item) => `${item.from}${item.to}${item.promotion ?? ""}` !== puzzle.uci[0]);
  assert.ok(move, `no wrong move candidate for ${puzzle.id}`);
  return `${move.from}${move.to}${move.promotion ?? ""}`;
}

// SIG-1734: the server derives the outcome from the played moves alone.
test("validateAttemptMoves solves the played solution", () => {
  const onePly = PUZZLES.find((puzzle) => puzzle.uci.length === 1);
  const threePly = PUZZLES.find((puzzle) => puzzle.uci.length === 3);
  assert.ok(onePly && threePly);
  assert.deepEqual(validateAttemptMoves(onePly, solverMoves(onePly)), { kind: "solved" });
  assert.deepEqual(validateAttemptMoves(threePly, solverMoves(threePly)), { kind: "solved" });
});

test("validateAttemptMoves fails a wrong move, a give-up prefix and an immediate give-up", () => {
  const threePly = PUZZLES.find((puzzle) => puzzle.uci.length === 3 && !puzzle.themes.includes("mate"));
  assert.ok(threePly);
  assert.deepEqual(validateAttemptMoves(threePly, [wrongFirstMove(threePly)]), { kind: "failed" });
  // Gave up after the first correct move: a correct prefix is still a fail.
  assert.deepEqual(validateAttemptMoves(threePly, [threePly.uci[0]]), { kind: "failed" });
  assert.deepEqual(validateAttemptMoves(threePly, []), { kind: "failed" });
});

test("validateAttemptMoves rejects impossible sequences without scoring them", () => {
  const puzzle = PUZZLES.find((item) => item.uci.length === 1);
  assert.ok(puzzle);
  assert.equal(validateAttemptMoves(puzzle, ["e2e9"]).kind, "invalid");
  assert.equal(validateAttemptMoves(puzzle, ["a1a2"]).kind, "invalid");
  assert.equal(validateAttemptMoves(puzzle, [puzzle.uci[0]!, puzzle.uci[0]!]).kind, "invalid");
});

test("validateAttemptMoves returns invalid instead of throwing on an unplayable solution reply", () => {
  const puzzle = PUZZLES.find((item) => item.uci.length === 3);
  assert.ok(puzzle);
  const broken: CompiledPuzzle = { ...puzzle, uci: [puzzle.uci[0]!, "e2e9", puzzle.uci[2]!] };
  assert.equal(validateAttemptMoves(broken, [puzzle.uci[0]!]).kind, "invalid");
});

// Qf8# is the catalogued solution; Qg7# and Qh7# mate too and the trainer
// accepts any mate for mate-themed puzzles — the server must agree.
test("validateAttemptMoves accepts alternative mates like the trainer", () => {
  const puzzle = compilePuzzle({
    id: "sig1734-mate-alt",
    fen: "7k/5Q2/6K1/8/8/8/8/8 w - - 0 1",
    moves: ["Qf8#"],
    rating: 800,
    themes: ["mate", "mateIn1"],
  });
  assert.deepEqual(validateAttemptMoves(puzzle, ["f7f8"]), { kind: "solved" });
  assert.deepEqual(validateAttemptMoves(puzzle, ["f7g7"]), { kind: "solved" });
  assert.deepEqual(validateAttemptMoves(puzzle, ["f7h7"]), { kind: "solved" });
  assert.deepEqual(validateAttemptMoves(puzzle, ["f7f6"]), { kind: "failed" });
});

test("validateAttemptMoves carries the promotion piece in the UCI", () => {
  const puzzle = compilePuzzle({
    id: "sig1734-promotion",
    fen: "8/P7/8/8/8/8/k6K/8 w - - 0 1",
    moves: ["a8=Q"],
    rating: 900,
    themes: ["promotion"],
  });
  assert.deepEqual(validateAttemptMoves(puzzle, ["a7a8q"]), { kind: "solved" });
  assert.deepEqual(validateAttemptMoves(puzzle, ["a7a8n"]), { kind: "failed" });
});

// SIG-1734 parity: scoring the server-derived outcome with the shared
// applyResult must reproduce the client's local result exactly for the same
// attempt inputs. The route is a thin wrapper around these two steps, so
// this pins route ≡ client by construction.
type AttemptOpts = {
  mode: PuzzleMode;
  ms: number | null;
  hinted: boolean;
  unrated?: boolean;
  sessionScore: number;
  now: number;
  timeZone?: string;
};

function clientAttempt(
  progress: PuzzleProgress,
  puzzle: CompiledPuzzle,
  success: boolean,
  opts: AttemptOpts,
) {
  return applyPuzzleResult(progress, {
    id: puzzle.id,
    mode: opts.mode,
    success,
    puzzleRating: puzzle.rating,
    sessionScore: opts.sessionScore,
    now: opts.now,
    themes: puzzle.themes,
    ms: opts.ms,
    hinted: opts.hinted,
    solverMoves: Math.ceil(puzzle.uci.length / 2),
    unrated: opts.unrated ?? false,
    timeZone: opts.timeZone,
  }).next;
}

function serverAttempt(
  progress: PuzzleProgress,
  puzzle: CompiledPuzzle,
  played: readonly string[],
  opts: AttemptOpts,
): PuzzleProgress {
  const validation = validateAttemptMoves(puzzle, played);
  assert.notEqual(validation.kind, "invalid", validation.kind === "invalid" ? validation.reason : "");
  return applyResult(progress, {
    id: puzzle.id,
    mode: opts.mode,
    success: validation.kind === "solved",
    puzzleRating: puzzle.rating,
    sessionScore: opts.sessionScore,
    now: opts.now,
    themes: puzzle.themes,
    ms: opts.ms,
    hinted: opts.hinted,
    solverMoves: Math.ceil(puzzle.uci.length / 2),
    unrated: opts.unrated ?? false,
    timeZone: opts.timeZone,
  });
}

test("server scoring matches client scoring for honest attempts in every mode", () => {
  const now = 1_700_000_000_000;
  const base = { ...emptyProgress(), rating: 1350, xp: 500, solved: 20, failed: 5, streak: 3 };
  const cases: Array<{ puzzle: CompiledPuzzle; played: string[]; success: boolean; opts: AttemptOpts }> = [];
  const onePly = PUZZLES.find((puzzle) => puzzle.uci.length === 1 && !puzzle.themes.includes("mate"));
  const threePly = PUZZLES.find((puzzle) => puzzle.uci.length === 3 && !puzzle.themes.includes("mate"));
  assert.ok(onePly && threePly);
  cases.push(
    {
      puzzle: onePly,
      played: solverMoves(onePly),
      success: true,
      opts: { mode: "rated", ms: 3000, hinted: false, sessionScore: 1, now, timeZone: "Europe/Berlin" },
    },
    {
      puzzle: onePly,
      played: [wrongFirstMove(onePly)],
      success: false,
      opts: { mode: "rated", ms: 9000, hinted: true, sessionScore: 0, now, timeZone: "Europe/Berlin" },
    },
    {
      puzzle: threePly,
      played: solverMoves(threePly),
      success: true,
      opts: { mode: "streak", ms: null, hinted: false, sessionScore: 2, now, timeZone: "America/New_York" },
    },
    {
      puzzle: threePly,
      played: [threePly.uci[0]!],
      success: false,
      opts: { mode: "rush", ms: 4000, hinted: false, sessionScore: 7, now, timeZone: "Asia/Tokyo" },
    },
    {
      puzzle: onePly,
      played: solverMoves(onePly),
      success: true,
      opts: { mode: "daily", ms: 2000, hinted: false, sessionScore: 1, now, timeZone: "UTC" },
    },
    {
      puzzle: onePly,
      played: solverMoves(onePly),
      success: true,
      opts: { mode: "mistakes", ms: 2000, hinted: true, sessionScore: 3, now, timeZone: "UTC" },
    },
    {
      puzzle: onePly,
      played: solverMoves(onePly),
      success: true,
      opts: { mode: "rated", ms: 1500, hinted: false, unrated: true, sessionScore: 1, now, timeZone: "UTC" },
    },
  );
  for (const { puzzle, played, success, opts } of cases) {
    assert.deepEqual(
      serverAttempt(base, puzzle, played, opts),
      clientAttempt(base, puzzle, success, opts),
      `${opts.mode} ${puzzle.id} success=${success}`,
    );
  }
});

// SIG-1759: the opponent-move intro is display-only. The server replay still
// starts at the solver `fen`: the catalogued solver moves solve, and the
// opponent's intro move submitted as a solver move never scores a solve.
test("validateAttemptMoves is unchanged for puzzles with an opponent intro", () => {
  const puzzle = PUZZLES.find((item) => item.lastMove !== null && item.uci.length === 3);
  assert.ok(puzzle);
  assert.deepEqual(validateAttemptMoves(puzzle, solverMoves(puzzle)), { kind: "solved" });
  assert.notEqual(validateAttemptMoves(puzzle, [puzzle.lastMove?.uci ?? ""]).kind, "solved");
});

// SIG-1759: the Rush/Streak limits stay consistent with server scoring. A
// Rush solution claim can only arrive as an empty move list (a give-up),
// which scores as a failed attempt — never better than a miss. A Streak
// hint claim never helps either: it only lowers the XP factor.
test("a rush give-up scores as a miss server-side, and a streak hint claim only lowers XP", () => {
  const puzzle = PUZZLES.find((item) => item.uci.length === 1 && !item.themes.includes("mate"));
  assert.ok(puzzle);
  const now = 1_700_000_000_000;
  const rushOpts: AttemptOpts = { mode: "rush", ms: 1000, hinted: false, sessionScore: 0, now };
  const gaveUp = serverAttempt(emptyProgress(), puzzle, [], rushOpts);
  assert.equal(gaveUp.solved, 0);
  assert.equal(gaveUp.failed, 1);
  assert.equal(gaveUp.xp, 0);

  const streakBase: AttemptOpts = { mode: "streak", ms: 1000, hinted: false, sessionScore: 1, now };
  const clean = serverAttempt(emptyProgress(), puzzle, solverMoves(puzzle), streakBase);
  const hinted = serverAttempt(emptyProgress(), puzzle, solverMoves(puzzle), { ...streakBase, hinted: true });
  assert.ok(clean.xp > 0);
  assert.ok(hinted.xp < clean.xp, "hinted streak solves earn less XP, never more");
});

test("server scoring ignores a client-claimed success the moves do not support", () => {
  const now = 1_700_000_000_000;
  const puzzle = PUZZLES.find((item) => item.uci.length === 1 && !item.themes.includes("mate"));
  assert.ok(puzzle);
  const opts: AttemptOpts = { mode: "rated", ms: 1000, hinted: false, sessionScore: 1, now };
  const lying = serverAttempt(emptyProgress(), puzzle, [wrongFirstMove(puzzle)], opts);
  assert.equal(lying.solved, 0);
  assert.equal(lying.failed, 1);
  assert.equal(lying.xp, 0);
  assert.ok(lying.rating < 1200, "a wrong move loses rating even if the client claims a solve");
});
