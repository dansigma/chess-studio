// SIG-1794: the merged course explorer graph (shared trunks, transpositions,
// repetitions, custom starts, projected per-move status, protected content).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { importPgn } from "../chess/pgn.ts";
import { fenKey, START_FEN } from "../chess/tree.ts";
import {
  buildCourseExplorer,
  courseExplorerEdgesAt,
  courseExplorerHasDueAhead,
  courseExplorerLineHref,
  courseExplorerReachable,
} from "./course-explorer.ts";
import { lessonFrames } from "./lesson.ts";
import { projectMoveProgress, type CourseMoveData } from "./move-progress.ts";
import type { Course, VariationProgress } from "./types.ts";

const NOW = new Date("2026-01-10T12:00:00Z");
const PAST = "2026-01-09T00:00:00Z";
const FUTURE = "2026-02-01T00:00:00Z";

function courseWith(
  variations: Array<{ id: string; title?: string; pgn: string; kind?: string }>,
  overrides: Partial<Course> = {},
): Course {
  return {
    id: "course-1",
    slug: "caro",
    title: "Caro",
    color: "white",
    chapters: [{ id: "ch1", title: "Chapter one", variations }],
    ...overrides,
  } as unknown as Course;
}

function studentKey(pgn: string, uci: string): string {
  const frames = lessonFrames(importPgn(pgn).tree, "white");
  const frame = frames.find((candidate) => candidate.move?.uci === uci);
  assert.ok(frame?.move?.student, `${uci} is a student move`);
  return `${fenKey(frame.fen)}:${uci}`;
}

function edgeByUci(model: NonNullable<ReturnType<typeof buildCourseExplorer>>["model"], fromFen: string, uci: string) {
  return courseExplorerEdgesAt(model, fenKey(fromFen)).find((edge) => edge.uci === uci);
}

const lineA = "1. e4 e5 2. Nf3 Nc6 *";
const lineB = "1. e4 e5 2. Nf3 Nf6 *";

describe("buildCourseExplorer", () => {
  it("merges the shared trunk once and keeps distinct source-line counts", () => {
    const course = courseWith([
      { id: "a", title: "A", pgn: lineA },
      { id: "b", title: "B", pgn: lineB },
    ]);
    const built = buildCourseExplorer(course, {}, NOW);
    assert.ok(built);
    const { model } = built;
    assert.deepEqual(model.roots, [fenKey(START_FEN)]);
    const rootEdges = courseExplorerEdgesAt(model, fenKey(START_FEN));
    assert.equal(rootEdges.length, 1);
    assert.deepEqual(rootEdges[0].lines.map((line) => line.lineId), ["a", "b"]);
    assert.equal(rootEdges[0].lines[0].frame, 0);

    const afterE4 = edgeByUci(model, START_FEN, "e2e4")!.toFen;
    assert.deepEqual(courseExplorerEdgesAt(model, fenKey(afterE4)).map((edge) => edge.san), ["e5"]);
    const e5 = edgeByUci(model, afterE4, "e7e5")!;
    const afterE5 = e5.toFen;
    const replies = courseExplorerEdgesAt(model, fenKey(afterE5));
    assert.deepEqual(replies.map((edge) => edge.san), ["Nf3"]);
    const nf3 = replies[0];
    assert.equal(nf3.lines.length, 2, "the shared Nf3 appears in two lines");
    const afterNf3 = nf3.toFen;
    assert.deepEqual(
      courseExplorerEdgesAt(model, fenKey(afterNf3)).map((edge) => edge.san).sort(),
      ["Nc6", "Nf6"],
    );
    // Both players are edges; only the student's moves carry a status.
    assert.equal(e5.student, false, "e5 is the opponent move in a White course");
    assert.equal(e5.status, null);
    const e4 = rootEdges[0];
    assert.equal(e4.student, true);
    assert.equal(e4.status, "notLearned");
  });

  it("merges a transposition reached by a different move order", () => {
    const course = courseWith([
      { id: "a", title: "A", pgn: "1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 *" },
      { id: "b", title: "B", pgn: "1. Nf3 Nc6 2. e4 e5 3. Bb5 a6 4. Ba4 *" },
    ]);
    const built = buildCourseExplorer(course, {}, NOW);
    assert.ok(built);
    const ba4Edges = Object.values(built.model.edges).filter((edge) => edge.uci === "b5a4");
    // After 3...a6 both lines share the position key, so Ba4 is one edge.
    assert.equal(ba4Edges.length, 1);
    assert.deepEqual(ba4Edges[0].lines.map((line) => line.lineId), ["a", "b"]);
    assert.equal(ba4Edges[0].lines[0].frame, 6);
    assert.equal(ba4Edges[0].lines[1].frame, 6);
  });

  it("keeps repetitions finite: one edge per line, reachable search terminates", () => {
    const course = courseWith([{ id: "a", title: "A", pgn: "1. Nf3 Nf6 2. Ng1 Ng8 3. Nf3 Nf6 *" }]);
    const built = buildCourseExplorer(course, {}, NOW);
    assert.ok(built);
    const root = built.model.roots[0];
    const nf3Edges = courseExplorerEdgesAt(built.model, root).filter((edge) => edge.uci === "g1f3");
    assert.equal(nf3Edges.length, 1);
    assert.equal(nf3Edges[0].lines.length, 1, "a repeated visit counts the line once");
    const reachable = courseExplorerReachable(built.model, root);
    assert.ok(reachable.has(root));
    assert.ok(reachable.size < 10, "the cycle does not expand without bound");
    assert.ok(courseExplorerHasDueAhead(built.model, root) === false);
  });

  it("includes custom-FEN starts as their own root with the side to move as student", () => {
    const fen = "r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 3";
    const custom = `[SetUp "1"]\n[FEN "${fen}"]\n\n3. Bb5 a6 *`;
    const course = courseWith([
      { id: "a", title: "A", pgn: lineA },
      { id: "custom", title: "Custom", pgn: custom },
    ]);
    const built = buildCourseExplorer(course, {}, NOW);
    assert.ok(built);
    assert.deepEqual(built.model.roots, [fenKey(START_FEN), fenKey(fen)]);
    assert.deepEqual(built.roots.map((root) => root.startFen), [START_FEN, fen]);
    const bb5 = courseExplorerEdgesAt(built.model, fenKey(fen)).find((edge) => edge.uci === "f1b5");
    assert.ok(bb5);
    assert.equal(bb5.student, true);
    assert.equal(bb5.status, "notLearned");
    assert.deepEqual(built.model.rootLines[fenKey(fen)], ["custom"]);
  });

  it("derives status from projected progress, shared moves included", () => {
    const other = "1. e4 c5 2. Nf3 Nc6 *";
    const course = courseWith([
      { id: "a", title: "A", pgn: lineA },
      { id: "b", title: "B", pgn: other },
    ]);
    const data: CourseMoveData = {
      lines: {
        a: [studentKey(lineA, "e2e4"), studentKey(lineA, "g1f3")],
        b: [studentKey(other, "e2e4"), studentKey(other, "g1f3")],
      },
      moves: {
        [studentKey(lineA, "e2e4")]: { reviewLevel: 6, reviewDueAt: FUTURE, lastReviewedAt: PAST, mistakeCount: 0 },
        [studentKey(lineA, "g1f3")]: { reviewLevel: 1, reviewDueAt: PAST, lastReviewedAt: PAST, mistakeCount: 3 },
        [studentKey(other, "g1f3")]: { reviewLevel: 2, reviewDueAt: FUTURE, lastReviewedAt: PAST, mistakeCount: 0 },
      },
    };
    const progress = projectMoveProgress<VariationProgress | undefined>({}, data, course.id);
    const built = buildCourseExplorer(course, progress, NOW);
    assert.ok(built);
    const e4 = courseExplorerEdgesAt(built.model, fenKey(START_FEN))[0];
    assert.equal(e4.status, "mature", "the shared e4 is mature from line a's projection");
    const afterE4 = e4.toFen;
    const afterE5 = edgeByUci(built.model, afterE4, "e7e5")!.toFen;
    const nf3ViaE5 = courseExplorerEdgesAt(built.model, fenKey(afterE5)).find((edge) => edge.uci === "g1f3")!;
    assert.equal(nf3ViaE5.status, "due", "due now wins over difficult");
    const nf3ViaC5 = courseExplorerEdgesAt(built.model, fenKey(edgeByUci(built.model, afterE4, "c7c5")!.toFen))
      .find((edge) => edge.uci === "g1f3")!;
    assert.equal(nf3ViaC5.status, "learning");
    assert.ok(courseExplorerHasDueAhead(built.model, fenKey(START_FEN)));
  });

  it("marks a move paused only when every source line is paused", () => {
    const course = courseWith([
      { id: "a", title: "A", pgn: lineA },
      { id: "b", title: "B", pgn: lineB },
    ]);
    const onlyAPaused: Record<string, VariationProgress> = {
      a: { step: 1, learned: false, paused: true },
    };
    const built = buildCourseExplorer(course, onlyAPaused, NOW);
    assert.ok(built);
    assert.equal(courseExplorerEdgesAt(built.model, fenKey(START_FEN))[0].status, "notLearned");
    const bothPaused: Record<string, VariationProgress> = {
      a: { step: 1, learned: false, paused: true },
      b: { step: 1, learned: false, paused: true },
    };
    const pausedBuilt = buildCourseExplorer(course, bothPaused, NOW);
    assert.ok(pausedBuilt);
    assert.equal(courseExplorerEdgesAt(pausedBuilt.model, fenKey(START_FEN))[0].status, "paused");
  });

  it("excludes informational lines, test chapters and outline courses", () => {
    const course = courseWith([
      { id: "a", title: "A", pgn: lineA },
      { id: "info", title: "Reader", pgn: "1. d4 d5 *", kind: "informational" },
    ]);
    const built = buildCourseExplorer(course, {}, NOW);
    assert.ok(built);
    assert.deepEqual(Object.keys(built.model.lines), ["a"]);
    assert.ok(!Object.values(built.model.edges).some((edge) => edge.uci === "d2d4"));

    const withTest = {
      ...course,
      chapters: [
        ...course.chapters,
        { id: "test", title: "Test", kind: "test", variations: [{ id: "quiz", title: "Quiz", pgn: "1. f3 e5 2. g4 Qh4# *" }] },
      ],
    } as unknown as Course;
    const builtWithTest = buildCourseExplorer(withTest, {}, NOW);
    assert.ok(builtWithTest);
    assert.ok(!("quiz" in builtWithTest.model.lines));
    assert.ok(!Object.values(builtWithTest.model.edges).some((edge) => edge.san.includes("Qh4")));

    assert.equal(buildCourseExplorer({ ...course, contentLoaded: false } as Course, {}, NOW), null);
    assert.equal(
      buildCourseExplorer(
        { ...withTest, chapters: [withTest.chapters[1]] } as Course,
        {},
        NOW,
      ),
      null,
      "a course with only a test chapter has no explorer",
    );
  });

  it("builds the lesson href at the move's frame", () => {
    assert.equal(courseExplorerLineHref("caro", "a", 4), "/courses/caro/a?passo=4");
  });
});
