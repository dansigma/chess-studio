import assert from "node:assert/strict";
import test from "node:test";
import { importPgn } from "../chess/pgn.ts";
import { continueRail } from "./continue-rail.ts";
import { toCatalogCourse } from "./catalog.ts";
import { lessonFrames } from "./lesson.ts";
import { courseMoveKeys, lineAnswers, mergeCourseMoves, newMoveCount, newMoveSteps, prepareCourseMoves, projectMoveProgress, scheduleCourseMove, type CourseMoveData } from "./move-progress.ts";
import { dueMoves, firstDueDate } from "./progress.ts";
import { chapterSummary, courseProgressSummary } from "./progress-summary.ts";
import { dueQueue } from "./review-queue.ts";
import { dueAfterLevel, studyStatus } from "./review.ts";
import type { Course, VariationProgress } from "./types.ts";

const now = new Date("2026-12-01T10:00:00Z");
const course: Course = {
  id: "opening",
  slug: "opening",
  title: "Opening",
  summary: "",
  theme: "openings",
  color: "white",
  status: "published",
  accessTier: "free",
  priceCents: null,
  level: "beginner",
  eloMin: null,
  eloMax: null,
  language: "en",
  durationMinutes: null,
  chapters: [
    { id: "one", title: "One", variations: [{ id: "a", title: "A", pgn: "1. e4 e5 2. Nf3 *" }] },
    { id: "two", title: "Two", variations: [{ id: "b", title: "B", pgn: "1. e4 c5 2. Nf3 *" }] },
  ],
};

test("a correct answer climbs the course ladder and mistakes reset it", () => {
  const first = scheduleCourseMove(undefined, "learn", 0, now);
  assert.deepEqual(first, {
    reviewLevel: 1,
    reviewDueAt: "2026-12-01T14:00:00.000Z",
    lastReviewedAt: now.toISOString(),
    mistakeCount: 0,
  });
  const clean = scheduleCourseMove(first, "review", 0, now);
  assert.equal(clean.reviewLevel, 2);
  assert.equal(clean.reviewDueAt, "2026-12-02T10:00:00.000Z");
  const missed = scheduleCourseMove(clean, "review", 2, now);
  assert.equal(missed.reviewLevel, 1);
  assert.equal(missed.reviewDueAt, first.reviewDueAt);
  assert.equal(missed.mistakeCount, 2);
  assert.equal(scheduleCourseMove(missed, "train", 0, now).mistakeCount, 2);
  assert.equal(scheduleCourseMove(first, "train", 1, now, true).reviewLevel, 0);
});

test("scheduleCourseMove with a key yields a seeded due date; without a key it is unchanged (SIG-1689)", () => {
  const key = "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2:e2e4";

  const unseeded = scheduleCourseMove(undefined, "learn", 0, now);
  assert.equal(unseeded.reviewDueAt, dueAfterLevel(1, now));
  assert.equal(unseeded.reviewDueAt, "2026-12-01T14:00:00.000Z");

  const seeded = scheduleCourseMove(undefined, "learn", 0, now, false, key);
  assert.equal(seeded.reviewLevel, 1);
  assert.equal(seeded.reviewDueAt, dueAfterLevel(1, now, key));
  assert.notEqual(seeded.reviewDueAt, unseeded.reviewDueAt);
  const seededDelta = Date.parse(seeded.reviewDueAt!) - now.getTime();
  assert.ok(seededDelta >= 3 * 3_600_000 && seededDelta <= 6 * 3_600_000);

  // Deterministic: the same key at the same instant gives the same due date.
  assert.equal(scheduleCourseMove(undefined, "learn", 0, now, false, key).reviewDueAt, seeded.reviewDueAt);

  const clean = scheduleCourseMove(seeded, "review", 0, now, false, key);
  assert.equal(clean.reviewLevel, 2);
  assert.equal(clean.reviewDueAt, dueAfterLevel(2, now, key));

  const missed = scheduleCourseMove(clean, "review", 2, now, false, key);
  assert.equal(missed.reviewLevel, 1);
  assert.equal(missed.reviewDueAt, seeded.reviewDueAt);

  assert.equal(scheduleCourseMove(seeded, "train", 1, now, true, key).reviewLevel, 0);
  assert.equal(scheduleCourseMove(seeded, "train", 1, now, true, key).reviewDueAt, seeded.reviewDueAt);
});

test("mistakes are attached to the expected student move at that frame", () => {
  const frames = lessonFrames(importPgn(course.chapters[0].variations[0].pgn).tree, course.color);
  const answers = lineAnswers(frames, { 0: 2, 2: 1 });
  assert.deepEqual(Object.entries(answers).map(([key, count]) => [key.split(":").at(-1), count]), [
    ["e2e4", 2], ["g1f3", 1],
  ]);
});

test("legacy schedules keep their rung and due date and deduplicate moves across chapters", () => {
  const legacyDue = "2026-12-15T10:00:00Z";
  const progress = { a: { step: 3, learned: true, reviewLevel: 5, reviewDueAt: legacyDue, lastReviewedAt: now.toISOString() } };
  const migrated = prepareCourseMoves(course, progress);
  const [shared, second] = migrated.lines.a;
  assert.equal(shared, migrated.lines.b[0]);
  assert.equal(Object.keys(migrated.moves).length, 2);
  assert.deepEqual(migrated.moves[shared], {
    reviewLevel: 5,
    reviewDueAt: legacyDue,
    lastReviewedAt: now.toISOString(),
    mistakeCount: 0,
  });

  const projected = projectMoveProgress(progress, migrated);
  assert.equal(projected.a.step, 3);
  assert.equal(studyStatus(projected.a, now), "learned");
  assert.equal(studyStatus(projected.b, now), "inProgress");
  assert.equal(courseProgressSummary(course, projected, now).due, 0);

  const due = new Date(legacyDue);
  // SIG-1757: line b was never learned, so the shared trunk move that came
  // due through line a does not make b (or its chapter) a review.
  assert.equal(studyStatus(projected.b, due), "inProgress");
  assert.equal(dueMoves(["a"], projected, due).size, 2);
  assert.equal(dueMoves(["b"], projected, due).size, 0);
  assert.equal(firstDueDate(projected.b), null);
  assert.equal(courseProgressSummary(course, projected, due).due, 2);
  assert.equal(chapterSummary(course.chapters[0], projected, due).due, 2);
  assert.equal(chapterSummary(course.chapters[1], projected, due).due, 0);
  assert.equal(chapterSummary(course.chapters[1], projected, due).status, "new");
  assert.equal(continueRail([toCatalogCourse(course)], projected, due)[0].dueCount, 2);
  assert.deepEqual(dueQueue(course, projected, due, "two"), []);
  assert.deepEqual(dueQueue(course, projected, due).map((line) => line.variation.id), ["a"]);

  const reviewed = scheduleCourseMove(migrated.moves[shared], "review", 1, due);
  const saved = { ...migrated, moves: { ...migrated.moves, [shared]: reviewed } };
  assert.deepEqual(prepareCourseMoves(course, progress, saved).moves, saved.moves);
  assert.equal(mergeCourseMoves(saved, migrated).moves[shared], reviewed);
  assert.equal(mergeCourseMoves(saved, migrated).moves[second], migrated.moves[second]);
});

test("courses with the same variation ID and move key keep independent schedules", () => {
  const otherCourse = { ...course, id: "another-opening", slug: "another-opening" };
  const legacyDue = now.toISOString();
  const lines = {
    a: { step: 3, learned: true, reviewLevel: 4, reviewDueAt: legacyDue, courseId: course.id },
  };
  const data = prepareCourseMoves(course, lines);
  assert.deepEqual(prepareCourseMoves(otherCourse, lines).moves, {});
  const rail = continueRail([toCatalogCourse(course), toCatalogCourse(otherCourse)], lines, now, { [course.id]: data });
  assert.deepEqual(rail.map((item) => [item.course.id, item.dueCount]), [[course.id, 2]]);
});

test("an empty PGN keeps the saved move index", () => {
  const empty: Course = {
    ...course,
    chapters: [{ id: "one", title: "One", variations: [{ id: "a", title: "A", pgn: "  " }] }],
  };
  const saved = { lines: { a: ["k1", "k2"] }, moves: {} };
  assert.deepEqual(prepareCourseMoves(empty, {}, saved).lines, { a: ["k1", "k2"] });
  assert.deepEqual(prepareCourseMoves(empty, {}).lines, {});
});

test("a projected line without student moves keeps its legacy schedule", () => {
  const legacy = { step: 1, learned: true, reviewDueAt: "2026-12-01T09:00:00Z", studentMoves: [] };
  assert.equal(firstDueDate(legacy), "2026-12-01T09:00:00Z");
  assert.equal(studyStatus(legacy, now), "review");
  const summary = courseProgressSummary(course, { a: legacy }, now);
  assert.equal(summary.due, 1);
  assert.equal(summary.firstDueLineId, "a");
});

test("due and firstDueLineId always agree", () => {
  const summary = courseProgressSummary(course, {}, now);
  assert.equal(summary.due, 0);
  assert.equal(summary.firstDueLineId, null);
});

test("pausing removes only that line's reviews and resuming survives a stale device merge", () => {
  const progress: Record<string, VariationProgress> = { a: { step: 3, learned: true, reviewLevel: 5, reviewDueAt: now.toISOString() } };
  const data = prepareCourseMoves(course, progress);
  const pause = { lines: {}, moves: {}, linePauses: { a: { paused: true, changedAt: now.toISOString() } } };
  const paused = mergeCourseMoves(data, pause);
  const view = projectMoveProgress(progress, prepareCourseMoves(course, progress, paused));
  assert.equal(view.a.paused, true);
  // SIG-1757: pausing the learned line also removes its shared trunk move —
  // line b never learned it, so it no longer resurfaces through b.
  assert.deepEqual(dueQueue(course, view, now), []);
  assert.equal(courseProgressSummary(course, view, now).due, 0);
  assert.equal(chapterSummary(course.chapters[0], view, now).due, 0);
  assert.equal(courseProgressSummary(course, view, new Date(now.getTime() - 1)).in4h, 0);

  const resume = { lines: {}, moves: {}, linePauses: { a: { paused: false, changedAt: new Date(now.getTime() + 1).toISOString() } } };
  const resumed = mergeCourseMoves(mergeCourseMoves(paused, resume), pause);
  const resumedView = projectMoveProgress(progress, resumed);
  assert.deepEqual(dueQueue(course, resumedView, now).map((line) => line.variation.id), ["a"]);
  assert.equal(courseProgressSummary(course, resumedView, now).due, 2);
});

test("a paused legacy line with no move index is kept out of the review queue", () => {
  const progress: Record<string, VariationProgress> = { a: { step: 3, learned: true, reviewLevel: 5, reviewDueAt: now.toISOString() } };
  const data = { lines: {}, moves: {}, linePauses: { a: { paused: true, changedAt: now.toISOString() } } };
  const projected = projectMoveProgress(progress, data);
  assert.equal(dueQueue(course, projected, now).length, 0);
  assert.equal(courseProgressSummary(course, projected, now).statuses.paused, 1);
});

test("a learned trunk leaves the first new move after the split", () => {
  const learned = { a: { step: 3, learned: true, reviewLevel: 0 }, b: undefined };
  const progress = projectMoveProgress<VariationProgress | undefined>(learned, prepareCourseMoves(course, learned));
  const split = lessonFrames(importPgn(course.chapters[1].variations[0].pgn).tree, "white");
  assert.equal(newMoveSteps(split, progress.b?.studentMoves).values().next().value, 2);
  assert.equal(newMoveCount(split, progress.b?.studentMoves), 1);
  assert.equal(newMoveSteps(split, undefined).values().next().value, 0);

  const first = lessonFrames(importPgn(course.chapters[0].variations[0].pgn).tree, "white");
  assert.equal(newMoveSteps(first, progress.a?.studentMoves).values().next().value, undefined);
});

// SIG-1757 report scenario: only line 2 of chapter 1 was learned, yet its
// shared opening moves put reviews on line 1 and on chapters 2 and 3.
test("SIG-1757: learning only line 2 creates no reviews in lines or chapters never opened", () => {
  const report: Course = {
    ...course,
    chapters: [
      { id: "one", title: "One", variations: [
        { id: "l1", title: "Line 1", pgn: "1. e4 c5 2. c3 *" },
        { id: "l2", title: "Line 2", pgn: "1. e4 c5 2. Nf3 *" },
      ] },
      { id: "two", title: "Two", variations: [{ id: "l3", title: "Line 3", pgn: "1. e4 e5 2. Nf3 *" }] },
      { id: "three", title: "Three", variations: [{ id: "l4", title: "Line 4", pgn: "1. e4 d6 2. c3 *" }] },
    ],
  };
  const legacyDue = "2026-12-15T10:00:00Z";
  const progress = { l2: { step: 3, learned: true, reviewLevel: 5, reviewDueAt: legacyDue, lastReviewedAt: now.toISOString() } };
  const projected = projectMoveProgress(progress, prepareCourseMoves(report, progress));
  const due = new Date(legacyDue);

  assert.equal(projected.l2.learned, true);
  assert.equal(dueMoves(["l2"], projected, due).size, 2);
  for (const id of ["l1", "l3", "l4"]) {
    assert.equal(projected[id].learned, false, id);
    assert.equal(dueMoves([id], projected, due).size, 0, id);
    assert.equal(firstDueDate(projected[id]), null, id);
  }
  assert.deepEqual(chapterSummary(report.chapters[0], projected, due), { learned: 1, total: 2, due: 2, status: "review" });
  assert.deepEqual(chapterSummary(report.chapters[1], projected, due), { learned: 0, total: 1, due: 0, status: "new" });
  assert.deepEqual(chapterSummary(report.chapters[2], projected, due), { learned: 0, total: 1, due: 0, status: "new" });
  assert.deepEqual(dueQueue(report, projected, due).map((line) => line.variation.id), ["l2"]);
  assert.deepEqual(dueQueue(report, projected, due, "two"), []);
  const summary = courseProgressSummary(report, projected, due);
  assert.equal(summary.due, 2);
  assert.equal(summary.firstDueLineId, "l2");
});

// SIG-1757: the gate is on shared moves, not on the whole line — a started
// line still reviews the moves exclusive to it (their schedule can only come
// from this line), while shared trunk moves wait until the line is learned.
test("SIG-1757: a started line counts its own due moves but not shared ones until learned", () => {
  const move = (reviewDueAt: string) => ({ reviewLevel: 1, reviewDueAt, lastReviewedAt: now.toISOString(), mistakeCount: 0 });
  const data: CourseMoveData = {
    lines: { a: ["t1", "a1", "a2"], b: ["t1", "b1"] },
    moves: { t1: move("2026-11-01T10:00:00.000Z"), a1: move(now.toISOString()) },
  };
  const projected: Record<string, VariationProgress> = projectMoveProgress({}, data);
  assert.equal(projected.a.learned, false);
  assert.equal(dueMoves(["a"], projected, now).size, 1);
  assert.equal(firstDueDate(projected.a), now.toISOString());
  assert.equal(dueMoves(["b"], projected, now).size, 0);
  assert.equal(dueMoves(["a", "b"], projected, now).size, 1);
});

test("compaction drops orphan keys and keeps level and review date of kept moves (SIG-1692)", () => {
  const base = prepareCourseMoves(course, {});
  const [shared, second] = base.lines.a;
  const keptMove = { reviewLevel: 3, reviewDueAt: "2026-12-20T10:00:00.000Z", lastReviewedAt: "2026-12-01T10:00:00.000Z", mistakeCount: 1 };
  const orphanMove = { reviewLevel: 5, reviewDueAt: "2027-01-01T10:00:00.000Z", lastReviewedAt: "2026-11-01T10:00:00.000Z", mistakeCount: 2 };
  const saved = { ...base, moves: { [shared]: keptMove, [second]: keptMove, "gone:from-an-old-line": orphanMove } };
  const prepared = prepareCourseMoves(course, {}, saved);
  assert.deepEqual(Object.keys(prepared.moves).sort(), [shared, second].sort());
  assert.deepEqual(prepared.moves[shared], keptMove);
  assert.equal(prepared.moves[shared].reviewDueAt, keptMove.reviewDueAt);
  assert.ok(!("gone:from-an-old-line" in prepared.moves));
  // The orphan is reset-marked at its last review so the upload merge
  // cannot resurrect it from the remote blob.
  assert.equal(prepared.resets?.["gone:from-an-old-line"], orphanMove.lastReviewedAt);
  assert.deepEqual(mergeCourseMoves(saved, prepared).moves, prepared.moves);
});

test("compaction never drops moves for an outline-only course (SIG-1692)", () => {
  const saved = {
    lines: { a: ["k1"], b: ["k2"] },
    moves: {
      k1: { reviewLevel: 2, reviewDueAt: null, lastReviewedAt: now.toISOString(), mistakeCount: 0 },
      "no-longer-in-any-line": { reviewLevel: 4, reviewDueAt: null, lastReviewedAt: now.toISOString(), mistakeCount: 0 },
    },
  };
  const outline: Course = { ...course, contentLoaded: false };
  const prepared = prepareCourseMoves(outline, {}, saved);
  assert.deepEqual(prepared.moves, saved.moves);
  assert.deepEqual(prepared.lines, saved.lines);
});

test("compaction drops nothing when the index is empty or partial (SIG-1692)", () => {
  const saved = {
    lines: {},
    moves: { k1: { reviewLevel: 2, reviewDueAt: null, lastReviewedAt: now.toISOString(), mistakeCount: 0 } },
  };
  // No variations at all: lines is empty while saved moves exist.
  const noLines: Course = { ...course, chapters: [{ id: "one", title: "One", variations: [] }] };
  assert.deepEqual(prepareCourseMoves(noLines, {}, saved).moves, saved.moves);
  // A trainable line with an empty PGN and no saved index is not covered
  // by the index, so nothing may be dropped.
  const partial: Course = {
    ...course,
    chapters: [
      { id: "one", title: "One", variations: [{ id: "a", title: "A", pgn: "1. e4 e5 2. Nf3 *" }] },
      { id: "two", title: "Two", variations: [{ id: "b", title: "B", pgn: "  " }] },
    ],
  };
  const [shared] = prepareCourseMoves(course, {}).lines.a;
  const partialSaved = {
    lines: {},
    moves: { [shared]: saved.moves.k1, "orphan:key": saved.moves.k1 },
  };
  const prepared = prepareCourseMoves(partial, {}, partialSaved);
  assert.deepEqual(prepared.moves, partialSaved.moves);
});

test("courseMoveKeys unions trainable lines only and dedupes the shared trunk (SIG-1692)", () => {
  const chapters = [
    {
      id: "one", title: "One",
      variations: [
        { id: "a", title: "A", pgn: "1. e4 e5 2. Nf3 *" },
        { id: "b", title: "B", pgn: "1. e4 c5 2. Nf3 *" },
        { id: "info", title: "Info", pgn: "1. d4 d5 *", kind: "informational" as const },
      ],
    },
  ];
  const keys = courseMoveKeys(chapters, "white");
  // e4 shared by both trainable lines; Nf3 differs by the black reply.
  assert.deepEqual([...keys].map((key) => key.split(":").at(-1)).sort(), ["e2e4", "g1f3", "g1f3"]);
  assert.ok(![...keys].some((key) => key.endsWith(":d2d4")), "informational lines contribute no keys");
});

test("a move reached by transposition is known even after a new move", () => {
  const transpositions: Course = { ...course, chapters: [{
    id: "one", title: "One", variations: [
      { id: "a", title: "A", pgn: "1. Nf3 Nf6 2. g3 g6 3. Bg2" },
      { id: "b", title: "B", pgn: "1. g3 g6 2. Nf3 Nf6 3. Bg2" },
    ],
  }] };
  const learned = { a: { step: 5, learned: true }, b: undefined };
  const progress = projectMoveProgress<VariationProgress | undefined>(learned, prepareCourseMoves(transpositions, learned));
  const frames = lessonFrames(importPgn(transpositions.chapters[0].variations[1].pgn).tree, "white");
  assert.deepEqual([...newMoveSteps(frames, progress.b?.studentMoves)], [0, 2]);
});
