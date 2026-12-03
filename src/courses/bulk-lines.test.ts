import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { duplicateLines, moveLinesToChapter, sortLines } from "./bulk-lines.ts";
import type { CourseChapter } from "./types.ts";

const lines = Array.from({ length: 20 }, (_, i) => ({ id: `l${i}`, title: `Line ${i}`, pgn: "1. e4 e5" }));
const chapters = (): CourseChapter[] => [
  { id: "c1", title: "One", variations: lines },
  { id: "c2", title: "Two", variations: [{ id: "z", title: "Z", pgn: "1. d4 d5" }] },
];

describe("bulk line operations", () => {
  it("moves 20 lines to a new chapter in one action", () => {
    const next = moveLinesToChapter(chapters(), "c1", lines.map((line) => line.id), { newChapterId: "n", newChapterTitle: "New" });
    assert.equal(next[0].variations.length, 0);
    assert.equal(next.at(-1)?.id, "n");
    assert.deepEqual(next.at(-1)?.variations.map((line) => line.id), lines.map((line) => line.id));
  });

  it("moves lines to the end of another chapter and ignores bad targets", () => {
    const next = moveLinesToChapter(chapters(), "c1", ["l3", "l1"], { chapterId: "c2" });
    assert.deepEqual(next[1].variations.map((line) => line.id), ["z", "l1", "l3"]);
    assert.equal(next[0].variations.length, 18);
    const original = chapters();
    assert.equal(moveLinesToChapter(original, "c1", ["l1"], { chapterId: "c1" }), original);
    assert.equal(moveLinesToChapter(original, "c1", ["l1"], { chapterId: "nope" }), original);
  });

  it("duplicates the chosen lines after the last one with fresh ids", () => {
    const next = duplicateLines(chapters()[0], ["l0", "l1"]);
    assert.equal(next.variations.length, 22);
    assert.deepEqual(next.variations.slice(0, 2).map((line) => line.id), ["l0", "l1"]);
    assert.equal(next.variations[2].title, "Line 0");
    assert.notEqual(next.variations[2].id, "l0");
  });

  it("sorts by name, length and first move", () => {
    const set = [
      { id: "1", title: "b", pgn: "1. e4 e5 2. Nf3 Nc6" },
      { id: "2", title: "a10", pgn: "1. d4 d5" },
      { id: "3", title: "a2", pgn: "1. c4 e5 2. Nc3 Nf6 3. g3" },
    ];
    assert.deepEqual(sortLines(set, "name").map((line) => line.id), ["3", "2", "1"]);
    assert.deepEqual(sortLines(set, "length").map((line) => line.id), ["3", "1", "2"]);
    assert.deepEqual(sortLines(set, "firstMove").map((line) => line.id), ["3", "2", "1"]);
  });
});
