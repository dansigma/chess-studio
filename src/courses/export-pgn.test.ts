import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { importPgn } from "@/src/chess/pgn";
import { chapterPgnText, coursePgnText, pgnFileName } from "./export-pgn.ts";
import { variationsFromChapterPgn, type ChapterPgnOptions } from "./chapter-pgn.ts";
import type { CourseChapter } from "./types.ts";

const OPTIONS: ChapterPgnOptions = { color: "white", split: false, titleFormat: "headers", mainLast: false, allowDuplicates: true };

const chapter: CourseChapter = {
  id: "c1",
  title: "Italian",
  variations: [
    { id: "a", title: "Giuoco Piano", pgn: "{Intro} 1. e4 e5 {Open game} 2. Nf3 (2. f4 {Gambit}) 2... Nc6 3. Bc4 {[%cal Gc4f7] Key idea} *" },
    { id: "b", title: "Two Knights", pgn: "1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 *" },
  ],
};

describe("PGN export", () => {
  it("round-trips lines, titles and comments through the importer", () => {
    const text = chapterPgnText(chapter);
    const preview = variationsFromChapterPgn(text, OPTIONS);
    assert.deepEqual(preview.lines.map((line) => line.title), ["Giuoco Piano", "Two Knights"]);
    assert.equal(preview.suggested, "Italian");
    const first = importPgn(preview.lines[0].toPgn()).tree;
    assert.equal(first.startComment, "Intro");
    assert.equal(first.children[0].children[0].comment, "Open game");
    const nf3 = first.children[0].children[0].children[0];
    assert.equal(nf3.san, "Nf3");
    assert.equal(first.children[0].children[0].children.length, 2);
    assert.match(preview.lines[0].toPgn(), /Gambit/);
    assert.match(preview.lines[0].toPgn(), /Key idea/);
    assert.match(preview.lines[0].toPgn(), /%cal/);
  });

  it("exports a whole course, one game per line", () => {
    const text = coursePgnText({ chapters: [chapter, { id: "c2", title: "Empty", variations: [] }] });
    assert.equal(variationsFromChapterPgn(text, OPTIONS).lines.length, 2);
  });

  it("builds a safe file name", () => {
    assert.equal(pgnFileName("Abertura Italiana!", "Capítulo 1"), "abertura-italiana-capitulo-1.pgn");
    assert.equal(pgnFileName(""), "course.pgn");
  });
});
