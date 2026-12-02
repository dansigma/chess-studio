import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { exportPgn, importPgn } from "@/src/chess/pgn";
import { flattenMainLine } from "@/src/chess/tree";
import { variationsFromChapterPgn, type ChapterPgnOptions } from "./chapter-pgn.ts";

const OPTIONS: ChapterPgnOptions = {
  color: "white",
  split: true,
  titleFormat: "moves",
  mainLast: false,
  allowDuplicates: false,
};

const TREE = `[Event "Opening study"]
[White "Alice"]
[Black "Bob"]

{Introduction} 1. e4 {Shared [%cal Ge2e4]} (1. d4 {Student choice} d5 (1... Nf6))
e5 {Main} ({Sicilian intro} 1... c5 {Sicilian [%csl Rc5]} 2. Nf3 (2. Nc3 {Student choice}) d6
(2... Nc6 {Classical})) 2. Nf3 Nc6 *`;

function mainMoves(pgn: string) {
  return flattenMainLine(importPgn(pgn).tree).map((move) => move.san).join(" ");
}

describe("chapter PGN upload", () => {
  it("splits nested opponent sidelines and preserves full student alternative subtrees and annotations", () => {
    const { lines, warnings, suggested } = variationsFromChapterPgn(TREE, OPTIONS);
    assert.deepEqual(lines.map((line) => mainMoves(line.toPgn())), [
      "e4 e5 Nf3 Nc6",
      "e4 c5 Nf3 d6",
      "e4 c5 Nf3 Nc6",
    ]);
    assert.deepEqual(warnings, []);
    assert.equal(suggested, "Opening study");
    for (const line of lines) {
      const { tree } = importPgn(line.toPgn());
      assert.equal(tree.startComment, "Introduction");
      assert.equal(tree.children[0].comment, "Shared");
      assert.equal(tree.children[0].marks?.arrows.length, 1);
      assert.equal(tree.children[1].comment, "Student choice");
      assert.deepEqual(tree.children[1].children.map((move) => move.san), ["d5", "Nf6"]);
      assert.equal(tree.children[0].children.length, 1);
    }
    const sicilian = importPgn(lines[2].toPgn()).tree.children[0].children[0];
    assert.match(sicilian.comment ?? "", /Sicilian intro.*Sicilian/);
    assert.equal(sicilian.marks?.squares.length, 1);
    assert.equal(sicilian.children[1].comment, "Student choice");
    assert.equal(sicilian.children[0].children[0].comment, "Classical");
  });

  it("accepts Studio-exported PGN and uses the starting FEN to identify the student turn", () => {
    const { tree, headers } = importPgn(`[SetUp "1"]
[FEN "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 7"]

7... e5 (7... c5 {Alternative}) 8. Nf3 (8. Bc4) *`);
    const { lines } = variationsFromChapterPgn(exportPgn(tree, headers), { ...OPTIONS, color: "black" });
    assert.deepEqual(lines.map((line) => mainMoves(line.toPgn())), ["e5 Nf3", "e5 Bc4"]);
    assert.equal(lines[1].title, "8.Bc4");
    assert.equal(importPgn(lines[1].toPgn()).tree.children[1].comment, "Alternative");
  });

  it("uses branch moves, headers or the first comment for titles, with the main line optionally last", () => {
    const result = variationsFromChapterPgn(TREE, { ...OPTIONS, mainLast: true });
    assert.deepEqual(result.lines.map((line) => line.title), ["1...c5 2.Nf3 d6", "1...c5 2.Nf3 Nc6", "1.e4 e5 2.Nf3"]);
    assert.equal(variationsFromChapterPgn(TREE, { ...OPTIONS, titleFormat: "headers" }).lines[0].title, "Alice vs Bob");
    assert.equal(variationsFromChapterPgn(TREE, { ...OPTIONS, titleFormat: "comment" }).lines[0].title, "Introduction");
    assert.equal(variationsFromChapterPgn('[Event "Study"]\n\n1. e4 {First move comment} *', {
      ...OPTIONS, titleFormat: "comment",
    }).lines[0].title, "First move comment");
    assert.equal(variationsFromChapterPgn('[Event "Study"]\n\n1. e4 *', {
      ...OPTIONS, titleFormat: "comment",
    }).lines[0].title, "Study");
  });

  it("keeps the original tree when splitting is off", () => {
    const { lines } = variationsFromChapterPgn(TREE, { ...OPTIONS, split: false });
    assert.equal(lines.length, 1);
    assert.equal(lines[0].toPgn(), TREE);
  });

  it("skips duplicate move sequences within the tree, between games and against existing chapter lines", () => {
    const pgn = '1. e4 e5 (1... e5 {Duplicate branch}) (1... c5) *\n\n[Event "Second"]\n\n1. e4 e5 *';
    const existing = [{ id: "existing", title: "Sicilian", pgn: "1. e4 c5" }];
    const result = variationsFromChapterPgn(pgn, { ...OPTIONS, mainLast: true }, existing);
    assert.equal(result.duplicates, 3);
    assert.deepEqual(result.lines.map((line) => mainMoves(line.toPgn())), ["e4 e5"]);
    const allowed = variationsFromChapterPgn(pgn, { ...OPTIONS, allowDuplicates: true }, existing);
    assert.equal(allowed.duplicates, 0);
    assert.equal(allowed.lines.length, 4);
  });

  it("keeps identical moves from different starting positions", () => {
    const pgn = `1. e4 *

[SetUp "1"]
[FEN "rnbqkbnr/pppp1ppp/8/4p3/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 2"]

2. e4 *`;
    assert.equal(variationsFromChapterPgn(pgn, OPTIONS).lines.length, 2);
  });
});
