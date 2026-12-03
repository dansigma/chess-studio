import assert from "node:assert/strict";
import test from "node:test";
import { exportPgn, importPgn } from "@/src/chess/pgn";
import { getFenAt, getNodeAt, setNodeCommentBefore } from "@/src/chess/tree";
import { findPositionInCourse, isAcceptedAlternative } from "./line-editor";

test("PGN keeps key moves, both comments and student alternatives on their nodes", () => {
  const { tree, headers } = importPgn(
    "{Root} 1. e4 $1 {After [%key 1] [%cal Ge2e4]} (1. d4 {[%key 1]}) e5 (1... c5) 2. Nf3",
  );
  const first = setNodeCommentBefore(tree, [0], "Começo } [with brackets]");
  const annotated = setNodeCommentBefore(first, [0, 0], "Before Black's move");
  const saved = exportPgn(annotated, headers);
  const loaded = importPgn(saved).tree;
  assert.equal(loaded.startComment, "Root");
  const e4 = getNodeAt(loaded, [0]);
  assert.equal(e4?.keyMove, true);
  assert.equal(e4.commentBefore, "Começo } [with brackets]");
  assert.equal(e4.comment, "After");
  assert.deepEqual(e4.nags, [1]);
  assert.equal(e4.marks?.arrows.length, 1);
  assert.equal(getNodeAt(loaded, [0, 0])?.commentBefore, "Before Black's move");
  assert.equal(getNodeAt(loaded, [1])?.keyMove, true);
  assert.equal(getNodeAt(loaded, [0, 0])?.keyMove, undefined);
  assert.ok(isAcceptedAlternative(loaded, [1], "white"));
  assert.ok(!isAcceptedAlternative(loaded, [0, 1], "white"));
  assert.ok(isAcceptedAlternative(loaded, [0, 1], "black"));
});

test("position search checks all chapters and sidelines, excludes the current line and ignores move counters", () => {
  const pgn = "1. Nf3 Nf6 2. Ng1 Ng8 3. d4";
  const fen = getFenAt(importPgn(pgn).tree, [0, 0, 0, 0, 0]);
  const matches = findPositionInCourse([
    { id: "c1", title: "First", variations: [{ id: "current", title: "Current", pgn }] },
    { id: "c2", title: "Second", variations: [
      { id: "match", title: "Match", pgn: "1. e4 (1. d4) e5" },
      { id: "miss", title: "Miss", pgn: "1. e4" },
      { id: "empty", title: "", pgn: "" },
    ] },
  ], "current", fen);
  assert.deepEqual(matches.map(({ line, path }) => [line.id, path]), [["match", [1]]]);
});
