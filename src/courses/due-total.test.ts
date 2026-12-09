// SIG-1640: the header badge counts due moves across courses from saved progress.
import assert from "node:assert/strict";
import test from "node:test";
import { dueMovesByCourse, totalDueMoves } from "./due-total.ts";
import type { CourseMoveData } from "./move-progress.ts";

const NOW = new Date("2026-12-03T10:00:00Z");
const move = (reviewDueAt: string | null) => ({ reviewLevel: 1, reviewDueAt, lastReviewedAt: null, mistakeCount: 0 });

test("counts each due move once per course and ignores future ones", () => {
  const data: CourseMoveData = {
    lines: { a: ["k1", "k2"], b: ["k1", "k3"] },
    moves: {
      k1: move("2026-12-02T10:00:00Z"),
      k2: move("2026-12-03T10:00:00Z"),
      k3: move("2026-12-04T10:00:00Z"),
    },
  };
  const other: CourseMoveData = { lines: { c: ["k1"] }, moves: { k1: move("2026-12-01T00:00:00Z") } };
  // k1 and k2 are due in the first course (k1 shared by two lines); k1 again in the second course.
  assert.equal(totalDueMoves({}, { one: data, two: other }, NOW), 3);
});

test("paused lines count nothing, but a shared move still counts through an active line", () => {
  const data: CourseMoveData = {
    lines: { a: ["k1", "k2"], b: ["k1"] },
    moves: { k1: move("2026-12-01T00:00:00Z"), k2: move("2026-12-01T00:00:00Z") },
    linePauses: { a: { paused: true, changedAt: "2026-12-02T00:00:00Z" } },
  };
  assert.equal(totalDueMoves({}, { one: data }, NOW), 1);
});

// SIG-1757: with the learned line paused, its shared trunk move must not
// resurface through a sibling line that was never learned (k3 has no record,
// so line b is not learned and its shared k1 does not count).
test("SIG-1757: a shared move counts only through a learned line", () => {
  const data: CourseMoveData = {
    lines: { a: ["k1", "k2"], b: ["k1", "k3"] },
    moves: {
      k1: move("2026-12-01T00:00:00Z"),
      k2: move("2026-12-01T00:00:00Z"),
    },
    linePauses: { a: { paused: true, changedAt: "2026-12-02T00:00:00Z" } },
  };
  assert.deepEqual(dueMovesByCourse({}, { one: data }, NOW), []);
  assert.equal(totalDueMoves({}, { one: data }, NOW), 0);
});

test("a learned line not yet split into moves counts as one; migrated and paused ones do not", () => {
  const progress = {
    legacy: { step: 0, learned: true, courseId: "11111111-1111-4111-8111-111111111111", reviewDueAt: "2026-12-01T00:00:00Z" },
    later: { step: 0, learned: true, reviewDueAt: "2026-12-30T00:00:00Z" },
    unlearned: { step: 0, learned: false, reviewDueAt: "2026-12-01T00:00:00Z" },
    migrated: { step: 0, learned: true, reviewDueAt: "2026-12-01T00:00:00Z" },
    paused: { step: 0, learned: true, reviewDueAt: "2026-12-01T00:00:00Z" },
  };
  const data: CourseMoveData = {
    lines: { migrated: ["k1"] },
    moves: { k1: move("2099-01-01T00:00:00Z") },
    linePauses: { paused: { paused: true, changedAt: "2026-12-02T00:00:00Z" } },
  };
  assert.equal(totalDueMoves(progress, { one: data }, NOW), 1);
});

test("SIG-1680: a legacy line without a courseId (removed built-in course) is not counted", () => {
  const orphan = { step: 0, learned: true, reviewDueAt: "2026-12-01T00:00:00Z" };
  const current = { ...orphan, courseId: "11111111-1111-4111-8111-111111111111" };
  // Only Caro-Kann progress left: nothing due, so the header badge stays hidden.
  assert.equal(totalDueMoves({ "advance-c3": orphan }, {}, NOW), 0);
  // The same legacy schedule on a current course still counts as today.
  assert.equal(totalDueMoves({ "advance-c3": orphan, kept: current }, {}, NOW), 1);
});

test("no progress means nothing due", () => {
  assert.equal(totalDueMoves({}, {}, NOW), 0);
});

// SIG-1690: the per-course breakdown behind the header badge matches the
// per-course "Revisar (N)" counts, and its sum is the badge total.
test("dueMovesByCourse counts each due move once per course across two courses", () => {
  const data: CourseMoveData = {
    lines: { a: ["k1", "k2"], b: ["k1", "k3"] },
    moves: {
      k1: move("2026-12-02T10:00:00Z"),
      k2: move("2026-12-03T10:00:00Z"),
      k3: move("2026-12-04T10:00:00Z"),
    },
  };
  const other: CourseMoveData = { lines: { c: ["k1"] }, moves: { k1: move("2026-12-01T00:00:00Z") } };
  // k1 shared by two lines of the first course counts once there; the same
  // key in the second course counts again for that course.
  assert.deepEqual(dueMovesByCourse({}, { one: data, two: other }, NOW), [
    { courseId: "one", count: 2 },
    { courseId: "two", count: 1 },
  ]);
  assert.equal(totalDueMoves({}, { one: data, two: other }, NOW), 3);
});

test("dueMovesByCourse excludes paused lines but keeps a move shared with an active line", () => {
  const data: CourseMoveData = {
    lines: { a: ["k1", "k2"], b: ["k1"] },
    moves: { k1: move("2026-12-01T00:00:00Z"), k2: move("2026-12-01T00:00:00Z") },
    linePauses: { a: { paused: true, changedAt: "2026-12-02T00:00:00Z" } },
  };
  assert.deepEqual(dueMovesByCourse({}, { one: data }, NOW), [{ courseId: "one", count: 1 }]);
});

test("dueMovesByCourse attributes a legacy unmigrated line to its course", () => {
  const courseId = "11111111-1111-4111-8111-111111111111";
  const progress = {
    legacy: { step: 0, learned: true, courseId, reviewDueAt: "2026-12-01T00:00:00Z" },
    migrated: { step: 0, learned: true, courseId, reviewDueAt: "2026-12-01T00:00:00Z" },
    paused: { step: 0, learned: true, courseId, reviewDueAt: "2026-12-01T00:00:00Z" },
  };
  const data: CourseMoveData = {
    lines: { migrated: ["k1"] },
    moves: { k1: move("2026-12-01T00:00:00Z") },
    linePauses: { paused: { paused: true, changedAt: "2026-12-02T00:00:00Z" } },
  };
  // One due move from the migrated line plus the legacy line (counts one,
  // attributed to the same course); the paused legacy line counts nothing.
  assert.deepEqual(dueMovesByCourse(progress, { [courseId]: data }, NOW), [{ courseId, count: 2 }]);
});

test("dueMovesByCourse omits courses with nothing due", () => {
  const data: CourseMoveData = { lines: { a: ["k1"] }, moves: { k1: move("2099-01-01T00:00:00Z") } };
  assert.deepEqual(dueMovesByCourse({}, { one: data }, NOW), []);
});
