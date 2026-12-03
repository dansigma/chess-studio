import assert from "node:assert/strict";
import test from "node:test";
import { MISSED_MOVE_MIN_STUDENTS, missedMoveLabels, visibleMissedMoves } from "./missed-moves.ts";
import { COMMENT_MAX_LENGTH, cleanCommentBody, commentWho } from "./comments.ts";

test("the privacy threshold is three students", () => {
  assert.equal(MISSED_MOVE_MIN_STUDENTS, 3);
});

test("moves below the threshold, without mistakes or outside the line are hidden", () => {
  const labels = { a: "Bxb1", b: "Nf3", c: "e4" };
  const rows = [
    { move_key: "a", students: 5, mistakes: 22 },
    { move_key: "b", students: 2, mistakes: 40 },
    { move_key: "c", students: 3, mistakes: 0 },
    { move_key: "zz", students: 9, mistakes: 99 },
    { move_key: "c", students: 3, mistakes: 7 },
  ];
  assert.deepEqual(visibleMissedMoves(rows, labels), [
    { key: "a", san: "Bxb1", mistakes: 22 },
    { key: "c", san: "e4", mistakes: 7 },
  ]);
});

test("the list is sorted by count and shows at most five moves", () => {
  const labels = Object.fromEntries("abcdefg".split("").map((key) => [key, `M${key}`]));
  const rows = "abcdefg".split("").map((key, i) => ({ move_key: key, students: 4, mistakes: i + 1 }));
  const view = visibleMissedMoves(rows, labels);
  assert.equal(view.length, 5);
  assert.deepEqual(view.map((move) => move.key), ["g", "f", "e", "d", "c"]);
});

test("labels map the student's moves of a line to SAN", () => {
  const labels = missedMoveLabels("1. e4 e5 2. Nf3 Nc6 *", "white");
  assert.deepEqual(Object.values(labels), ["e4", "Nf3"]);
  assert.deepEqual({ ...missedMoveLabels("", "white") }, {});
});

test("comments are trimmed and bounded; only authors are highlighted", () => {
  assert.equal(cleanCommentBody("  hi  "), "hi");
  assert.equal(cleanCommentBody("   "), null);
  assert.equal(cleanCommentBody("x".repeat(COMMENT_MAX_LENGTH + 1)), null);
  assert.equal(commentWho({ mine: false, isAuthor: true }), "author");
  assert.equal(commentWho({ mine: true, isAuthor: false }), "me");
  assert.equal(commentWho({ mine: false, isAuthor: false }), "student");
});
