import assert from "node:assert/strict";
import test from "node:test";
import { lineStatus } from "./line-status.ts";
import { studyWorkload } from "./progress-summary.ts";
import type { CourseMoveProgress } from "./move-progress.ts";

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

test("weekly workload changes at 10 and 30 moves", () => {
  assert.deepEqual([0, 9, 10, 29, 30].map(studyWorkload), ["low", "low", "medium", "medium", "high"]);
});
