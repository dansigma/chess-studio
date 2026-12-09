import assert from "node:assert/strict";
import { test } from "node:test";
import { importPgn } from "@/src/chess/pgn";
import { lessonFrames } from "./lesson.ts";
import { lineAction, lineNotation, lineTags } from "./line-list.ts";
import { exclusiveMoveKeys, mergeCourseMoves, sharedMoveKeys, type CourseMoveData } from "./move-progress.ts";

test("lineAction picks Learn, Review or View", () => {
  assert.equal(lineAction({ trainable: true, newMoves: 3, dueMoves: 2 }), "learn");
  assert.equal(lineAction({ trainable: true, newMoves: 0, dueMoves: 2 }), "review");
  assert.equal(lineAction({ trainable: true, newMoves: 0, dueMoves: 0 }), "view");
  assert.equal(lineAction({ trainable: false, newMoves: 3, dueMoves: 2 }), "view");
  assert.equal(lineAction({ trainable: true, paused: true, newMoves: 3, dueMoves: 2 }), "view");
});

test("lineNotation numbers moves and marks a black opening", () => {
  const white = lessonFrames(importPgn("1. e4 e5 2. Nf3 Nc6").tree, "white");
  assert.equal(lineNotation(white), "1. e4 e5 2. Nf3 Nc6");
  const black = lessonFrames(importPgn('[FEN "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1"]\n\n1... c5 2. Nf3').tree, "black");
  assert.equal(lineNotation(black), "1... c5 2. Nf3");
  assert.equal(lineNotation([]), "");
});

// SIG-1758: course-page line notation localizes by locale; default is English.
test("lineNotation localizes piece letters in pt-BR", () => {
  const white = lessonFrames(importPgn("1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. O-O").tree, "white");
  assert.equal(lineNotation(white, "pt-br"), "1. e4 e5 2. Cf3 Cc6 3. Bb5 a6 4. O-O");
  assert.equal(lineNotation(white, "en"), "1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. O-O");
  assert.equal(white[2]?.move?.san, "Nf3");
});

test("lineTags lists priority, quickstart, informational and difficult", () => {
  assert.deepEqual(lineTags({ priority: true, quickstart: true }, "difficult"), ["priority", "quickstart", "difficult"]);
  assert.deepEqual(lineTags({ kind: "informational" }, "notLearned"), ["informational"]);
  assert.deepEqual(lineTags({}, "learning"), []);
});

test("exclusiveMoveKeys skips moves shared with lines outside the reset", () => {
  const index = { a: ["k1", "k2"], b: ["k2", "k3"], c: ["k4"] };
  assert.deepEqual(exclusiveMoveKeys(index, ["a"]).sort(), ["k1"]);
  assert.deepEqual(exclusiveMoveKeys(index, ["a", "b"]).sort(), ["k1", "k2", "k3"]);
  assert.deepEqual(exclusiveMoveKeys(index, ["zzz"]), []);
  assert.deepEqual(exclusiveMoveKeys(index, ["a", "a"]).sort(), ["k1"]);
});

test("sharedMoveKeys returns only keys used by more than one line (SIG-1683)", () => {
  const index = { a: ["k1", "k2"], b: ["k2", "k3"], c: ["k4"] };
  assert.deepEqual([...sharedMoveKeys(index)], ["k2"]);
  assert.deepEqual([...sharedMoveKeys({})], []);
  assert.deepEqual([...sharedMoveKeys({ a: ["k1"], b: ["k2"] })], []);
  // A key repeated within one line only is not shared with another line.
  assert.deepEqual([...sharedMoveKeys({ a: ["k1", "k1"], b: ["k2"] })], []);
});

test("a reset mark drops older moves on merge but keeps later reviews", () => {
  const move = (at: string) => ({ reviewLevel: 2, reviewDueAt: null, lastReviewedAt: at, mistakeCount: 1 });
  const remote: CourseMoveData = { lines: {}, moves: { k1: move("2026-01-01T00:00:00Z"), k2: move("2026-01-01T00:00:00Z") } };
  const reset: CourseMoveData = { lines: {}, moves: {}, resets: { k1: "2026-01-05T00:00:00.000Z" } };
  const merged = mergeCourseMoves(remote, reset);
  assert.deepEqual(Object.keys(merged.moves), ["k2"]);
  const later = mergeCourseMoves(merged, { lines: {}, moves: { k1: move("2026-01-06T00:00:00Z") } });
  assert.deepEqual(Object.keys(later.moves).sort(), ["k1", "k2"]);
  // A stale device that still has the old move cannot bring it back.
  assert.deepEqual(Object.keys(mergeCourseMoves(merged, remote).moves), ["k2"]);
});
