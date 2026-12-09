import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { importPgn } from "../chess/pgn.ts";
import { classifyStudentMove, lessonFrames, planMarks, lineProgressLabel, moveMatches, progressAfterStep, sidelineCommentForMove, studentMoveMatches, studentMoveSan } from "./lesson.ts";

// A commented Caro-Kann line (formerly the built-in demo course) is the
// lesson fixture.
const CARO_KANN_PGN = `[Result "*"]

{The Caro-Kann is a defense against 1.e4. Black prepares to challenge the center with the d-pawn.}
1. e4 {White opens the game. Black prepares a pawn challenge in the center.} c6 {1...c6 clears the way for the d-pawn. Black will challenge the center on the next move.}
2. d4 d5 {Black attacks the e4-pawn.} 3. e5 {The Advance Variation: White closes the center and gains space.}
Bf5 {The bishop steps out before ...e6, so it is not shut in.} 4. c3 {4.c3 supports d4. It is the solid continuation, in the spirit of a French structure with the bishop already outside the chain.}`;

describe("course lessons", () => {
  it("asks the student to play the black moves of the Caro-Kann", () => {
    const imported = importPgn(CARO_KANN_PGN);
    const frames = lessonFrames(imported.tree, "black");
    assert.equal(frames[0]?.move?.san, "e4");
    assert.equal(frames[0]?.move?.student, false);
    const student = frames.find((frame) => frame.move?.student);
    assert.equal(student?.move?.san, "c6");
    assert.equal(moveMatches(student!, student!.move!.uci), true);
    assert.equal(moveMatches(student!, "d7d5"), false);
    assert.match(frames[0]?.comment ?? "", /Caro-Kann/);
    const studentFrame = frames.find((frame) => frame.move?.student);
    assert.equal(studentFrame?.comment.includes("c6"), false);
  });

  it("labels a line as new, in progress, or learned", () => {
    assert.equal(lineProgressLabel(undefined, 8, "en"), "Not started");
    assert.equal(lineProgressLabel({ step: 0, learned: false }, 8, "en"), "Not started");
    assert.equal(lineProgressLabel({ step: 2, learned: false }, 8, "en"), "Continue · 3 / 8");
    assert.equal(lineProgressLabel({ step: 4, learned: true }, 8, "en"), "Learned");
    assert.equal(lineProgressLabel({ step: 2, learned: false }, null, "en"), "In progress");
    assert.equal(lineProgressLabel({ step: 2, learned: false }, null, "pt-br"), "Em andamento");
    assert.equal(lineProgressLabel(undefined, null, "pt-br"), "Não iniciada");
    assert.equal(lineProgressLabel({ step: 4, learned: true }, 8, "pt-br"), "Aprendida");
    assert.equal(lineProgressLabel({ step: 2, learned: false }, 8, "pt-br"), "Continuar · 3 / 8");
  });

  it("marks a line learned only by stepping onto the last frame", () => {
    assert.deepEqual(progressAfterStep(undefined, 6, 7, 8), { step: 7, learned: true });
    assert.deepEqual(progressAfterStep(undefined, 0, 7, 8), { step: 7, learned: false });
    const scheduled = {
      step: 7,
      learned: true,
      reviewLevel: 1,
      reviewDueAt: "2026-01-01T04:00:00.000Z",
      lastReviewedAt: "2026-01-01T00:00:00.000Z",
    };
    assert.deepEqual(progressAfterStep(scheduled, 7, 2, 8), { ...scheduled, step: 2 });
    assert.deepEqual(progressAfterStep({ step: 7, learned: true }, 7, 4, 8), { step: 4, learned: true });
    assert.deepEqual(progressAfterStep(undefined, 2, 1, 8), { step: 1, learned: false });
  });

  it("accepts an underpromotion that matches the line", () => {
    const imported = importPgn(`[Event "Test"]

1. b4 h5 2. b5 h4 3. b6 h3 4. bxa7 hxg2 5. axb8=N`);
    const frames = lessonFrames(imported.tree, "white");
    const promote = frames.find((frame) => frame.move?.uci === "a7b8n");
    assert.ok(promote);
    assert.equal(promote.move?.student, true);
    assert.equal(studentMoveMatches(promote, "a7", "b8"), true);
    assert.equal(moveMatches(promote, "a7b8q"), false);
    assert.equal(studentMoveMatches(promote, "e2", "e4"), false);
  });

  it("matches only student sidelines at the current main-line position", () => {
    const { tree } = importPgn("1. e4 (1. d4 d5) e5 (1... c5) 2. Nf3 (2. Nc3)");
    const frames = lessonFrames(tree, "white");
    assert.deepEqual(frames.map((frame) => frame.move?.san), ["e4", "e5", "Nf3", undefined]);
    assert.deepEqual(frames[0].alternatives, [{ san: "d4", uci: "d2d4" }]);
    assert.equal(classifyStudentMove(frames[0], "d2", "d4"), "alternative");
    assert.equal(studentMoveMatches(frames[0], "d2", "d4"), false);
    assert.equal(classifyStudentMove(frames[0], "b1", "c3"), "wrong");
    assert.equal(frames[1].alternatives, undefined);
    assert.equal(classifyStudentMove(frames[1], "c7", "c5"), "wrong");
    assert.equal(classifyStudentMove(frames[2], "b1", "c3"), "alternative");
    assert.equal(classifyStudentMove(lessonFrames(tree, "black")[1], "c7", "c5"), "alternative");
  });

  // SIG-1718: sideline commentary stays readable in the lesson frames —
  // opponent sidelines (not accepted alternatives) and student sidelines
  // alike, with their continuations and nested sub-sidelines.
  it("carries every sideline at each main-line position with its comments", () => {
    const pgn = "1. e4 {Main e4.} (1. d4 {Alternative d4.} d5 {Alt reply.}) e5 (1... c5 {Sicilian sideline.}) 2. Nf3 (2. Bc4 {Italian sideline.}) Nc6";
    const frames = lessonFrames(importPgn(pgn).tree, "white");
    // Student-turn sideline before 1.e4: accepted alternatives keep their
    // first-move shape, and the full variation rides along as a sideline.
    assert.deepEqual(frames[0].alternatives, [{ san: "d4", uci: "d2d4" }]);
    assert.deepEqual(
      frames[0].sidelines?.map((sequence) => sequence.map(({ san, comment }) => [san, comment])),
      [[["d4", "Alternative d4."], ["d5", "Alt reply."]]],
    );
    // Opponent sideline before 1...e5: never an accepted alternative, but
    // its commentary is captured for reading.
    assert.equal(frames[1].alternatives, undefined);
    assert.deepEqual(
      frames[1].sidelines?.map((sequence) => sequence.map(({ label, san, comment }) => [label, san, comment])),
      [[["1…", "c5", "Sicilian sideline."]]],
    );
    // The issue example shape: a sideline on Black's move deep in the line.
    assert.equal(frames[2].sidelines?.[0][0].san, "Bc4");
    assert.equal(frames[2].sidelines?.[0][0].comment, "Italian sideline.");
    // No sidelines at the start of a plain main line.
    const plain = lessonFrames(importPgn("1. e4 e5 2. Nf3").tree, "white");
    assert.equal(plain.every((frame) => frame.sidelines === undefined), true);
  });

  it("nests sidelines inside sidelines", () => {
    const pgn = "1. e4 (1. d4 {Alt d4.} d5 {Alt reply.} (1... Nf6 {Nested Nf6.})) e5";
    const frames = lessonFrames(importPgn(pgn).tree, "white");
    const [altD4] = frames[0].sidelines![0];
    assert.equal(altD4.san, "d4");
    assert.equal(altD4.comment, "Alt d4.");
    assert.deepEqual(
      altD4.variations.map((sequence) => sequence.map(({ san, label, comment }) => [san, label, comment])),
      [[["Nf6", "1…", "Nested Nf6."]]],
    );
    assert.equal(frames[0].sidelines![0][1].san, "d5");
    assert.equal(frames[0].sidelines![0][1].label, "1…");
  });

  it("joins a sideline move's before- and after-move comments", () => {
    const frames = lessonFrames(importPgn("1. e4 ({Lead in.} 1. d4 {Trail.}) e5").tree, "white");
    assert.equal(frames[0].sidelines![0][0].comment, "Lead in. Trail.");
  });

  it("matches alternative promotions and prefers the course move on shared squares", () => {
    const { tree } = importPgn(`[SetUp "1"]
[FEN "1r2k3/P7/8/8/8/8/8/4K3 w - - 0 1"]

1. axb8=N (1. axb8=Q+) (1. a8=R)`);
    const [frame] = lessonFrames(tree, "white");
    assert.deepEqual(frame.alternatives?.map(({ uci }) => uci), ["a7b8q", "a7a8r"]);
    assert.equal(classifyStudentMove(frame, "a7", "b8"), "expected");
    assert.equal(classifyStudentMove(frame, "a7", "a8"), "alternative");
    assert.equal(moveMatches(frame, "a7b8q"), false);
    assert.equal(classifyStudentMove(frame, "a7", "b7"), "wrong");
  });

  it("carries the author's marks per frame and exposes the plan marks", () => {
    const pgn = '[Event "x"]\n\n{ Start [%cal Gd2d4] } 1. e4 { Centre [%csl Re4] [%cal Ge2e4,Yg1f3] } e5 { Reply } 2. Nf3 { Plan [%cal Bf3e5] }';
    const frames = lessonFrames(importPgn(pgn).tree, "white");
    assert.deepEqual(frames[0]?.marks?.arrows.map((a) => a.from + a.to), ["d2d4"]);
    assert.deepEqual(frames[1]?.marks?.squares, [{ color: "R", square: "e4" }]);
    assert.equal(frames[2]?.marks, undefined);
    assert.deepEqual(planMarks(frames)?.arrows.map((a) => a.from + a.to), ["f3e5"]);
    for (const frame of frames) {
      assert.equal(/\[%/.test(frame.comment), false);
    }
    assert.equal(frames[1]?.comment, "Centre");
  });

  // SIG-1756: a move carrying both a before-comment ([%before]) and an
  // after-comment keeps both in its frame, so the Train/Review reveal that
  // reads `guideComment` (frames[step + 1].comment) shows the explanation
  // instead of only the trailing text.
  it("joins a main-line move's before- and after-move comments", () => {
    const frames = lessonFrames(importPgn("1. e4 {[%before Lead in.] Trail.} e5").tree, "white");
    assert.equal(frames[1]?.comment, "Lead in. Trail.");
    const beforeOnly = lessonFrames(importPgn("1. e4 {[%cal Ge2e4] [%before Lead in.]} e5").tree, "white");
    assert.equal(beforeOnly[1]?.comment, "Lead in.");
  });

  // SIG-1756: the played move is named by SAN in mistake feedback.
  it("names the played move by SAN, queen-promoting by default", () => {
    const start = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
    assert.equal(studentMoveSan(start, "e2", "e4"), "e4");
    assert.equal(studentMoveSan(start, "g1", "f3"), "Nf3");
    assert.equal(studentMoveSan(start, "e2", "e5"), null);
    assert.equal(studentMoveSan(start, "e3", "e4"), null);
    const promo = "1r2k3/P7/8/8/8/8/8/4K3 w - - 0 1";
    assert.equal(studentMoveSan(promo, "a7", "b8"), "axb8=Q+");
  });

  // SIG-1756: the author's comment on the played move when it is a sideline.
  it("finds the sideline comment of a played move by its first-move SAN", () => {
    const frames = lessonFrames(
      importPgn("1. e4 {Main e4.} (1. d4 {Alternative d4.}) e5 (1... c5 {Sicilian sideline.})").tree,
      "white",
    );
    assert.equal(sidelineCommentForMove(frames[0], "d4"), "Alternative d4.");
    assert.equal(sidelineCommentForMove(frames[0], "Nf3"), "");
    assert.equal(sidelineCommentForMove(frames[1], "c5"), "Sicilian sideline.");
    assert.equal(sidelineCommentForMove(frames[2], "d4"), "");
  });

  it("leaves a line without marks unchanged", () => {
    const frames = lessonFrames(importPgn(CARO_KANN_PGN).tree, "black");
    assert.equal(frames.every((frame) => frame.marks === undefined), true);
    assert.equal(planMarks(frames), undefined);
    assert.equal(planMarks([]), undefined);
  });
});
