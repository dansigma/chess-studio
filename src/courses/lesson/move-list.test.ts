import assert from "node:assert/strict";
import { test } from "node:test";
import { clampViewStep, moveListModel, pinnedCommentModel } from "./move-list.ts";
import type { LessonFrame } from "../lesson.ts";

const W = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const B = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1";
const W2 = "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2";

function frame(fen: string, comment: string, san: string | null, student = false): LessonFrame {
  return {
    fen,
    comment,
    san,
    move: { uci: "x", san: "?", from: "a1", to: "a2", student },
  };
}

const frames: LessonFrame[] = [
  frame(W, "Open [%cal Ge2e4] it", null),
  frame(B, "Center [%csl Re4]", "e4", true),
  frame(W2, "", "e5"),
  { fen: W2, comment: "", san: "Nf3", move: null },
];

test("numbers both colors, strips tokens, hides future moves", () => {
  const model = moveListModel(frames, 1, 1);
  assert.equal(model.opening, "Open it");
  assert.deepEqual(
    model.entries.map((e) => [e.label, e.san, e.comment, e.current]),
    [["1.", "e4", "Center", true]],
  );
  assert.deepEqual(model.pending, { label: "1…", color: "b" });
  assert.equal(JSON.stringify(model).includes("e5"), false);
});

test("black number follows commented white move; pending only when student", () => {
  const model = moveListModel(frames, 2, 2);
  assert.equal(model.entries[1].label, "1…");
  assert.equal(model.entries[1].showNumber, true);
  assert.equal(model.pending, null);
  const quiet = moveListModel(
    [frames[0], { ...frames[1], comment: "" }, frames[2], frames[3]],
    2,
    2,
  );
  assert.equal(quiet.entries[1].showNumber, false);
});

test("a line starting with Black numbers from the start FEN", () => {
  const startBlack: LessonFrame[] = [
    frame(B, "", null),
    frame(W2, "", "e5"),
    { fen: W2, comment: "", san: "Nf3", move: null },
  ];
  const model = moveListModel(startBlack, 2, 2);
  assert.deepEqual(
    model.entries.map((e) => [e.label, e.showNumber]),
    [
      ["1…", true],
      ["2.", true],
    ],
  );
});

// SIG-1700: the pinned block follows the viewed step; the list suppresses the
// entry it shows. Learn waiting guides the move to play instead.
test("pinned model shows the viewed entry, the opening, or the guide", () => {
  assert.deepEqual(pinnedCommentModel(frames, 2, 2), {
    label: "1… e5",
    comment: "",
    sidelines: [],
    lastPlayed: null,
  });
  assert.deepEqual(pinnedCommentModel(frames, 2, 1), {
    label: "1. e4",
    comment: "Center",
    sidelines: [],
    lastPlayed: null,
  });
  assert.deepEqual(pinnedCommentModel(frames, 2, 0), {
    label: null,
    comment: "Open it",
    sidelines: [],
    lastPlayed: null,
  });
  assert.deepEqual(pinnedCommentModel(frames, 2, 0, { showOpening: false }), {
    label: null,
    comment: "",
    sidelines: [],
    lastPlayed: null,
  });
  // The guide (learn waiting at step 1: Black to play e5) wins over the entry
  // as the main comment; the entry itself rides along as the last played
  // move (SIG-1720) for the pinned block below `lg`.
  assert.deepEqual(pinnedCommentModel(frames, 1, 1, { guide: "Reply [%cal Ge7e5]" }), {
    label: "1… e5",
    comment: "Reply",
    sidelines: [],
    lastPlayed: { label: "1. e4", comment: "Center" },
  });
  // At the start the opening wins over the guide.
  assert.equal(pinnedCommentModel(frames, 0, 0, { guide: "Center" }).comment, "Open it");
  assert.equal(pinnedCommentModel(frames, 0, 0, { guide: "Center" }).lastPlayed, null);
  // Without an opening, the guide explains the first move instead.
  const noOpening = frames.map((frame, i) => (i === 0 ? { ...frame, comment: "" } : frame));
  assert.deepEqual(pinnedCommentModel(noOpening, 0, 0, { guide: "Center" }), {
    label: "1. e4",
    comment: "Center",
    sidelines: [],
    lastPlayed: null,
  });
  // Treinar hides the comment (and nothing is suppressed from a hidden list).
  assert.deepEqual(pinnedCommentModel(frames, 2, 1, { showComments: false }), {
    label: "1. e4",
    comment: "",
    sidelines: [],
    lastPlayed: null,
  });
});

// SIG-1720: while Learn waits, the pinned block shows the last played
// move's comment above the guide. It is the viewed entry (either side),
// marker tokens stripped, and it never leaks in Treinar or when the
// played move has no comment. Sidelines stay held back (SIG-1718).
test("pinned model carries the last played comment only while the guide is open", () => {
  const sidelines = [[{ san: "d4", label: "1.", comment: "Alt.", variations: [] }]];
  const withSidelines: LessonFrame[] = frames.map((item, i) =>
    i === 0 ? { ...item, sidelines } : item);
  const waiting = pinnedCommentModel(withSidelines, 2, 2, { guide: "Develop [%cal]" });
  // frames[2] ("e5") has no comment, so there is nothing to pin above.
  assert.equal(waiting.lastPlayed, null);
  const commented: LessonFrame[] = frames.map((item, i) =>
    i === 2 ? { ...item, comment: "Reply [%csl Re5]" } : item);
  const model = pinnedCommentModel(commented, 2, 2, { guide: "Develop" });
  assert.deepEqual(model.lastPlayed, { label: "1… e5", comment: "Reply" });
  assert.deepEqual(model.sidelines, []);
  // Treinar passes no guide through: neither comment may surface.
  const train = pinnedCommentModel(commented, 2, 2, { showComments: false, guide: "Develop" });
  assert.equal(train.lastPlayed, null);
  assert.equal(train.comment, "");
});

// SIG-1718: entries carry the sidelines branching before their move; the
// pinned block shows the viewed position's sidelines, hidden while a
// question is open (guide) or comments are off, unless read at the summary.
test("sidelines ride on entries and pin at the viewed position", () => {
  const sidelines = [[{ san: "d4", label: "1.", comment: "Alt.", variations: [] }]];
  const withSidelines: LessonFrame[] = frames.map((item, i) =>
    i === 0 ? { ...item, sidelines } : item);
  const model = moveListModel(withSidelines, 2, 2);
  assert.deepEqual(model.entries[0].sidelines, sidelines);
  assert.deepEqual(model.entries[1].sidelines, []);
  assert.deepEqual(pinnedCommentModel(withSidelines, 2, 1).sidelines, sidelines);
  assert.deepEqual(pinnedCommentModel(withSidelines, 2, 0).sidelines, sidelines);
  // Learn waiting (guide) and Treinar both hold the reading back.
  assert.deepEqual(pinnedCommentModel(withSidelines, 1, 1, { guide: "Center" }).sidelines, []);
  assert.deepEqual(pinnedCommentModel(withSidelines, 2, 1, { showComments: false }).sidelines, []);
  // The quiz summary opts back in without unhiding the main comment.
  const summary = pinnedCommentModel(withSidelines, 2, 1, { showComments: false, showSidelines: true });
  assert.deepEqual(summary.sidelines, sidelines);
  assert.equal(summary.comment, "");
});

// SIG-1718 (review fix): at view 0 with nothing played yet — a Test
// chapter asking move 1 — frames[0].sidelines must not leak. They appear
// once move 1 is reached, or when the session is finished.
test("pinned sidelines stay hidden until the branching move is reached", () => {
  const sidelines = [[{ san: "d4", label: "1.", comment: "Alt.", variations: [] }]];
  const withSidelines: LessonFrame[] = frames.map((item, i) =>
    i === 0 ? { ...item, sidelines } : item);
  const testChapter = { showComments: true, showSidelines: true };
  assert.deepEqual(pinnedCommentModel(withSidelines, 0, 0, testChapter).sidelines, []);
  assert.deepEqual(pinnedCommentModel(withSidelines, 1, 0, testChapter).sidelines, sidelines);
  assert.deepEqual(
    pinnedCommentModel(withSidelines, 0, 0, { ...testChapter, finished: true }).sidelines,
    sidelines,
  );
  // Entries never leak either: nothing is reached, so there are no entries.
  assert.deepEqual(moveListModel(withSidelines, 0, 0).entries, []);
});

// SIG-1758: the model's entry SAN is the display form in the passed locale;
// the frames themselves (stored SAN) are never rewritten.
test("move list localizes SAN in pt-BR and keeps stored SAN unchanged", () => {
  const special: LessonFrame[] = [
    frame(W, "", null),
    frame(B, "", "Nf3", true),
    frame(W2, "", "Rf8+"),
    { fen: W2, comment: "", san: "e8=Q", move: null },
    { fen: W2, comment: "", san: "O-O", move: null },
    { fen: W2, comment: "", san: "Qxf7#", move: null },
  ];
  const before = special.map((item) => item.san);
  const pt = moveListModel(special, 5, 5, { locale: "pt-br" });
  assert.deepEqual(pt.entries.map((entry) => entry.san), ["Cf3", "Tf8+", "e8=D", "O-O", "Dxf7#"]);
  const en = moveListModel(special, 5, 5, { locale: "en" });
  assert.deepEqual(en.entries.map((entry) => entry.san), ["Nf3", "Rf8+", "e8=Q", "O-O", "Qxf7#"]);
  // No locale keeps the historical English entry SAN.
  assert.equal(moveListModel(special, 1, 1).entries[0].san, "Nf3");
  assert.deepEqual(special.map((item) => item.san), before);
});

test("pinned labels localize SAN in pt-BR, including guide and last-played labels", () => {
  const special: LessonFrame[] = [
    frame(W, "Open", null),
    frame(B, "Knight out", "Nf3", true),
    frame(W2, "Reply", "Nc6"),
  ];
  assert.equal(pinnedCommentModel(special, 1, 1, { locale: "pt-br" }).label, "1. Cf3");
  assert.equal(pinnedCommentModel(special, 1, 1, { locale: "en" }).label, "1. Nf3");
  // Learn waiting: guide label is the move to play (Nc6 → Cc6), last played is Nf3.
  const waiting = pinnedCommentModel(special, 2, 1, { guide: "Develop", locale: "pt-br" });
  assert.equal(waiting.label, "1… Cc6");
  assert.deepEqual(waiting.lastPlayed, { label: "1. Cf3", comment: "Knight out" });
  assert.equal(special[1].san, "Nf3");
});

test("clampViewStep never goes past the reached step", () => {
  assert.equal(clampViewStep(5, 2), 2);
  assert.equal(clampViewStep(-1, 2), 0);
  assert.equal(clampViewStep(1, 2), 1);
});

test("the student badge follows the player who made the move, including the last move", async () => {
  const { importPgn } = await import("@/src/chess/pgn");
  const { lessonFrames } = await import("../lesson.ts");
  const { tree } = importPgn("1. e4 e5 2. Nf3");
  for (const color of ["white", "black"] as const) {
    const model = moveListModel(lessonFrames(tree, color), 3, 3);
    assert.deepEqual(model.entries.filter((entry) => entry.student).map((entry) => entry.san),
      color === "white" ? ["e4", "Nf3"] : ["e5"]);
  }
});
