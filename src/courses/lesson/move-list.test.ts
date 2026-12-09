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
  });
  assert.deepEqual(pinnedCommentModel(frames, 2, 1), {
    label: "1. e4",
    comment: "Center",
    sidelines: [],
  });
  assert.deepEqual(pinnedCommentModel(frames, 2, 0), {
    label: null,
    comment: "Open it",
    sidelines: [],
  });
  assert.deepEqual(pinnedCommentModel(frames, 2, 0, { showOpening: false }), {
    label: null,
    comment: "",
    sidelines: [],
  });
  // The guide (learn waiting at step 1: Black to play e5) wins over the entry.
  assert.deepEqual(pinnedCommentModel(frames, 1, 1, { guide: "Reply [%cal Ge7e5]" }), {
    label: "1… e5",
    comment: "Reply",
    sidelines: [],
  });
  // At the start the opening wins over the guide.
  assert.equal(pinnedCommentModel(frames, 0, 0, { guide: "Center" }).comment, "Open it");
  // Without an opening, the guide explains the first move instead.
  const noOpening = frames.map((frame, i) => (i === 0 ? { ...frame, comment: "" } : frame));
  assert.deepEqual(pinnedCommentModel(noOpening, 0, 0, { guide: "Center" }), {
    label: "1. e4",
    comment: "Center",
    sidelines: [],
  });
  // Treinar hides the comment (and nothing is suppressed from a hidden list).
  assert.deepEqual(pinnedCommentModel(frames, 2, 1, { showComments: false }), {
    label: "1. e4",
    comment: "",
    sidelines: [],
  });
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

test("clampViewStep never goes past the reached step", () => {
  assert.equal(clampViewStep(5, 2), 2);
  assert.equal(clampViewStep(-1, 2), 0);
  assert.equal(clampViewStep(1, 2), 1);
});
