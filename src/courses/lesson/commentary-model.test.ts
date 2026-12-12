// SIG-1798: the commentary model groups each visible move with its
// localized notation and authored text, distinguishes the student's moves,
// and guards sideline reading behind the reached frontier. The trail
// helpers are pure: entering a (nested) sideline and returning restore the
// branching position, and nothing here touches progress.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  branchPositionLabel,
  canReadSidelinesAt,
  commentaryModel,
  fullReadingVisibility,
  popSidelineTrail,
  pushSidelineTrail,
  sidelineTrailBranchStep,
  sidelineTrailEntry,
  sidelineTrailTop,
} from "./commentary-model.ts";
import { importPgn } from "@/src/chess/pgn";
import { lessonFrames, type LessonFrame, type LessonSidelineMove } from "../lesson.ts";

const W = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const B = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1";
const W2 = "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2";
const mv = (student: boolean, san = "?") => ({ uci: "x", san, from: "a1", to: "a2", student });

const SIDELINE_FEN = "rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1";
const altD4: LessonSidelineMove = {
  san: "d4",
  label: "1.",
  comment: "Alternative idea.",
  variations: [],
  fen: SIDELINE_FEN,
};

const frames: LessonFrame[] = [
  { fen: W, comment: "Intro [%cal Ge2e4] text.", san: null, move: mv(false), sidelines: [[altD4]] },
  { fen: B, comment: "Center.", san: "e4", move: mv(true, "e4") },
  { fen: W2, comment: "Reply.", san: "e5", move: mv(false, "e5") },
  { fen: W2, comment: "", san: "Nf3", move: mv(true, "Nf3") },
];

test("groups each move with localized notation, its comment and the student flag", () => {
  const model = commentaryModel(frames, 2, 2, { locale: "pt-br" });
  assert.equal(model.opening, "Intro text.");
  assert.deepEqual(
    model.entries.map((entry) => [entry.label, entry.san, entry.comment, entry.student]),
    [
      ["1.", "e4", "Center.", true],
      ["1…", "e5", "Reply.", false],
    ],
  );
  // The sideline branching before 1. e4 rides on the e4 entry.
  assert.deepEqual(model.entries[0].sidelines, [[altD4]]);
  assert.deepEqual(model.entries[1].sidelines, []);
});

test("pt-BR notation localizes piece SAN in grouped entries; stored SAN is untouched", () => {
  const knight: LessonFrame[] = [
    frames[0],
    { ...frames[1], san: "Nf3" },
    { ...frames[2], san: "Nc6" },
  ];
  const model = commentaryModel(knight, 2, 2, { locale: "pt-br" });
  assert.deepEqual(model.entries.map((entry) => entry.san), ["Cf3", "Cc6"]);
  assert.equal(knight[1].san, "Nf3");
});

test("a line without annotations still lists its moves and nothing else", () => {
  const plain: LessonFrame[] = frames.map((frame) => ({ ...frame, comment: "", sidelines: undefined }));
  const model = commentaryModel(plain, 3, 3);
  assert.equal(model.opening, "");
  assert.deepEqual(model.entries.map((entry) => entry.san), ["e4", "e5", "Nf3"]);
  assert.deepEqual(model.entries.map((entry) => entry.comment), ["", "", ""]);
  assert.deepEqual(model.entries.map((entry) => entry.sidelines), [[], [], []]);
  assert.deepEqual(model.closingSidelines, []);
});

test("unreached frames leak nothing: no notation, comment or sidelines past the frontier", () => {
  // Reached 0 (a pending first question): even the start frame's own
  // sidelines — the alternatives for the open question — stay hidden.
  const model = commentaryModel(frames, 0, 0);
  assert.deepEqual(model.entries, []);
  assert.deepEqual(model.closingSidelines, []);
  const serialized = JSON.stringify(model);
  assert.equal(serialized.includes("Alternative idea."), false);
  assert.equal(serialized.includes("e4"), false);
  assert.equal(canReadSidelinesAt(0, 0, false), false);
  assert.equal(canReadSidelinesAt(0, 1, false), true);
  assert.equal(canReadSidelinesAt(3, 3, true), true);
});

test("hidden comments (Train) strip comments and sidelines from every entry", () => {
  const model = commentaryModel(frames, 2, 2, { showComments: false, showSidelines: false });
  assert.deepEqual(model.entries.map((entry) => entry.comment), ["", ""]);
  assert.deepEqual(model.entries.map((entry) => entry.sidelines), [[], []]);
  assert.equal(model.opening, "");
  // The pending marker still names no move.
  assert.equal(JSON.stringify(model.pending).includes("Nf3"), false);
});

test("closing sidelines at the final position appear only when finished", () => {
  const closing: LessonSidelineMove = { san: "Bc4", label: "3.", comment: "Italian.", variations: [], fen: W2 };
  const withClosing = frames.map((frame, i) =>
    i === frames.length - 1 ? { ...frame, sidelines: [[closing]] } : frame,
  );
  assert.deepEqual(commentaryModel(withClosing, 3, 3).closingSidelines, []);
  assert.deepEqual(commentaryModel(withClosing, 3, 3, { finished: true }).closingSidelines, [[closing]]);
  assert.deepEqual(fullReadingVisibility(), {
    showComments: true,
    showOpening: true,
    showSidelines: true,
    finished: true,
  });
});

test("branch labels name the move that produced the branching position", () => {
  assert.equal(branchPositionLabel(frames, 0), null);
  assert.equal(branchPositionLabel(frames, 1), "1. e4");
  assert.equal(branchPositionLabel(frames, 2), "1… e5");
  const knight: LessonFrame[] = [frames[0], { ...frames[1], san: "Nf3" }];
  assert.equal(branchPositionLabel(knight, 1, "pt-br"), "1. Cf3");
  assert.equal(branchPositionLabel(frames, 99), null);
});

test("trail entries carry fen, marks and the localized label; positionless moves yield none", () => {
  const marked: LessonSidelineMove = {
    ...altD4,
    san: "Nf3",
    marks: { squares: [{ color: "G", square: "f3" }], arrows: [] },
  };
  const entry = sidelineTrailEntry(marked, 0, "0.0", "pt-br");
  assert.deepEqual(entry, {
    id: "0:0.0",
    fen: SIDELINE_FEN,
    marks: { squares: [{ color: "G", square: "f3" }], arrows: [] },
    label: "1. Cf3",
    branchStep: 0,
  });
  assert.equal(sidelineTrailEntry({ ...altD4, fen: undefined }, 0, "0.0"), null);
});

test("enter nested sideline, then return restores the branching position", () => {
  const root = sidelineTrailEntry(altD4, 2, "0.0")!;
  const nestedMove: LessonSidelineMove = { san: "d5", label: "1…", comment: "Nested.", variations: [], fen: W2 };
  const nested = sidelineTrailEntry(nestedMove, 2, "0.0.0.0")!;
  // Nested entries keep the root branch step, so exiting lands on the main line there.
  assert.equal(nested.branchStep, 2);

  let trail = pushSidelineTrail([], root);
  trail = pushSidelineTrail(trail, nested);
  assert.equal(sidelineTrailTop(trail)?.id, nested.id);
  assert.equal(sidelineTrailBranchStep(trail), 2);

  // Re-entering the current top is a no-op.
  assert.deepEqual(pushSidelineTrail(trail, nested), trail);

  // One return lands on the parent sideline; the next restores the main branch.
  const parent = popSidelineTrail(trail);
  assert.equal(sidelineTrailTop(parent)?.id, root.id);
  const main = popSidelineTrail(parent);
  assert.deepEqual(main, []);
  assert.equal(sidelineTrailBranchStep(main), null);
  assert.equal(sidelineTrailTop(main), null);
});

test("lessonFrames carries sideline positions and marks for board sync", () => {
  const pgn =
    "1. e4 {Main e4.} (1. d4 {Alternative d4.}) e5 (1... c5 {Sicilian sideline.}) 2. Nf3";
  const built = lessonFrames(importPgn(pgn).tree, "white");
  const sicilian = built[1].sidelines?.[0][0];
  assert.equal(sicilian?.san, "c5");
  assert.ok(sicilian?.fen, "sideline move carries its resulting position");
  assert.equal(sicilian?.uci, "c7c5");
  assert.deepEqual([sicilian?.from, sicilian?.to], ["c7", "c5"]);
  const alt = built[0].sidelines?.[0][0];
  assert.equal(alt?.san, "d4");
  assert.ok(alt?.fen);
});
