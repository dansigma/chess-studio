import assert from "node:assert/strict";
import test from "node:test";
import { applyMerge } from "../chess/repertoire-merge.ts";
import { importPgn } from "../chess/pgn.ts";
import { START_FEN, type GameTree, type TreeNode } from "../chess/tree.ts";
import { bookFromPgns, courseExploreImport, playFromHereImport, repertoireImport } from "./studio-bridge.ts";
import type { Course } from "./types.ts";

function count(nodes: TreeNode[]): number {
  return nodes.reduce((sum, node) => sum + 1 + count(node.children), 0);
}

test("bookFromPgns unions lines: shared moves once, different replies as variations", () => {
  const book = bookFromPgns(["1. e4 e5 2. Nf3 Nc6 *", "1. e4 e5 2. Nf3 Nf6 *", "1. e4 c5 *"]);
  assert.equal(book.children.length, 1);
  const e4 = book.children[0];
  assert.deepEqual(e4.children.map((n) => n.san), ["e5", "c5"]);
  assert.deepEqual(e4.children[0].children[0].children.map((n) => n.san), ["Nc6", "Nf6"]);
  assert.equal(count(book.children), 6);
});

test("bookFromPgns skips lines that do not parse or start elsewhere", () => {
  const book = bookFromPgns(["", "[SetUp \"1\"]\n[FEN \"8/8/8/8/8/8/4K3/4k3 w - - 0 1\"]\n\n*", "1. d4 *"]);
  assert.deepEqual(book.children.map((n) => n.san), ["d4"]);
});

test("merging a course book into a repertoire twice adds no duplicates", () => {
  const book = bookFromPgns(["1. e4 e5 2. Nf3 Nc6 3. Bb5 *", "1. e4 e5 2. Nf3 Nf6 *"]);
  const empty: GameTree = { startFen: START_FEN, children: [] };
  const first = applyMerge(empty, book, "white", {});
  assert.equal(count(first.tree.children), count(book.children));
  const second = applyMerge(first.tree, book, "white", {});
  assert.equal(count(second.tree.children), count(first.tree.children));
  assert.equal(second.addedLines, 0);
});

test("merging into an existing repertoire keeps its lines and adds only the new ones", () => {
  const mine = importPgn("1. e4 e5 2. Nf3 Nc6 *").tree;
  const book = bookFromPgns(["1. e4 e5 2. Nf3 Nc6 3. Bb5 *", "1. e4 c5 2. Nf3 *"]);
  const { tree } = applyMerge(mine, book, "white", {});
  const e4 = tree.children[0];
  assert.deepEqual(e4.children.map((n) => n.san), ["e5", "c5"]);
  assert.equal(e4.children[0].children[0].children[0].children[0].san, "Bb5");
});

test("repertoireImport carries the lines and the course color; empty lines make no handoff", () => {
  const lines = [
    { id: "a", title: "A", pgn: "1. e4 *" },
    { id: "b", title: "B", pgn: "  " },
    { id: "c", title: "C", pgn: "1. d4 *" },
  ];
  const payload = repertoireImport("Curso", "black", lines);
  assert.deepEqual(payload?.pgns, ["1. e4 *", "1. d4 *"]);
  assert.equal(payload?.orientation, "black");
  assert.equal(payload?.intent, "repertoire");
  assert.equal(repertoireImport("Curso", "white", [lines[1]]), null);
});

function exploreCourse(overrides: Partial<Course> = {}): Course {
  return {
    id: "course-1",
    slug: "caro",
    title: "Caro",
    color: "white",
    status: "published",
    chapters: [
      {
        id: "ch1",
        title: "One",
        variations: [
          { id: "a", title: "A", pgn: "1. e4 e5 2. Nf3 Nc6 *" },
          { id: "b", title: "B", pgn: "1. e4 e5 2. Nf3 Nf6 *" },
        ],
      },
    ],
    ...overrides,
  } as unknown as Course;
}

test("SIG-1794: courseExploreImport carries the merged tree and one board PGN per root", () => {
  const payload = courseExploreImport(exploreCourse(), {});
  assert.ok(payload);
  assert.equal(payload.intent, "course-explore");
  assert.equal(payload.orientation, "white");
  assert.ok(payload.courseExplore);
  assert.equal(payload.courseExplore.courseSlug, "caro");
  assert.equal(payload.courseExplore.roots.length, 1);
  const board = importPgn(payload.courseExplore.roots[0].pgn).tree;
  assert.equal(board.startFen, START_FEN);
  assert.deepEqual(board.children[0].children[0].children[0].children.map((n) => n.san).sort(), ["Nc6", "Nf6"]);
  assert.deepEqual(Object.keys(payload.courseExplore.model.lines).sort(), ["a", "b"]);
});

test("SIG-1794: courseExploreImport is null for outlines, locked content and test-only courses", () => {
  assert.equal(courseExploreImport(exploreCourse({ contentLoaded: false }), {}), null);
  assert.equal(courseExploreImport(exploreCourse({
    chapters: [{ id: "ch1", title: "One", variations: [{ id: "a", title: "A", pgn: "" }] }],
  }), {}), null);
  const testOnly = exploreCourse({
    chapters: [{ id: "t", title: "Test", kind: "test", variations: [{ id: "quiz", title: "Quiz", pgn: "1. f3 e5 2. g4 Qh4# *" }] }],
  });
  assert.equal(courseExploreImport(testOnly, {}), null);
});

test("SIG-1794: a test chapter's solution never enters the explore payload", () => {
  const course = exploreCourse({
    chapters: [
      ...exploreCourse().chapters,
      { id: "t", title: "Test", kind: "test", variations: [{ id: "quiz-1", title: "Quiz", pgn: "1. f3 e5 2. g4 Qh4# *" }] },
    ],
  });
  const payload = courseExploreImport(course, {});
  assert.ok(payload);
  const serialized = JSON.stringify(payload);
  assert.ok(!serialized.includes("Qh4"), "the quiz solution SAN is absent");
  assert.ok(!serialized.includes("quiz-1"), "the quiz line id is absent");
});

test("SIG-1794: custom-FEN lines become their own root board in the payload", () => {
  const fen = "r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 3";
  const course = exploreCourse({
    chapters: [{
      id: "ch1",
      title: "One",
      variations: [
        { id: "a", title: "A", pgn: "1. e4 e5 *" },
        { id: "custom", title: "Custom", pgn: `[SetUp "1"]\n[FEN "${fen}"]\n\n3. Bb5 a6 *` },
      ],
    }],
  });
  const payload = courseExploreImport(course, {});
  assert.ok(payload?.courseExplore);
  assert.equal(payload.courseExplore.roots.length, 2);
  assert.equal(payload.courseExplore.roots[1].startFen, fen);
  assert.equal(importPgn(payload.courseExplore.roots[1].pgn).tree.startFen, fen);
});

test("playFromHereImport opens a game from the position with the student's side", () => {
  const fen = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1";
  const payload = playFromHereImport("T", fen, "black");
  assert.equal(payload.intent, "play");
  assert.equal(payload.atFen, fen);
  assert.equal(payload.orientation, "black");
  assert.equal(importPgn(payload.pgn).tree.startFen, fen);
});
