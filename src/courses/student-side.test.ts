import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { importPgn } from "../chess/pgn.ts";
import { START_FEN } from "../chess/tree.ts";
import { lessonFrames } from "./lesson.ts";
import { studentMoveKey } from "./move-progress.ts";
import { hasCustomStart, lineStudentColor } from "./student-side.ts";
import { exercisePgn } from "./exercise.ts";
import { pgnStudentColor, isExercisePgn, repertoireImport } from "./studio-bridge.ts";
import { testScore } from "./test-score.ts";
import { isTestChapter } from "./types.ts";

const BLACK_TO_MOVE = "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 2";
const EXERCISE = `[SetUp "1"]\n[FEN "${BLACK_TO_MOVE}"]\n\n2... Nc6 {Defends.} 3. Nf3 Nf6`;

describe("lineStudentColor", () => {
  it("follows the course color from the standard position", () => {
    assert.equal(lineStudentColor("white", START_FEN), "white");
    assert.equal(lineStudentColor("black", START_FEN), "black");
    assert.equal(hasCustomStart(START_FEN), false);
  });

  it("follows the side to move from a custom position, whatever the course color", () => {
    assert.equal(lineStudentColor("white", BLACK_TO_MOVE), "black");
    assert.equal(lineStudentColor("black", "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1"), "white");
    assert.equal(lineStudentColor("white", { startFen: BLACK_TO_MOVE }), "black");
  });

  it("reads a PGN's start position", () => {
    assert.equal(pgnStudentColor("white", EXERCISE), "black");
    assert.equal(pgnStudentColor("white", "1. e4 e5"), "white");
    assert.equal(isExercisePgn(EXERCISE), true);
    assert.equal(isExercisePgn("1. e4 e5"), false);
  });
});

describe("exercise lines", () => {
  it("makes the side to move the student in lessonFrames, and keys its moves", () => {
    const frames = lessonFrames(importPgn(EXERCISE).tree, "white");
    assert.deepEqual(frames.map((frame) => frame.move?.student ?? null), [true, false, true, null]);
    assert.ok(studentMoveKey(frames[0]));
    // The same line from a white course matches the black course: the rule ignores course color.
    const asBlack = lessonFrames(importPgn(EXERCISE).tree, "black");
    assert.deepEqual(asBlack.map((frame) => frame.move?.student ?? null), [true, false, true, null]);
  });

  it("leaves opening lines on the course color", () => {
    const frames = lessonFrames(importPgn("1. e4 e5 2. Nf3").tree, "black");
    assert.deepEqual(frames.map((frame) => frame.move?.student ?? null), [false, true, false, null]);
  });

  it("accepts alternatives on the exercise student's turn", () => {
    const frames = lessonFrames(importPgn(`[SetUp "1"]\n[FEN "${BLACK_TO_MOVE}"]\n\n2... Nc6 (2... Nf6) 3. Nf3`).tree, "white");
    assert.deepEqual(frames[0].alternatives?.map(({ san }) => san), ["Nf6"]);
  });

  it("builds an empty exercise PGN with the FEN header", () => {
    const tree = importPgn(exercisePgn(BLACK_TO_MOVE)).tree;
    assert.equal(tree.startFen, BLACK_TO_MOVE);
  });

  it("never joins a repertoire", () => {
    assert.equal(repertoireImport("t", "white", [{ id: "a", title: "x", pgn: EXERCISE }]), null);
  });
});

describe("test chapters", () => {
  it("is a test chapter only with kind test", () => {
    assert.equal(isTestChapter({ kind: "test" }), true);
    assert.equal(isTestChapter({}), false);
  });

  it("scores moves solved first time", () => {
    const chapter = { variations: [{ id: "a", title: "", pgn: "" }, { id: "b", title: "", pgn: "" }] };
    const move = (mistakeCount: number) => ({ reviewLevel: 1, reviewDueAt: null, lastReviewedAt: null, mistakeCount });
    const progress = {
      a: { step: 0, learned: true, studentMoves: [{ key: "k1", progress: move(0) }, { key: "k2", progress: move(2) }] },
      b: { step: 0, learned: false, studentMoves: [{ key: "k3", progress: undefined }, { key: "k1", progress: move(0) }] },
    };
    assert.deepEqual(testScore(chapter, progress), { total: 3, answered: 2, solved: 1 });
    assert.deepEqual(testScore(chapter, {}), { total: 0, answered: 0, solved: 0 });
  });
});
