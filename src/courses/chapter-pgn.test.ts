import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { exportPgn, importPgn } from "@/src/chess/pgn";
import { flattenMainLine } from "@/src/chess/tree";
import { MAX_IMPORT_LINES, variationTitleFromHeaders, variationsFromChapterPgn, type ChapterPgnOptions } from "./chapter-pgn.ts";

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
  it("stops at the import ceiling on a combinatorial tree", () => {
    // White shuffles a knight; Black answers with either knight at every
    // move, so 10 moves give 2^10 = 1024 opponent branches.
    const DEPTH = 10;
    const blackMoves = (g: boolean, b: boolean): [string, boolean, boolean][] => [
      [g ? "Ng8" : "Nf6", !g, b],
      [b ? "Nb8" : "Nc6", g, !b],
    ];
    const line = (ply: number, g: boolean, b: boolean): string => {
      if (ply === DEPTH) return "";
      const n = ply + 1;
      const white = `${n}. ${ply % 2 === 0 ? "Nf3" : "Ng1"}`;
      const [[main, mg, mb], [alt, ag, ab]] = blackMoves(g, b);
      return `${white} ${main} (${n}... ${alt} ${line(ply + 1, ag, ab)}) ${line(ply + 1, mg, mb)}`;
    };
    const { truncated, lines } = variationsFromChapterPgn(`${line(0, false, false)} *`, OPTIONS);
    assert.equal(lines.length, MAX_IMPORT_LINES);
    assert.equal(truncated, true);
  });

  it("keeps a comment before the first move of the line before that move", () => {
    const { lines } = variationsFromChapterPgn("{Opening note} 1. e4 e5 (1... c5) 2. Nf3 *", OPTIONS);
    for (const line of lines) {
      assert.equal(importPgn(line.toPgn()).tree.startComment, "Opening note");
    }
  });

  // SIG-1719: Lichess study exports name the study (`StudyName`) and each
  // chapter (`ChapterName`); some tools spell the study tag `Study`. The
  // per-game `ChapterName` names the line, the shared study tag suggests
  // the chapter title when the chapter names differ per game.
  it("names lines from ChapterName and the chapter from the shared StudyName", () => {
    const pgn = `[Event "A Siciliana Alapin"]
[StudyName "Alapin Cap.1"]
[ChapterName "Estudo 1: Linhas com 4...d5"]

1. e4 c5 2. c3 d5 *

[Event "A Siciliana Alapin"]
[StudyName "Alapin Cap.1"]
[ChapterName "Estudo 2: Linhas com 4...Nf6"]

1. e4 c5 2. c3 Nf6 *`;
    const { lines, suggested } = variationsFromChapterPgn(pgn, { ...OPTIONS, split: false, titleFormat: "headers", allowDuplicates: true });
    assert.deepEqual(lines.map((line) => line.title), [
      "Estudo 1: Linhas com 4...d5",
      "Estudo 2: Linhas com 4...Nf6",
    ]);
    assert.equal(suggested, "Alapin Cap.1");
  });

  it("names the chapter from a shared ChapterName and accepts the literal Study tag", () => {
    const single = variationsFromChapterPgn(
      '[StudyName "A Siciliana Alapin"]\n[ChapterName "Alapin Cap.1"]\n\n1. e4 c5 2. c3 *',
      { ...OPTIONS, split: false, titleFormat: "headers" },
    );
    assert.equal(single.lines[0].title, "Alapin Cap.1");
    assert.equal(single.suggested, "Alapin Cap.1");

    const literal = variationsFromChapterPgn(
      '[Study "Alapin Cap.2"]\n[White "?"]\n[Black "?"]\n\n1. e4 c5 2. c3 *',
      { ...OPTIONS, split: false, titleFormat: "headers" },
    );
    assert.equal(literal.lines[0].title, "Alapin Cap.2");
    assert.equal(literal.suggested, "Alapin Cap.2");
  });

  // SIG-1719 (real Alapin data): the Study tag repeats the chapter name
  // before " / " and varies per line after it, so the full value names each
  // line while the shared first segment names the suggested chapter.
  it("names lines from the full Study value and the chapter from its shared prefix", () => {
    const pgn = `[Event "A Siciliana Alapin"]
[White "White"]
[Black "Black"]
[Study "Alapin Cap.1 / Estudo 1: Linhas com 4...d5"]

1. e4 c5 2. c3 d5 *

[Event "A Siciliana Alapin"]
[White "White"]
[Black "Black"]
[Study "Alapin Cap.1 / Estudo 2: As pretas jogam 4...e6 ou 4...d6"]

1. e4 c5 2. c3 Nf6 *`;
    const { lines, suggested } = variationsFromChapterPgn(pgn, { ...OPTIONS, split: false, titleFormat: "headers", allowDuplicates: true });
    assert.deepEqual(lines.map((line) => line.title), [
      "Alapin Cap.1 / Estudo 1: Linhas com 4...d5",
      "Alapin Cap.1 / Estudo 2: As pretas jogam 4...e6 ou 4...d6",
    ]);
    assert.equal(suggested, "Alapin Cap.1");

    // Differing prefixes, or a value without the separator, suggest nothing
    // from Study: the shared Event still names the chapter.
    const differing = variationsFromChapterPgn(
      '[Event "A Siciliana Alapin"]\n[Study "Alapin Cap.1 / Estudo 1"]\n\n1. e4 c5 *\n\n[Event "A Siciliana Alapin"]\n[Study "Alapin Cap.2 / Estudo 2"]\n\n1. e4 e5 *',
      { ...OPTIONS, split: false, titleFormat: "headers", allowDuplicates: true },
    );
    assert.equal(differing.suggested, "A Siciliana Alapin");
    const missingSeparator = variationsFromChapterPgn(
      '[Event "A Siciliana Alapin"]\n[Study "Alapin Cap.1 / Estudo 1"]\n\n1. e4 c5 *\n\n[Event "A Siciliana Alapin"]\n[Study "Alapin Cap.1"]\n\n1. e4 e5 *',
      { ...OPTIONS, split: false, titleFormat: "headers", allowDuplicates: true },
    );
    assert.equal(missingSeparator.suggested, "A Siciliana Alapin");
  });

  it("keeps Chapter first for line titles and treats generic study names as absent", () => {
    assert.equal(
      variationTitleFromHeaders({ Chapter: "Our line", ChapterName: "Lichess chapter", StudyName: "Study" }, 0),
      "Our line",
    );
    assert.equal(
      variationTitleFromHeaders({ ChapterName: "Lichess chapter", StudyName: "Study", Event: "Event" }, 0),
      "Lichess chapter",
    );
    assert.equal(variationTitleFromHeaders({ StudyName: "?", Event: "My event" }, 0), "My event");
    assert.equal(variationTitleFromHeaders({ Study: "Some study" }, 3), "Some study");
  });
});
