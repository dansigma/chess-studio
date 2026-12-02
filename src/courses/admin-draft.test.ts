import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { appendChapterPgn, previewChapterPgn, type ChapterPgnUpdate } from "./admin-draft.ts";
import { normalizeChapters } from "./draft.ts";
import type { ChapterPgnOptions } from "./chapter-pgn.ts";
import type { CourseChapter } from "./types.ts";

const FILE = `[Event "Jobava London"]
[White "White"]
[Black "1...d5"]

{The bishop comes out early.} 1. d4 d5 2. Nc3

[Event "Jobava London"]
[Chapter "2...Nf6"]

{Black develops the knight.} 1. d4 Nf6 2. Nc3 d5
`;

function chapter(id: string, lines: number, title = "Chapter"): CourseChapter {
  return {
    id,
    title,
    variations: Array.from({ length: lines }, (_, index) => ({ id: `${id}-${index}`, title: "", pgn: "" })),
  };
}

const OPTIONS: ChapterPgnOptions = {
  color: "black", split: true, titleFormat: "headers", mainLast: false, allowDuplicates: false,
};

describe("previewChapterPgn", () => {
  it("returns the parsed lines and the suggested chapter title", () => {
    const result = previewChapterPgn(FILE, chapter("c1", 0, ""), OPTIONS);
    assert.ok(result && "lines" in result);
    assert.equal(result.lines.length, 2);
    assert.equal(result.suggested, "Jobava London");
    assert.deepEqual(result.warnings, []);
  });

  it("passes the import warnings through", () => {
    const result = previewChapterPgn(
      '[Event "Bad"]\n[Chapter "Main"]\n\n1. e4 e5 2. e5 *\n',
      chapter("c1", 0, ""),
      OPTIONS,
    );
    assert.ok(result && "lines" in result);
    assert.equal(result.warnings.length, 1);
    assert.deepEqual(result.warnings[0], { lineId: result.lines[0].id, title: "Main", warning: { kind: "illegalMove", move: "e5" } });
  });

  it("rejects a file larger than one million characters", () => {
    const result = previewChapterPgn("x".repeat(1_000_001), chapter("c1", 0), OPTIONS);
    assert.deepEqual(result, { error: { key: "course.admin.error.pgnTooLarge" } });
  });

  it("rejects a file with no playable lines", () => {
    const result = previewChapterPgn("[Event \"Empty\"]\n\n*", chapter("c1", 0), OPTIONS);
    assert.deepEqual(result, { error: { key: "course.admin.error.pgnNoLines" } });
  });

  it("previews all candidates even when they cannot all fit", () => {
    const result = previewChapterPgn(FILE, chapter("c1", 199), OPTIONS);
    assert.ok("lines" in result);
    assert.equal(result.lines.length, 2);
  });
});

describe("chapter line cap", () => {
  it("allows 200 lines and rejects the 201st", () => {
    const draft = chapter("c1", 201);
    for (const line of draft.variations) line.pgn = "1. e4 *";
    assert.deepEqual(normalizeChapters([draft]), { error: { key: "course.admin.error.tooManyLines" } });
    draft.variations.pop();
    const result = normalizeChapters([draft]);
    assert.ok("chapters" in result);
    assert.equal(result.chapters[0].variations.length, 200);
  });
});

describe("appendChapterPgn", () => {
  const update: ChapterPgnUpdate = {
    lines: [{ id: "v1", title: "1...d5", pgn: "1. d4 d5" }],
    suggested: "Jobava London",
    warnings: [],
  };

  it("appends the lines and adopts the suggested title when the chapter is untitled", () => {
    const next = appendChapterPgn([chapter("c1", 0, "  ")], "c1", update);
    assert.equal(next[0]?.title, "Jobava London");
    assert.equal(next[0]?.variations.length, 1);
    assert.equal(next[0]?.variations[0]?.id, "v1");
  });

  it("keeps an existing chapter title", () => {
    const next = appendChapterPgn([chapter("c1", 0, "Caro-Kann")], "c1", update);
    assert.equal(next[0]?.title, "Caro-Kann");
  });

  it("leaves other chapters untouched", () => {
    const next = appendChapterPgn([chapter("c1", 0), chapter("c2", 1)], "c2", update);
    assert.equal(next[0]?.variations.length, 0);
    assert.equal(next[1]?.variations.length, 2);
  });
});
