import assert from "node:assert/strict";
import { test } from "node:test";
import { importPgn } from "@/src/chess/pgn";
import { fenKey, flattenMainLine } from "@/src/chess/tree";
import { isAcceptedAlternative } from "./line-editor";
import { previewEngineAlternatives } from "./quality-engine";
import { blockingQualityIssues, courseQualityWarnings, previewQuality, qualityChecklist, type QualityChange } from "./quality";
import type { CourseChapter } from "./types";

function course(...pgns: string[]): CourseChapter[] {
  return [{ id: "chapter", title: "Chapter", variations: pgns.map((pgn, i) => ({
    id: String(i), title: `Line ${i + 1}`, pgn,
  })) }];
}

function apply(chapters: CourseChapter[], changes: QualityChange[]) {
  return chapters.map((chapter) => ({
    ...chapter,
    variations: chapter.variations.map((line) => ({
      ...line,
      pgn: changes.find((change) => change.chapterId === chapter.id && change.lineId === line.id)?.nextPgn ?? line.pgn,
    })),
  }));
}

test("common keys use distinct lines and preserve existing markers unless overwrite is enabled", () => {
  const chapters = course("1. e4 e5 2. Nf3 {[%key 1]} *", "1. d4 d5 *");
  const rule = { kind: "keys", rule: "common", overwrite: false } as const;
  const marked = apply(chapters, previewQuality(chapters, "white", rule));
  assert.deepEqual(flattenMainLine(importPgn(marked[0].variations[0].pgn).tree).map((move) => !!move.keyMove), [true, false, true]);
  assert.match(marked[0].variations[1].pgn, /d4 \{\[%key 1\]\}/);
  assert.deepEqual(previewQuality(marked, "white", rule), []);
  const overwrite = { ...rule, overwrite: true };
  const replaced = apply(marked, previewQuality(marked, "white", overwrite));
  assert.deepEqual(flattenMainLine(importPgn(replaced[0].variations[0].pgn).tree).map((move) => !!move.keyMove), [true, false, false]);
  assert.equal(previewQuality(replaced, "white", overwrite).length, 0);
  assert.equal(previewQuality(course("1. Nf3 Nf6 2. Ng1 Ng8 3. e4 *"), "white", rule).length, 0);
});

test("page order marks only the first student occurrence across lines", () => {
  const chapters = course("1. e4 e5 2. Nf3 Nc6 *", "1. e4 c5 2. Nf3 d6 *");
  const action = { kind: "keys", rule: "order", overwrite: true } as const;
  const preview = previewQuality(chapters, "black", action);
  const updated = apply(chapters, preview);
  assert.deepEqual(preview.map(({ details }) => details), [["+e5", "+Nc6"], ["+d6"]]);
  assert.deepEqual(previewQuality(updated, "black", action), []);
});

test("NAGs move equivalent main moves into student sidelines and report dubious moves", () => {
  const chapters = course("1. e4 $144 (1. d4 d5??) e5?! 2. Nf3? *", "1. c4 $144 *");
  const action = { kind: "nags" } as const;
  const preview = previewQuality(chapters, "white", action);
  assert.equal(preview[0].changes, 1);
  assert.deepEqual(preview[0].dubious, ["e4 e5 Nf3"]);
  assert.deepEqual(preview[1].equivalentWithoutMain, ["c4"]);
  const tree = importPgn(preview[0].nextPgn!).tree;
  assert.equal(tree.children[0].san, "d4");
  assert.equal(tree.children[1].san, "e4");
  assert.deepEqual(tree.children[1].nags, [144]);
  assert.ok(isAcceptedAlternative(tree, [1], "white"));
  assert.deepEqual(previewQuality(apply(chapters, preview), "white", action).map(({ changes }) => changes), [0, 0]);
  assert.equal(previewQuality(course("1. e4 (1. d4 $144) e5 $144 *"), "white", action).length, 0);
});

test("arrows fill uncued student positions in annotated lines and recolor marks throughout the tree", () => {
  const chapters = course("1. e4 e5 2. Nf3 {[%csl Yf3]} (2. Bc4 {[%cal Rf1c4]}) *", "1. d4 d5 *");
  const action = { kind: "arrows" } as const;
  const arrows = previewQuality(chapters, "white", action);
  assert.deepEqual(arrows.map(({ changes, details }) => ({ changes, details })), [{ changes: 1, details: ["e4"] }]);
  assert.deepEqual(importPgn(arrows[0].nextPgn!).tree.startMarks?.arrows, [{ color: "G", from: "e2", to: "e4" }]);
  const updated = apply(chapters, arrows);
  assert.deepEqual(previewQuality(updated, "white", action), []);
  const recolor = { kind: "recolor", color: "B" } as const;
  const recolored = previewQuality(updated, "white", recolor);
  assert.equal(recolored[0].changes, 3);
  assert.match(recolored[0].nextPgn!, /\[%csl Bf3\]/);
  assert.match(recolored[0].nextPgn!, /\[%cal Bf1c4\]/);
  assert.deepEqual(previewQuality(apply(updated, recolored), "white", recolor), []);
});

test("ECO preview takes the deepest catalog match and preserves the line", () => {
  const pgn = "1. e4 c6 2. d4 d5 {Caro-Kann} 3. e5 *";
  const moves = flattenMainLine(importPgn(pgn).tree);
  const openings = new Map([
    [fenKey(moves[1].fen), { eco: "B10", name: "Caro-Kann Defense" }],
    [fenKey(moves[3].fen), { eco: "B12", name: "Caro-Kann Defense" }],
  ]);
  const chapters = course(pgn);
  const action = { kind: "eco", openings } as const;
  const changes = previewQuality(chapters, "white", action);
  assert.match(changes[0].nextPgn!, /\[ECO "B12"\]/);
  assert.match(changes[0].nextPgn!, /\{Caro-Kann\}/);
  assert.deepEqual(previewQuality(apply(chapters, changes), "white", action), []);
});

test("checklist reports comments, student moves, duplicates, ECO, and the long-line threshold", () => {
  const long = ["1. Nf3 Nf6", ...Array.from({ length: 20 }, (_, i) =>
    `${i * 2 + 2}. Ng1 Ng8 ${i * 2 + 3}. Nf3 Nf6`)].join(" ");
  const chapters = course(
    "1. e4 {[%cal Ge2e4]} *",
    '[ECO "B12"]\n\n1. e4 {A move} *',
    `[ECO "A04"]\n\n{Introduction} ${long} *`,
    "1. e4 e5 *",
  );
  assert.deepEqual(qualityChecklist(chapters, "white").map(({ warnings }) => warnings), [
    ["noComments", "duplicate", "missingEco"], ["duplicate"], ["longLine"], ["noComments", "missingEco"],
  ]);
  assert.deepEqual(qualityChecklist(chapters, "black")[1].warnings, ["noStudent", "duplicate"]);
});

// SIG-1686: only noStudent/duplicate block; the other warnings stay warnings.
test("blockers are lines with no student move or an exact duplicate", () => {
  const chapters = course(
    '[ECO "B12"]\n\n1. e4 {A move} *',
    "1. e4 e5 *",
    "1. e4 e5 *",
  );
  // Black to play: line 1 has only White's move; lines 2-3 repeat each other.
  assert.deepEqual(
    blockingQualityIssues(chapters, "black").map(({ lineId, warnings }) => [lineId, warnings]),
    [["0", ["noStudent"]], ["1", ["duplicate"]], ["2", ["duplicate"]]],
  );
  assert.deepEqual(blockingQualityIssues(chapters, "white").map(({ warnings }) => warnings), [
    ["duplicate"], ["duplicate"],
  ]);
});

test("non-blocking warnings are not returned as blockers", () => {
  // No comments + missing ECO only.
  assert.deepEqual(blockingQualityIssues(course("1. e4 e5 *"), "white"), []);
  // A long line (with comments + ECO) is a warning, not a blocker.
  const long = ["1. Nf3 Nf6", ...Array.from({ length: 20 }, (_, i) =>
    `${i * 2 + 2}. Ng1 Ng8 ${i * 2 + 3}. Nf3 Nf6`)].join(" ");
  const chapters = course(`[ECO "A04"]\n\n{Introduction} ${long} *`);
  assert.deepEqual(qualityChecklist(chapters, "white").map(({ warnings }) => warnings), [["longLine"]]);
  assert.deepEqual(blockingQualityIssues(chapters, "white"), []);
});

test("an informational reading line with no moves does not block", () => {
  const chapters: CourseChapter[] = [{
    id: "chapter",
    title: "Chapter",
    variations: [
      { id: "reader", title: "Reader", pgn: "{Control the center.} *", kind: "informational" },
      { id: "main", title: "Main", pgn: "1. e4 e5 *" },
    ],
  }];
  assert.deepEqual(blockingQualityIssues(chapters, "white"), []);
});

// SIG-1718: sideline commentary in a trainable line is shown as reading,
// not trained — warn (never block) so the author can split it into its own
// line. Main-line comments and informational lines stay quiet.
test("checklist warns about untrained sideline commentary without blocking", () => {
  const chapters = course(
    '[ECO "B12"]\n\n1. e4 {Main.} (1. d4 {Sideline words.}) e5 *',
    '[ECO "B12"]\n\n1. d4 {Main only.} d5 *',
    '[ECO "A04"]\n\n1. c4 {Main.} (1. e4 {[%cal Ge2e4]}) c5 *',
  );
  // Only lines with warnings appear: the main-line-only line and the
  // mark-token-only sideline stay quiet.
  assert.deepEqual(
    qualityChecklist(chapters, "white").map(({ warnings }) => warnings),
    [["sidelineComments"]],
  );
  assert.deepEqual(blockingQualityIssues(chapters, "white"), []);
  // An informational (reading) line never warns about its sidelines.
  const reading: CourseChapter[] = [{
    id: "chapter",
    title: "Chapter",
    variations: [
      { id: "r", title: "Reader", pgn: "1. e4 (1. d4 {Sideline words.}) e5 *", kind: "informational" },
    ],
  }];
  assert.deepEqual(
    qualityChecklist(reading, "white").map(({ warnings }) => warnings),
    [["missingEco"]],
  );
});

// SIG-1719: sibling lines with the same title (case/whitespace-insensitive)
// read identically in lists and lesson <title>s. Warn per line, never block;
// the same title in another chapter stays distinct via the chapter title,
// and empty titles are ignored.
test("checklist flags duplicate line titles within a chapter without blocking", () => {
  const line = (id: string, title: string, pgn: string) => ({ id, title, pgn });
  const chapters: CourseChapter[] = [
    {
      id: "a",
      title: "Chapter A",
      variations: [
        line("1", "1.e4 c5 2.c3", '[ECO "B12"]\n\n1. e4 {Alapin.} c5 2. c3 *'),
        line("2", "1.e4  C5   2.C3", '[ECO "B12"]\n\n1. e4 {Other Alapin.} c5 2. Nf3 *'),
        line("3", "Other line", '[ECO "B20"]\n\n1. e4 {Other.} e5 *'),
        line("4", "", '[ECO "A00"]\n\n1. c4 {Empty title.} e5 *'),
        line("5", "  ", '[ECO "A00"]\n\n1. Nf3 {Also empty.} d5 *'),
      ],
    },
    {
      id: "b",
      title: "Chapter B",
      variations: [
        line("6", "1.e4 c5 2.c3", '[ECO "B12"]\n\n1. d4 {Cross-chapter.} d5 *'),
      ],
    },
  ];
  assert.deepEqual(
    qualityChecklist(chapters, "white").map(({ lineId, warnings }) => [lineId, warnings]),
    [["1", ["duplicateLineTitle"]], ["2", ["duplicateLineTitle"]]],
  );
  assert.deepEqual(blockingQualityIssues(chapters, "white"), []);
});

// SIG-1717: a leading [Site "..."] naming a third party warns (never
// blocks — publishing strips the header). Our own domain in any form and
// the "Studio" value our export writes stay quiet.
test("checklist warns when the PGN Site header names a third party", () => {
  const chapters = course(
    '[Site "Chessly.com"]\n[ECO "B20"]\n\n1. e4 {Alapin.} c5 *',
    '[Site "https://www.xadrez.digital/courses"]\n[ECO "B12"]\n\n1. e4 {Caro.} c6 *',
    '[Site "Studio"]\n[ECO "A00"]\n\n1. c4 {English.} e5 *',
    '[Site "www.xadrez.digital"]\n[ECO "A04"]\n\n1. Nf3 {Réti.} d5 *',
    '[ECO "D00"]\n\n1. d4 {London.} d5 *',
  );
  assert.deepEqual(
    qualityChecklist(chapters, "white").map(({ lineId, warnings }) => [lineId, warnings]),
    [["0", ["thirdPartySite"]]],
  );
  assert.deepEqual(blockingQualityIssues(chapters, "white"), []);
});

test("course-level warnings flag duplicate chapter titles and description equal to the title", () => {
  const chapter = (id: string, title: string): CourseChapter => ({ id, title, variations: [] });
  assert.deepEqual(
    courseQualityWarnings({
      title: "London System",
      summary: "A solid opening.",
      chapters: [chapter("a", "Basics"), chapter("b", " basics  "), chapter("c", "Other"), chapter("d", ""), chapter("e", "  ")],
    }),
    [{ kind: "duplicateChapterTitle", title: "Basics" }],
  );
  // Distinct titles (and empty ones) are fine.
  assert.deepEqual(
    courseQualityWarnings({
      title: "London System",
      summary: "A solid opening.",
      chapters: [chapter("a", "Basics"), chapter("b", "Advanced"), chapter("c", "")],
    }),
    [],
  );
  // Description equal to the title, as plain text and as HTML.
  assert.deepEqual(
    courseQualityWarnings({ title: "London System", summary: "London System", chapters: [] }),
    [{ kind: "descriptionEqualsTitle" }],
  );
  assert.deepEqual(
    courseQualityWarnings({ title: "London System", summary: "<p>London <strong>System</strong></p>", chapters: [] }),
    [{ kind: "descriptionEqualsTitle" }],
  );
  assert.deepEqual(
    courseQualityWarnings({ title: "London System", summary: "<p>  london   system </p>", chapters: [] }),
    [{ kind: "descriptionEqualsTitle" }],
  );
  // ...and their negatives.
  assert.deepEqual(
    courseQualityWarnings({ title: "London System", summary: "<p>London System!</p>", chapters: [] }),
    [],
  );
  assert.deepEqual(
    courseQualityWarnings({ title: "", summary: "", chapters: [] }),
    [],
  );
});

test("engine compares against the course move, preserves existing alternatives, and is cancellable", async () => {
  const chapters = course("1. e4 (1. c4 {Existing}) e5 *");
  const progress: number[][] = [];
  const controller = new AbortController();
  const options = {
    centipawns: 30, depth: 14, signal: controller.signal,
    onProgress: (done: number, total: number) => progress.push([done, total]),
    evaluate: async (_fen: string, { depth }: { depth: number }, searchMoves?: string) => ({
      depth,
      lines: searchMoves!.split(" ").map((uci) => ({
        uci,
        whitePawns: uci === "e2e4" ? 0.6 : uci === "g1f3" ? 0.9 : 0.1,
      })),
    }),
  };
  const result = await previewEngineAlternatives(chapters, "white", options);
  assert.equal(result[0].changes, 1);
  assert.deepEqual(result[0].details, ["e4 → Nf3"]);
  const tree = importPgn(result[0].nextPgn!).tree;
  assert.deepEqual(tree.children.map(({ san }) => san), ["e4", "c4", "Nf3"]);
  assert.ok(isAcceptedAlternative(tree, [2], "white"));
  assert.deepEqual(progress, [[0, 1], [1, 1]]);
  assert.deepEqual(await previewEngineAlternatives(apply(chapters, result), "white", options), []);
  await assert.rejects(previewEngineAlternatives(chapters, "white", {
    ...options,
    evaluate: async (...args) => {
      controller.abort();
      return options.evaluate(...args);
    },
  }), { name: "AbortError" });
});
