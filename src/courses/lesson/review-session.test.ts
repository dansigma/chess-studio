// SIG-1640: the review session asks due moves, grades the first attempt and
// brings missed moves back at the end.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { DueMove } from "../review-queue.ts";
import {
  lineResults,
  reviewResultText,
  reviewSessionReducer,
  startReviewSession,
  type ReviewSessionAction,
  type ReviewSessionState,
} from "./review-session.ts";

function move(key: string, order: number, variationId = "a"): DueMove {
  return {
    key,
    variationId,
    variationTitle: variationId.toUpperCase(),
    chapterId: "ch",
    chapterTitle: "Chapter",
    frames: [],
    step: order,
    dueAt: "2026-01-01T00:00:00Z",
    order,
  };
}

const MOVES = [move("m1", 0), move("m2", 1), move("m3", 2, "b")];

function run(actions: ReviewSessionAction[], from = startReviewSession(MOVES)): ReviewSessionState {
  return actions.reduce(reviewSessionReducer, from);
}
const keys = (state: ReviewSessionState) => state.queue.map((item) => `${item.move.key}${item.retry ? "*" : ""}`);

describe("review session", () => {
  it("walks the queue and ends in the summary after the last right answer", () => {
    let state = run([{ type: "answer", correct: true }]);
    assert.equal(state.index, 1);
    assert.equal(state.phase, "playing");
    state = run([{ type: "answer", correct: true }, { type: "answer", correct: true }], state);
    assert.equal(state.phase, "summary");
    assert.equal(state.resolved, 3);
    assert.deepEqual(state.outcomes.map((outcome) => outcome.mistakes), [0, 0, 0]);
  });

  it("brings a missed move back at the end and grades only the first attempt", () => {
    let state = run([{ type: "answer", correct: false }]);
    assert.deepEqual(keys(state), ["m1", "m2", "m3", "m1*"]);
    assert.equal(state.resolved, 0);
    state = run([{ type: "answer", correct: true }, { type: "answer", correct: true }], state);
    assert.equal(state.phase, "playing");
    assert.equal(state.queue[state.index].move.key, "m1");
    // Missed again on the retry: it goes to the end once more, still one mistake in the outcomes.
    state = run([{ type: "answer", correct: false }], state);
    assert.deepEqual(keys(state).slice(-2), ["m1*", "m1*"]);
    state = run([{ type: "answer", correct: true }], state);
    assert.equal(state.phase, "summary");
    assert.deepEqual(state.outcomes.map((outcome) => [outcome.move.key, outcome.mistakes]), [["m1", 1], ["m2", 0], ["m3", 0]]);
    assert.equal(state.resolved, 3);
    assert.equal(state.total, 3);
  });

  it("reorders only the moves not asked yet and keeps retries last", () => {
    let state = run([{ type: "answer", correct: false }]);
    state = run([{ type: "reorder", order: "random", random: () => 0 }], state);
    assert.equal(state.queue[0].move.key, "m1");
    assert.equal(state.queue.at(-1)?.move.key, "m1");
    assert.equal(state.queue.at(-1)?.retry, true);
    assert.deepEqual(keys(state).slice(1, 3).sort(), ["m2", "m3"]);
    state = run([{ type: "reorder", order: "learned" }], state);
    assert.deepEqual(keys(state), ["m1", "m2", "m3", "m1*"]);
  });

  it("an empty queue starts in the summary and ignores answers", () => {
    const state = startReviewSession([]);
    assert.equal(state.phase, "summary");
    assert.equal(reviewSessionReducer(state, { type: "answer", correct: true }), state);
  });

  it("summarises the outcomes per line", () => {
    const state = run([
      { type: "answer", correct: false },
      { type: "answer", correct: true },
      { type: "answer", correct: false },
    ]);
    assert.deepEqual(
      lineResults(state.outcomes, (id) => `due-${id}`).map((row) => [row.variationId, row.moves, row.mistakes, row.dueAt]),
      [["a", 2, 1, "due-a"], ["b", 1, 1, "due-b"]],
    );
  });

  it("words the result", () => {
    assert.equal(reviewResultText("en", 0), "No mistakes");
    assert.equal(reviewResultText("en", 1), "1 mistake");
    assert.equal(reviewResultText("pt-br", 2), "2 erros");
  });
});
