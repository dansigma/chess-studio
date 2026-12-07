import assert from "node:assert/strict";
import test from "node:test";
import { lineStatus } from "./line-status.ts";
import { hasStartedLine } from "./progress.ts";
import { studyWorkload } from "./progress-summary.ts";
import { projectMoveProgress, type CourseMoveData, type CourseMoveProgress } from "./move-progress.ts";
import type { VariationProgress } from "./types.ts";

const now = new Date("2026-12-01T10:00:00Z");
function move(key: string, reviewLevel: number, mistakeCount = 0, lastReviewedAt = now.toISOString()) {
  const progress: CourseMoveProgress = { reviewLevel, mistakeCount, lastReviewedAt, reviewDueAt: null };
  return { key, progress };
}

test("line status distinguishes unstarted, started, and mature lines", () => {
  assert.equal(lineStatus(undefined, now), "notLearned");
  assert.equal(lineStatus({ step: 1, learned: false }, now), "learning");
  const line = { learned: true, step: 1, studentMoves: [move("a", 5), move("b", 7)] };
  assert.equal(lineStatus(line, now), "mature");
  assert.equal(lineStatus({ ...line, studentMoves: [move("a", 5), move("b", 4)] }, now), "learning");
  assert.equal(lineStatus({ ...line, studentMoves: [move("a", 5), { key: "b", progress: undefined }] }, now), "learning");
  assert.equal(lineStatus({ step: 3, learned: true, reviewLevel: 5 }, now), "mature");
  assert.equal(lineStatus({ ...line, paused: true }, now), "paused");
});

test("difficult needs three mistakes on bottom-rung moves reviewed in the last seven days", () => {
  const boundary = "2026-11-24T10:00:00Z";
  const line = { learned: false, step: 0, studentMoves: [move("a", 0, 1), move("b", 1, 2, boundary)] };
  assert.equal(lineStatus(line, now), "difficult");
  assert.equal(lineStatus({ ...line, paused: true }, now), "paused");
  assert.equal(lineStatus({ ...line, studentMoves: [move("a", 1, 2), move("b", 2, 5)] }, now), "learning");
  assert.equal(lineStatus({ ...line, studentMoves: [move("a", 1, 3, "2026-11-24T09:59:59Z")] }, now), "learning");
});

test("SIG-1683: progress on shared trunk moves alone never starts a line", () => {
  const sharedMove = (key: string, progress: CourseMoveProgress) => ({ key, progress, shared: true });
  const sharedOnly: VariationProgress = { step: 0, learned: false, studentMoves: [sharedMove("t1", move("t1", 1).progress!)] };
  assert.equal(hasStartedLine(sharedOnly), false);
  assert.equal(lineStatus(sharedOnly, now), "notLearned");
  // ...but step and learned still start a strict-prefix line with no exclusive moves.
  assert.equal(lineStatus({ ...sharedOnly, step: 1 }, now), "learning");
  assert.equal(lineStatus({ ...sharedOnly, learned: true }, now), "learning");
  const started: VariationProgress = {
    step: 0,
    learned: false,
    studentMoves: [sharedMove("t1", move("t1", 1).progress!), move("b1", 1)],
  };
  assert.equal(hasStartedLine(started), true);
  assert.equal(lineStatus(started, now), "learning");
});

test("SIG-1683: difficult and mature keep using ALL moves, shared included", () => {
  // Started through its exclusive move, but the recent mistakes are on a shared move.
  const difficult: VariationProgress = {
    step: 0,
    learned: false,
    studentMoves: [
      { ...move("t1", 0, 3), shared: true },
      move("b1", 1),
    ],
  };
  assert.equal(lineStatus(difficult, now), "difficult");
  // A shared move below rung 5 keeps a learned line out of mature.
  const almostMature: VariationProgress = {
    step: 1,
    learned: true,
    studentMoves: [
      { ...move("t1", 4), shared: true },
      move("b1", 7),
    ],
  };
  assert.equal(lineStatus(almostMature, now), "learning");
  assert.equal(
    lineStatus({ ...almostMature, studentMoves: [{ ...move("t1", 5), shared: true }, move("b1", 7)] }, now),
    "mature",
  );
});

// SIG-1683 fixture: three lines sharing a two-move trunk, each with two own moves.
const record = (reviewLevel = 1): CourseMoveProgress => ({
  reviewLevel,
  reviewDueAt: null,
  lastReviewedAt: now.toISOString(),
  mistakeCount: 0,
});
function projectThreeLines(moves: Record<string, CourseMoveProgress>): Record<string, VariationProgress> {
  const data: CourseMoveData = {
    lines: {
      a: ["t1", "t2", "a1", "a2"],
      b: ["t1", "t2", "b1", "b2"],
      c: ["t1", "t2", "c1", "c2"],
    },
    moves,
  };
  const projected: Record<string, VariationProgress> = projectMoveProgress({}, data);
  return projected;
}

test("SIG-1683: learning one line leaves its trunk-sharing siblings not learned", () => {
  const projected = projectThreeLines({ t1: record(), t2: record(), a1: record(), a2: record() });
  assert.deepEqual(
    projected.b.studentMoves?.map((m) => [m.key, m.shared ?? false]),
    [
      ["t1", true],
      ["t2", true],
      ["b1", false],
      ["b2", false],
    ],
  );
  const statuses = ["a", "b", "c"].map((id) => lineStatus(projected[id], now));
  assert.deepEqual(statuses, ["learning", "notLearned", "notLearned"]);
  assert.equal(statuses.filter((s) => s === "learning").length, 1);
  assert.equal(statuses.filter((s) => s === "notLearned").length, 2);

  // Trunk progress with no line's own move studied starts nothing.
  const trunkOnly = projectThreeLines({ t1: record(), t2: record() });
  assert.deepEqual(
    ["a", "b", "c"].map((id) => lineStatus(trunkOnly[id], now)),
    ["notLearned", "notLearned", "notLearned"],
  );
});

test("SIG-1683: progress on a line's own exclusive move makes it learning", () => {
  const projected = projectThreeLines({
    t1: record(),
    t2: record(),
    a1: record(),
    a2: record(),
    b1: record(),
  });
  assert.equal(projected.b.learned, false);
  assert.deepEqual(
    ["a", "b", "c"].map((id) => lineStatus(projected[id], now)),
    ["learning", "learning", "notLearned"],
  );
});

test("weekly workload changes at 10 and 30 moves", () => {
  assert.deepEqual([0, 9, 10, 29, 30].map(studyWorkload), ["low", "low", "medium", "medium", "high"]);
});
