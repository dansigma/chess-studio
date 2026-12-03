import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { purgeTrash, parseTrash, restoreTrashItem, trashChapter, trashLines } from "./trash.ts";
import type { CourseChapter } from "./types.ts";

const NOW = new Date("2026-12-03T12:00:00Z");
const chapters = (): CourseChapter[] => [
  { id: "c1", title: "One", variations: [
    { id: "a", title: "A", pgn: "1. e4 e5" },
    { id: "b", title: "B", pgn: "1. d4 d5" },
    { id: "c", title: "C", pgn: "1. c4 e5" },
  ] },
  { id: "c2", title: "Two", variations: [] },
];

describe("course trash", () => {
  it("moves lines to the trash and restores them at their old position", () => {
    const deleted = trashLines(chapters(), [], "c1", ["a", "c"], NOW);
    assert.deepEqual(deleted.chapters[0].variations.map((line) => line.id), ["b"]);
    assert.equal(deleted.trash.length, 2);
    const restored = restoreTrashItem(deleted.chapters, deleted.trash, "a");
    assert.deepEqual(restored.chapters[0].variations.map((line) => line.id), ["a", "b"]);
    assert.equal(restored.trash.length, 1);
  });

  it("restores a line into a recreated chapter when its chapter was deleted", () => {
    const one = trashLines(chapters(), [], "c1", ["b"], NOW);
    const two = trashChapter(one.chapters, one.trash, "c1", NOW);
    const back = restoreTrashItem(two.chapters, two.trash, "b");
    assert.equal(back.chapters.at(-1)?.title, "One");
    assert.deepEqual(back.chapters.at(-1)?.variations.map((line) => line.id), ["b"]);
  });

  it("restores a deleted chapter at its old index", () => {
    const deleted = trashChapter(chapters(), [], "c1", NOW);
    assert.deepEqual(deleted.chapters.map((chapter) => chapter.id), ["c2"]);
    const back = restoreTrashItem(deleted.chapters, deleted.trash, "c1");
    assert.deepEqual(back.chapters.map((chapter) => chapter.id), ["c1", "c2"]);
    assert.equal(back.trash.length, 0);
  });

  it("does not keep blank lines", () => {
    const blank: CourseChapter[] = [{ id: "c", title: "", variations: [{ id: "x", title: "", pgn: "" }] }];
    const result = trashLines(blank, [], "c", ["x"], NOW);
    assert.equal(result.trash.length, 0);
    assert.equal(result.chapters[0].variations.length, 0);
  });

  it("purges items older than 30 days", () => {
    const fresh = trashChapter(chapters(), [], "c1", new Date("2026-11-10T00:00:00Z")).trash;
    const stale = trashChapter(chapters(), [], "c1", new Date("2026-10-01T00:00:00Z")).trash;
    assert.equal(purgeTrash([...fresh, ...stale], NOW).length, 1);
  });

  it("round-trips through JSON and skips malformed entries", () => {
    const deleted = trashLines(chapters(), [], "c1", ["a"], NOW).trash;
    const parsed = parseTrash(JSON.parse(JSON.stringify([...deleted, { kind: "line" }, 5, null])));
    assert.deepEqual(parsed, deleted);
  });
});
