import assert from "node:assert/strict";
import test from "node:test";
import { cleanNickname, coursePoints, MAX_REVIEW_LEVEL_POINTS, movePoints } from "./points.ts";
import type { CourseMoveData } from "../move-progress.ts";

const NOW = new Date("2026-12-03T12:00:00Z");
const move = (reviewLevel: number, lastReviewedAt: string | null) =>
  ({ reviewLevel, reviewDueAt: null, lastReviewedAt, mistakeCount: 0 });

const data: CourseMoveData = {
  lines: { l1: ["a", "b"], l2: ["b", "c"], l3: ["d"] },
  moves: {
    a: move(2, "2026-12-02T08:00:00Z"),
    b: move(0, "2026-11-10T08:00:00Z"),
    c: move(40, null),
    // "d" has a line entry but was never learned: no points.
  },
};

test("all-time points: 1 per learned move plus the review level, capped", () => {
  assert.equal(movePoints(move(2, null), "all", NOW), 3);
  assert.equal(movePoints(move(0, null), "all", NOW), 1);
  assert.equal(movePoints(move(99, null), "all", NOW), 1 + MAX_REVIEW_LEVEL_POINTS);
  assert.equal(movePoints(undefined, "all", NOW), 0);
});

test("week and month points need a review inside the window", () => {
  assert.equal(movePoints(move(3, "2026-12-02T08:00:00Z"), "week", NOW), 1);
  assert.equal(movePoints(move(3, "2026-11-20T08:00:00Z"), "week", NOW), 0);
  assert.equal(movePoints(move(3, "2026-11-20T08:00:00Z"), "month", NOW), 1);
  assert.equal(movePoints(move(3, "2026-10-01T08:00:00Z"), "month", NOW), 0);
  assert.equal(movePoints(move(3, null), "week", NOW), 0);
  assert.equal(movePoints(move(3, "garbage"), "week", NOW), 0);
});

test("course points count a shared move once", () => {
  // a=3, b=1, c=1+10 → 15; the shared key "b" appears in two lines.
  assert.equal(coursePoints(data, "all", NOW), 15);
  assert.equal(coursePoints(data, "week", NOW), 1);
  assert.equal(coursePoints(data, "month", NOW), 2);
});

test("chapter points only use the chapter's lines", () => {
  assert.equal(coursePoints(data, "all", NOW, ["l1"]), 4);
  assert.equal(coursePoints(data, "all", NOW, ["l3", "missing"]), 0);
  assert.equal(coursePoints(undefined, "all", NOW), 0);
});

test("nicknames are trimmed, collapsed and bounded to 2-24 characters", () => {
  assert.equal(cleanNickname("  Rook   Fan "), "Rook Fan");
  assert.equal(cleanNickname("x"), null);
  assert.equal(cleanNickname("a".repeat(25)), null);
  assert.equal(cleanNickname("a".repeat(24)), "a".repeat(24));
});
