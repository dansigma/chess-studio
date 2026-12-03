import assert from "node:assert/strict";
import test from "node:test";
import {
  addActivityDay, allActivityDays, currentStreak, localDay, MAX_ACTIVITY_DAYS, mergeActivityDays,
  normalizeActivityDays, sameActivityDays,
} from "./streak.ts";
import type { CourseMoveData } from "../move-progress.ts";
import { mergeCourseMoves } from "../move-progress.ts";

const at = (iso: string) => new Date(iso);
const noon = (day: string) => new Date(`${day}T12:00:00`);

test("localDay uses the local calendar date with zero padding", () => {
  assert.equal(localDay(new Date(2026, 0, 5, 23, 59)), "2026-01-05");
});

test("a streak counts consecutive days ending today", () => {
  const days = new Set(["2026-12-01", "2026-12-02", "2026-12-03"]);
  assert.equal(currentStreak(days, noon("2026-12-03")), 3);
});

test("a streak that reaches yesterday is still alive; an older gap resets it", () => {
  const days = new Set(["2026-12-01", "2026-12-02"]);
  assert.equal(currentStreak(days, noon("2026-12-03")), 2);
  assert.equal(currentStreak(days, noon("2026-12-04")), 0);
});

test("a hole in the days ends the streak", () => {
  const days = new Set(["2026-11-28", "2026-12-01", "2026-12-02"]);
  assert.equal(currentStreak(days, noon("2026-12-02")), 2);
});

test("streaks cross month and year boundaries", () => {
  const days = new Set(["2026-12-31", "2027-01-01", "2027-01-02"]);
  assert.equal(currentStreak(days, noon("2027-01-02")), 3);
  assert.equal(currentStreak(new Set(), noon("2027-01-02")), 0);
});

test("activity days are validated, sorted, de-duplicated and capped", () => {
  assert.deepEqual(
    normalizeActivityDays(["2026-12-02", "bad", 5, "2026-12-01", "2026-12-02", "2026-13-40"]),
    ["2026-12-01", "2026-12-02"],
  );
  const many = Array.from({ length: MAX_ACTIVITY_DAYS + 10 }, (_, i) => localDay(new Date(2025, 0, 1 + i)));
  const kept = normalizeActivityDays(many);
  assert.equal(kept.length, MAX_ACTIVITY_DAYS);
  assert.equal(kept.at(-1), many.at(-1));
});

test("adding and merging days is idempotent and order independent", () => {
  const first = addActivityDay(["2026-12-01"], noon("2026-12-02"));
  assert.deepEqual(first, ["2026-12-01", "2026-12-02"]);
  assert.deepEqual(addActivityDay(first, noon("2026-12-02")), first);
  assert.deepEqual(mergeActivityDays(["2026-12-03"], first), ["2026-12-01", "2026-12-02", "2026-12-03"]);
  assert.ok(sameActivityDays(undefined, []));
  assert.ok(!sameActivityDays(first, ["2026-12-01"]));
});

test("days come from stored activity, move reviews and legacy line progress", () => {
  const data: CourseMoveData = {
    lines: {},
    moves: {
      a: { reviewLevel: 1, reviewDueAt: null, lastReviewedAt: new Date(2026, 11, 3, 10).toISOString(), mistakeCount: 0 },
      b: { reviewLevel: 1, reviewDueAt: null, lastReviewedAt: null, mistakeCount: 0 },
    },
    activityDays: ["2026-12-01"],
  };
  const days = allActivityDays(
    { c1: data },
    { l1: { step: 0, learned: true, updatedAt: new Date(2026, 11, 2, 9).toISOString() }, l2: undefined },
  );
  assert.deepEqual([...days].sort(), ["2026-12-01", "2026-12-02", "2026-12-03"]);
  assert.equal(currentStreak(days, at(new Date(2026, 11, 3, 18).toISOString())), 3);
});

test("progress merges keep the union of activity days", () => {
  const base: CourseMoveData = { lines: {}, moves: {} };
  const merged = mergeCourseMoves(
    { ...base, activityDays: ["2026-12-01"] },
    { ...base, activityDays: ["2026-12-02"] },
  );
  assert.deepEqual(merged.activityDays, ["2026-12-01", "2026-12-02"]);
  assert.equal("activityDays" in mergeCourseMoves(base, base), false);
});
