import assert from "node:assert/strict";
import test from "node:test";
import { chapterSummary, courseProgressSummary, hasCourseProgress, reviewForecast } from "./progress-summary.ts";
import { projectMoveProgress, type CourseMoveData, type CourseMoveProgress } from "./move-progress.ts";
import type { Course, CourseChapter, VariationProgress } from "./types.ts";

const NOW = new Date("2026-01-10T12:00:00Z");
const PAST = "2026-01-09T00:00:00Z";
const FUTURE = "2026-01-20T00:00:00Z";

const chapter: CourseChapter = {
  id: "ch1",
  title: "One",
  variations: [
    { id: "a", title: "A", pgn: "" },
    { id: "b", title: "B", pgn: "" },
    { id: "c", title: "C", pgn: "" },
  ],
};

const learned = (due: string): VariationProgress => ({ step: 4, learned: true, reviewLevel: 1, reviewDueAt: due });

test("chapterSummary: untouched chapter is new", () => {
  assert.deepEqual(chapterSummary(chapter, {}, NOW), { learned: 0, total: 3, due: 0, status: "new" });
});

test("chapterSummary: an opened line, without a learned one, is in progress", () => {
  assert.deepEqual(chapterSummary(chapter, { a: { step: 2, learned: false } }, NOW), {
    learned: 0,
    total: 3,
    due: 0,
    status: "inProgress",
  });
});

test("chapterSummary: some lines learned and none due is in progress", () => {
  assert.deepEqual(chapterSummary(chapter, { a: learned(FUTURE) }, NOW), {
    learned: 1,
    total: 3,
    due: 0,
    status: "inProgress",
  });
});

test("chapterSummary: every line learned with no reviews due is done", () => {
  assert.deepEqual(
    chapterSummary(chapter, { a: learned(FUTURE), b: learned(FUTURE), c: learned(FUTURE) }, NOW),
    { learned: 3, total: 3, due: 0, status: "done" },
  );
});

test("chapterSummary: due reviews win over done and in progress", () => {
  const all = chapterSummary(chapter, { a: learned(FUTURE), b: learned(PAST), c: learned(FUTURE) }, NOW);
  assert.deepEqual(all, { learned: 3, total: 3, due: 1, status: "review" });
  const partial = chapterSummary(chapter, { a: learned(PAST), b: learned(PAST) }, NOW);
  assert.deepEqual(partial, { learned: 2, total: 3, due: 2, status: "review" });
});

// SIG-1683 fixture: lines a/b/c share trunk moves t1+t2; each has two own moves.
// Line a is fully learned, so the trunk moves carry progress into b and c too.
const trunkProgress: CourseMoveProgress = {
  reviewLevel: 1,
  reviewDueAt: FUTURE,
  lastReviewedAt: PAST,
  mistakeCount: 0,
};
function sharedTrunkProgress(extra: Record<string, CourseMoveProgress> = {}): Record<string, VariationProgress> {
  const data: CourseMoveData = {
    lines: {
      a: ["t1", "t2", "a1", "a2"],
      b: ["t1", "t2", "b1", "b2"],
      c: ["t1", "t2", "c1", "c2"],
    },
    moves: { t1: trunkProgress, t2: trunkProgress, a1: trunkProgress, a2: trunkProgress, ...extra },
  };
  const projected: Record<string, VariationProgress> = projectMoveProgress({}, data);
  return projected;
}
const siblingChapter: CourseChapter = {
  id: "ch-siblings",
  title: "Siblings",
  variations: [
    { id: "b", title: "B", pgn: "" },
    { id: "c", title: "C", pgn: "" },
  ],
};

test("SIG-1683 chapterSummary: learning line a does not mark the sibling chapter in progress", () => {
  const progress = sharedTrunkProgress();
  assert.deepEqual(chapterSummary(chapter, progress, NOW), { learned: 1, total: 3, due: 0, status: "inProgress" });
  assert.deepEqual(chapterSummary(siblingChapter, progress, NOW), { learned: 0, total: 2, due: 0, status: "new" });
});

test("SIG-1683 chapterSummary: progress on a line's own exclusive move marks its chapter in progress", () => {
  const progress = sharedTrunkProgress({ b1: trunkProgress });
  assert.equal(progress.b.learned, false);
  assert.deepEqual(chapterSummary(siblingChapter, progress, NOW), {
    learned: 0,
    total: 2,
    due: 0,
    status: "inProgress",
  });
});

test("chapterSummary: an empty chapter counts as new, never done", () => {
  const empty: CourseChapter = { id: "empty", title: "Empty", variations: [] };
  assert.deepEqual(chapterSummary(empty, {}, NOW), { learned: 0, total: 0, due: 0, status: "new" });
});

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const offsetIso = (ms: number) => new Date(NOW.getTime() + ms).toISOString();

const forecastCourse: Pick<Course, "chapters"> = {
  chapters: [
    chapter,
    {
      id: "ch2",
      title: "Two",
      variations: [
        { id: "d", title: "D", pgn: "" },
        { id: "e", title: "E", pgn: "" },
        { id: "f", title: "F", pgn: "" },
      ],
    },
  ],
};

test("reviewForecast: excludes unlearned, invalid, already-due, and >7d lines", () => {
  assert.deepEqual(reviewForecast(forecastCourse, {
    a: { step: 2, learned: false, reviewDueAt: offsetIso(HOUR_MS) },
    b: learned("not-a-date"),
    c: learned(NOW.toISOString()),
    d: learned(PAST),
    e: learned(offsetIso(7 * DAY_MS + 1)),
  }, NOW), { in4h: 0, in1d: 0, in3d: 0, in7d: 0 });
});

test("reviewForecast: disjoint boundaries at 4h, 24h, 3d and 7d", () => {
  const cases = [
    [1, [1, 0, 0, 0]],
    [4 * HOUR_MS, [1, 0, 0, 0]],
    [4 * HOUR_MS + 1, [0, 1, 0, 0]],
    [DAY_MS, [0, 1, 0, 0]],
    [DAY_MS + 1, [0, 0, 1, 0]],
    [3 * DAY_MS, [0, 0, 1, 0]],
    [3 * DAY_MS + 1, [0, 0, 0, 1]],
    [7 * DAY_MS, [0, 0, 0, 1]],
    [7 * DAY_MS + 1, [0, 0, 0, 0]],
  ] as const;
  for (const [offset, expected] of cases) {
    const { in4h, in1d, in3d, in7d } = reviewForecast(forecastCourse, { a: learned(offsetIso(offset)) }, NOW);
    assert.deepEqual([in4h, in1d, in3d, in7d], expected);
  }
});

test("reviewForecast and courseProgressSummary: counts multiple buckets together", () => {
  const progress: Record<string, VariationProgress> = {
    a: learned(PAST),
    b: learned(offsetIso(2 * HOUR_MS)),
    c: learned(offsetIso(12 * HOUR_MS)),
    d: learned(offsetIso(24 * HOUR_MS)),
    e: learned(offsetIso(3 * DAY_MS)),
    f: learned(offsetIso(6 * DAY_MS)),
  };
  assert.deepEqual(reviewForecast(forecastCourse, progress, NOW), { in4h: 1, in1d: 2, in3d: 1, in7d: 1 });
  const summary = courseProgressSummary(forecastCourse as Course, progress, NOW);
  assert.deepEqual([summary.due, summary.in4h, summary.in1d, summary.in3d, summary.in7d], [1, 1, 2, 1, 1]);
});

test("SIG-1683 course summary: one learning line still counts as having started the course", () => {
  const progress = sharedTrunkProgress();
  const summary = courseProgressSummary(forecastCourse as Course, progress, NOW);
  assert.equal(summary.statuses.learning, 1);
  assert.equal(summary.statuses.notLearned, 5);
  assert.equal(summary.learned, 1);
  assert.equal(summary.hasProgress, true);
  assert.equal(hasCourseProgress(forecastCourse as Course, progress), true);
  // With only the shared trunk studied, no line (and no course) has started.
  const trunkData: CourseMoveData = {
    lines: { a: ["t1", "t2", "a1"], b: ["t1", "t2", "b1"], c: ["t1", "t2", "c1"] },
    moves: { t1: trunkProgress, t2: trunkProgress },
  };
  const trunkOnly: Record<string, VariationProgress> = projectMoveProgress({}, trunkData);
  assert.equal(hasCourseProgress(forecastCourse as Course, trunkOnly), false);
});
