// SIG-1373: the lesson session reducer (Aprender flow, mistakes, summary).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MARK_HEX } from "../../chess/marks.ts";
import type { LessonFrame } from "../lesson.ts";
import {
  INITIAL_LESSON_SESSION,
  autoAdvance,
  guideArrows,
  guideComment,
  hintArrows,
  hintSquares,
  lessonOpenStep,
  lessonSessionReducer,
  lessonSummary,
  lessonWaiting,
  quizCounter,
  quizResults,
  type LessonSession,
  type LessonSessionAction,
} from "./session.ts";

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

function frame(student: boolean, comment = ""): LessonFrame {
  return {
    fen: START,
    comment,
    san: "e4",
    move: { uci: "e2e4", san: "e4", from: "e2", to: "e4", student },
  };
}

function run(actions: LessonSessionAction[]): LessonSession {
  return actions.reduce(lessonSessionReducer, INITIAL_LESSON_SESSION);
}

describe("lesson session", () => {
  it("resumes Learn at the later of the saved step and the first new move", () => {
    assert.equal(lessonOpenStep("learn", { step: 2, learned: false }, 9, 4), 4);
    assert.equal(lessonOpenStep("learn", { step: 6, learned: false }, 9, 4), 6);
  });

  it("autoplays known student moves and preserves the new questions across modes", () => {
    const frames = [frame(true), frame(false), frame(true), frame(false), frame(true)];
    const state = run([{ type: "open", mode: "learn", step: 0, lastStep: 5, newSteps: new Set([2]) }]);
    assert.equal(lessonWaiting(state, frames[0]), false);
    assert.equal(autoAdvance(state, frames[0]), true);

    const train = lessonSessionReducer(state, { type: "start", mode: "train", lastStep: 5 });
    assert.deepEqual(quizCounter(train, frames), { current: 1, total: 1 });
    const question = { ...train, reachedStep: 2, viewStep: 2 };
    assert.equal(lessonWaiting(question, frames[2]), true);
    assert.equal(autoAdvance(question, frames[2]), false);

    const whole = lessonSessionReducer(train, { type: "start", mode: "train", lastStep: 5, wholeLine: true });
    assert.equal(lessonWaiting(whole, frames[0]), true);
    assert.deepEqual(quizCounter(whole, frames), { current: 1, total: 3 });
  });

  it("opens in Aprender at the saved step and ends in the summary", () => {
    const state = run([{ type: "open", mode: "learn", step: 2, lastStep: 5 }]);
    assert.equal(state.mode, "learn");
    assert.equal(state.reachedStep, 2);
    assert.equal(state.viewStep, 2);
    assert.equal(state.phase, "playing");
    assert.equal(state.mistakes, 0);
    assert.deepEqual(
      guideArrows(state, frame(true)).map((arrow) => [
        arrow.startSquare,
        arrow.endSquare,
        arrow.color,
      ]),
      [["e2", "e4", MARK_HEX.B]],
    );

    const ended = run([{ type: "open", mode: "learn", step: 5, lastStep: 5 }]);
    assert.equal(ended.phase, "summary");
  });

  it("opens Treinar from the start and Aprender at the saved step", () => {
    const learned = { step: 7, learned: true };
    assert.equal(lessonOpenStep("train", learned, 7), 0);
    assert.equal(lessonOpenStep("learn", learned, 7), 7);
    assert.equal(lessonOpenStep("learn", { step: 3, learned: false }, 7), 3);
    assert.equal(lessonOpenStep("learn", { step: 12, learned: false }, 7), 7);
    assert.equal(lessonOpenStep("learn", { step: -2, learned: false }, 7), 0);
    assert.equal(lessonOpenStep("learn", undefined, 7), 0);
  });

  it("advances one frame at a time and stops on the summary", () => {
    let state = run([{ type: "open", mode: "learn", step: 0, lastStep: 2 }]);
    state = lessonSessionReducer(state, { type: "advance", lastStep: 2 });
    assert.equal(state.viewStep, 1);
    assert.equal(state.phase, "playing");
    state = lessonSessionReducer(state, { type: "advance", lastStep: 2 });
    assert.equal(state.viewStep, 2);
    assert.equal(state.phase, "summary");
    state = lessonSessionReducer(state, { type: "advance", lastStep: 2 });
    assert.equal(state.viewStep, 2);
  });

  it("counts a wrong move without moving the board", () => {
    const state = run([
      { type: "open", mode: "learn", step: 1, lastStep: 4 },
      { type: "wrong" },
      { type: "wrong" },
    ]);
    assert.equal(state.mistakes, 2);
    assert.equal(state.viewStep, 1);
    assert.equal(state.reachedStep, 1);
    assert.equal(state.phase, "playing");
  });

  it("summarizes moves played, mistakes and the last comment", () => {
    const frames = [frame(false), frame(true), frame(true, "Last comment")];
    let state = run([
      { type: "open", mode: "learn", step: 0, lastStep: 2 },
      { type: "wrong" },
      { type: "advance", lastStep: 2 },
      { type: "advance", lastStep: 2 },
    ]);
    assert.deepEqual(lessonSummary(state, frames), {
      moves: 2,
      mistakes: 1,
      hints: 0,
      comment: "Last comment",
    });
    state = { ...state, phase: "playing" };
    assert.equal(lessonSummary(state, frames), null);
  });

  it("Refazer restarts Aprender from the first move", () => {
    const state = run([
      { type: "open", mode: "learn", step: 0, lastStep: 2 },
      { type: "wrong" },
      { type: "advance", lastStep: 2 },
      { type: "advance", lastStep: 2 },
      { type: "start", mode: "learn", lastStep: 2 },
    ]);
    assert.deepEqual(state, {
      mode: "learn",
      newSteps: undefined,
      reachedStep: 0,
      viewStep: 0,
      mistakes: 0,
      hintsUsed: 0,
      hintLevel: 0,
      phase: "playing",
    });
  });

  it("Continuar para Revisão restarts the line in Treinar", () => {
    const state = run([
      { type: "open", mode: "learn", step: 2, lastStep: 2 },
      { type: "start", mode: "train", lastStep: 2 },
    ]);
    assert.equal(state.mode, "train");
    assert.equal(state.reachedStep, 0);
    assert.equal(state.viewStep, 0);
    assert.equal(state.phase, "playing");
    assert.deepEqual(guideArrows(state, frame(true)), []);
  });

  it("shows the guide arrow only while the student is waiting", () => {
    const waiting = run([{ type: "open", mode: "learn", step: 0, lastStep: 3 }]);
    assert.equal(lessonWaiting(waiting, frame(true)), true);
    assert.equal(guideArrows(waiting, frame(true)).length, 1);
    assert.deepEqual(guideArrows(waiting, frame(false)), []);

    const browsing = lessonSessionReducer(
      lessonSessionReducer(waiting, { type: "advance", lastStep: 3 }),
      { type: "view", step: 0, lastStep: 3 },
    );
    assert.equal(lessonWaiting(browsing, frame(true)), false);
    assert.deepEqual(guideArrows(browsing, frame(true)), []);

    const training = lessonSessionReducer(waiting, {
      type: "start",
      mode: "train",
      lastStep: 3,
    });
    assert.deepEqual(guideArrows(training, frame(true)), []);

    const finished = run([{ type: "open", mode: "learn", step: 3, lastStep: 3 }]);
    assert.deepEqual(guideArrows(finished, frame(true)), []);
  });

  it("auto-plays opponent frames at the frontier in both modes", () => {
    const frontier = run([{ type: "open", mode: "learn", step: 1, lastStep: 3 }]);
    assert.equal(autoAdvance(frontier, frame(false)), true);
    assert.equal(autoAdvance(frontier, frame(true)), false);

    const browsing = lessonSessionReducer(frontier, {
      type: "view",
      step: 0,
      lastStep: 3,
    });
    assert.equal(autoAdvance(browsing, frame(false)), false);

    const training = lessonSessionReducer(frontier, {
      type: "start",
      mode: "train",
      lastStep: 3,
    });
    assert.equal(autoAdvance(training, frame(false)), true);
    assert.equal(autoAdvance(training, frame(true)), false);
  });

  it("Treinar hint ladder lights the piece, then the arrow, and counts", () => {
    let state = run([{ type: "start", mode: "train", lastStep: 3 }]);
    const target = frame(true);
    assert.deepEqual(hintSquares(state, target), []);
    assert.deepEqual(hintArrows(state, target), []);

    state = lessonSessionReducer(state, { type: "hint" });
    assert.equal(state.hintLevel, 1);
    assert.equal(state.hintsUsed, 1);
    assert.deepEqual(hintSquares(state, target), ["e2"]);
    assert.deepEqual(hintArrows(state, target), []);

    state = lessonSessionReducer(state, { type: "hint" });
    assert.equal(state.hintLevel, 2);
    assert.equal(state.hintsUsed, 2);
    assert.deepEqual(hintSquares(state, target), ["e2"]);
    assert.deepEqual(
      hintArrows(state, target).map((arrow) => [
        arrow.startSquare,
        arrow.endSquare,
        arrow.color,
      ]),
      [["e2", "e4", MARK_HEX.B]],
    );

    // A third press has nothing left to reveal and is not counted.
    state = lessonSessionReducer(state, { type: "hint" });
    assert.equal(state.hintLevel, 2);
    assert.equal(state.hintsUsed, 2);

    // The ladder resets on the student's next move.
    state = lessonSessionReducer(state, { type: "advance", lastStep: 3 });
    assert.equal(state.hintLevel, 0);
    assert.deepEqual(hintSquares(state, target), []);
  });

  it("Treinar has no hints in Aprender, away from the frontier or on the summary", () => {
    const learning = run([{ type: "start", mode: "learn", lastStep: 3 }]);
    assert.deepEqual(
      lessonSessionReducer(learning, { type: "hint" }),
      learning,
    );

    const training = run([{ type: "start", mode: "train", lastStep: 1 }]);
    const browsing = lessonSessionReducer(training, {
      type: "view",
      step: 0,
      lastStep: 1,
    });
    assert.deepEqual(hintSquares(browsing, frame(true)), []);
    assert.deepEqual(hintArrows(browsing, frame(true)), []);

    const summary = run([
      { type: "start", mode: "train", lastStep: 0 },
    ]);
    assert.equal(summary.phase, "summary");
    assert.deepEqual(hintSquares(summary, frame(true)), []);
  });

  it("reveals missed quiz moves without auto-advancing and rotates retries until each is solved", () => {
    const advance = { type: "advance", lastStep: 3 } as const;
    const wrong = { type: "wrong" } as const;
    const frames = [frame(true), frame(false), frame(true), frame(false)];
    const revealed = run([{ type: "start", mode: "train", lastStep: 3 }, wrong]);
    assert.equal(revealed.reachedStep, 0);
    assert.equal(revealed.revealing, true);
    assert.equal(lessonWaiting(revealed, frames[0]), false);
    assert.equal(hintArrows(revealed, frames[0]).length, 1);
    // SIG-1682: a mistake pauses for the student to read and click Continue.
    assert.equal(autoAdvance(revealed, frames[0]), false);

    // Continuing clears revealing, advances to the next step, and queues the missed move.
    const afterContinue = lessonSessionReducer(revealed, advance);
    assert.equal(afterContinue.revealing, false);
    assert.equal(afterContinue.reachedStep, 1);
    assert.deepEqual(afterContinue.retryQueue, [0]);
    assert.equal(autoAdvance(afterContinue, frames[1]), true);

    const retry = [advance, wrong, advance].reduce(lessonSessionReducer, afterContinue);
    assert.equal(retry.phase, "playing");
    assert.equal(retry.reachedStep, 0);
    assert.deepEqual(retry.retryQueue, [0, 2]);
    assert.equal(hintArrows(retry, frames[0]).length, 0);

    const rotated = [wrong, advance].reduce(lessonSessionReducer, retry);
    assert.equal(rotated.reachedStep, 2);
    assert.deepEqual(rotated.retryQueue, [2, 0]);
    const next = lessonSessionReducer(rotated, advance);
    assert.equal(next.reachedStep, 0);
    assert.equal(next.phase, "playing");
    const finished = lessonSessionReducer(next, advance);
    assert.equal(finished.reachedStep, 3);
    assert.equal(finished.phase, "summary");
    assert.deepEqual(finished.retryQueue, []);
  });

  it("grades first attempts, including hints, even after a correct retry or browsing", () => {
    const advance = { type: "advance", lastStep: 5 } as const;
    const frames = [frame(true), frame(false), frame(true), frame(false), frame(true), frame(false)];
    const finished = run([
      { type: "start", mode: "train", lastStep: 5 },
      { type: "wrong" }, advance, advance,
      { type: "hint" },
      { type: "view", step: 0, lastStep: 5 },
      { type: "view", step: 2, lastStep: 5 },
      advance, advance, advance,
      { type: "wrong" }, advance, advance,
    ]);
    assert.equal(finished.phase, "summary");
    assert.equal(finished.mistakes, 2);
    assert.deepEqual(finished.againByStep, { 0: 1, 2: 1 });
    assert.deepEqual(quizResults(finished, frames), { rightFirstTime: 1, neededRetry: 2 });
  });

  it("numbers only student questions and keeps their numbers on retry", () => {
    const frames = [frame(false), frame(true), frame(false), frame(true), frame(false)];
    let state = run([{ type: "start", mode: "train", lastStep: 4 }]);
    const advance = { type: "advance", lastStep: 4 } as const;
    assert.deepEqual(quizCounter(state, frames), { current: 1, total: 2 });
    state = [advance, { type: "wrong" } as const, advance, advance].reduce(lessonSessionReducer, state);
    assert.deepEqual(quizCounter(state, frames), { current: 2, total: 2 });
    state = lessonSessionReducer(state, advance);
    assert.deepEqual(quizCounter(state, frames), { current: 1, total: 2 });
  });

  it("shows the author's comment of the move about to be played", () => {
    const frames = [frame(true, "Opening"), frame(false, "Clear the d-pawn")];
    assert.equal(guideComment(frames, 0), "Clear the d-pawn");
    assert.equal(guideComment(frames, 1), "");
  });

  // SIG-1792: immediate retry spends wrong attempts in place. The first
  // miss marks the mistake and the again/scheduling flag exactly once; the
  // answer is revealed only when the attempt limit is spent, and a correct
  // retry still schedules (againByStep) like a first-attempt miss.
  it("immediate retry keeps the student on the position until the attempt limit, then reveals", () => {
    const wrong = { type: "wrong", immediateRetry: true, maxAttempts: 3 } as const;
    let state = run([{ type: "start", mode: "train", lastStep: 3 }, wrong]);
    assert.equal(state.revealing, false);
    assert.equal(state.reachedStep, 0);
    assert.equal(state.mistakes, 1);
    assert.deepEqual(state.againByStep, { 0: 1 });
    assert.equal(state.attemptsAtStep, 1);

    state = lessonSessionReducer(state, wrong);
    assert.equal(state.revealing, false);
    // Later attempts at the same presentation are not new mistakes.
    assert.equal(state.mistakes, 1);
    assert.equal(state.attemptsAtStep, 2);

    state = lessonSessionReducer(state, wrong);
    assert.equal(state.revealing, true);
    assert.equal(state.mistakes, 1);
    assert.deepEqual(state.againByStep, { 0: 1 });
  });

  it("immediate retry: a correct retry advances, resets attempts and keeps the first-miss scheduling", () => {
    const wrong = { type: "wrong", immediateRetry: true, maxAttempts: 5 } as const;
    const advance = { type: "advance", lastStep: 3 } as const;
    const frames = [frame(true), frame(false), frame(true), frame(false)];
    let state = run([{ type: "start", mode: "train", lastStep: 3 }, wrong, wrong]);
    assert.equal(state.mistakes, 1);
    state = lessonSessionReducer(state, advance);
    assert.equal(state.reachedStep, 1);
    assert.equal(state.attemptsAtStep, undefined);
    assert.deepEqual(state.againByStep, { 0: 1 });
    assert.deepEqual(quizResults(state, frames), { rightFirstTime: 1, neededRetry: 1 });
  });

  it("immediate retry with one attempt, or off, reveals on the first miss exactly as before", () => {
    const oneAttempt = run([
      { type: "start", mode: "train", lastStep: 3 },
      { type: "wrong", immediateRetry: true, maxAttempts: 1 },
    ]);
    assert.equal(oneAttempt.revealing, true);

    const off = run([
      { type: "start", mode: "train", lastStep: 3 },
      { type: "wrong", immediateRetry: false, maxAttempts: 5 },
    ]);
    assert.equal(off.revealing, true);
    assert.equal(off.mistakes, 1);

    // The legacy bare action (existing callers/tests) also reveals at once.
    const bare = run([{ type: "start", mode: "train", lastStep: 3 }, { type: "wrong" }]);
    assert.equal(bare.revealing, true);
  });

  it("immediate retry never reveals in Learn, where wrong moves keep counting as before", () => {
    const state = run([
      { type: "start", mode: "learn", lastStep: 3 },
      { type: "wrong", immediateRetry: true, maxAttempts: 1 },
      { type: "wrong", immediateRetry: true, maxAttempts: 1 },
    ]);
    assert.equal(state.revealing, false);
    assert.equal(state.mistakes, 2);
  });

  it("guided arrows follow the per-mode preferences and never guide a pending Test question", () => {
    const learning = run([{ type: "start", mode: "learn", lastStep: 3 }]);
    assert.equal(guideArrows(learning, frame(true)).length, 1);
    assert.deepEqual(guideArrows(learning, frame(true), { guidedWhileLearning: false }), []);

    const training = run([{ type: "start", mode: "train", lastStep: 3 }]);
    assert.deepEqual(guideArrows(training, frame(true)), []);
    assert.equal(
      guideArrows(training, frame(true), { guidedWhileReviewing: true }).length,
      1,
    );
    // A Test chapter's pending question gets no arrow even when reviewing
    // guidance is on — it would leak the answer.
    assert.deepEqual(
      guideArrows(training, frame(true), { guidedWhileReviewing: true, testChapter: true }),
      [],
    );
    assert.deepEqual(
      guideArrows(learning, frame(true), { guidedWhileLearning: true, testChapter: true }),
      [],
    );
  });

  it("browsing never goes past the reached frame or before the start", () => {
    const state = run([
      { type: "open", mode: "learn", step: 1, lastStep: 3 },
      { type: "view", step: 9, lastStep: 3 },
    ]);
    assert.equal(state.viewStep, 1);
    const start = lessonSessionReducer(state, { type: "view", step: -4, lastStep: 3 });
    assert.equal(start.viewStep, 0);
  });
});
