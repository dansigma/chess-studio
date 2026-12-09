import assert from "node:assert/strict";
import test from "node:test";
import { Chess } from "chess.js";
import { importPgn } from "@/src/chess/pgn";
import { flattenMainLine } from "@/src/chess/tree";
import { variationsFromChapterPgn } from "@/src/courses/chapter-pgn";
import {
  CHAPTER_BUDGET_PRESETS,
  buildChapterLines,
  buildPackIdMap,
  chapterLinesToPgn,
  pruneChapterTreeBranch,
} from "./chapter-lines.ts";
import { keyHexOf } from "./chapter-tree.ts";
import type { ChapterTree, ChapterTreeNode } from "./types.ts";

function makeNode(
  id: string,
  fen: string,
  ply: number,
  side: "white" | "black",
  overrides: Partial<ChapterTreeNode> = {},
): ChapterTreeNode {
  const turn = fen.split(" ")[1] === "b" ? "b" : "w";
  const ourTurn = side === "white" ? "w" : "b";
  return {
    id,
    role: "main",
    fen,
    key: keyHexOf(fen),
    ply,
    turn,
    isOurTurn: turn === ourTurn,
    move: null,
    trap: null,
    games: 100,
    share: 1,
    rootShare: 1,
    results: { white: 40, draws: 30, black: 30 },
    stockfish: null,
    maia: null,
    practicalScore: null,
    transposesTo: null,
    transposesToKey: null,
    stopReason: null,
    children: [],
    ...overrides,
  };
}

function play(fen: string, san: string): { uci: string; san: string; fen: string } {
  const board = new Chess(fen);
  const m = board.move(san);
  assert.ok(m, `expected legal move ${san}`);
  return { uci: m.lan, san: m.san, fen: board.fen() };
}

/**
 * Builds a small Leningrad Dutch (Black repertoire) tree after
 * 1.d4 f5 2.c4 Nf6 3.Nc3 g6 4.Nf3 Bg7 with:
 * - Main line: 5.g3 O-O 6.Bg2 d6
 * - Deviation A (popular, 300 games): 5.Bg5 Ne4 6.Nxe4
 * - Deviation B (rarer, 120 games): 5.Bf4 d6
 * - Trap off trunk: 5.e4? fxe4 6.Ng5
 */
function buildSampleTree(): ChapterTree {
  const rootMoves = ["d4", "f5", "c4", "Nf6", "Nc3", "g6", "Nf3", "Bg7"];
  const board = new Chess();
  for (const san of rootMoves) board.move(san);
  const rootFen = board.fen();

  // Main line: 5.g3 O-O 6.Bg2 d6
  const m5g3 = play(rootFen, "g3");
  const m5oo = play(m5g3.fen, "O-O");
  const m6bg2 = play(m5oo.fen, "Bg2");
  const m6d6 = play(m6bg2.fen, "d6");

  // Deviation A: 5.Bg5 Ne4 6.Nxe4
  const m5bg5 = play(rootFen, "Bg5");
  const m5ne4 = play(m5bg5.fen, "Ne4");
  const m6nxe4 = play(m5ne4.fen, "Nxe4");

  // Deviation B: 5.Bf4 d6
  const m5bf4 = play(rootFen, "Bf4");
  const m5d6 = play(m5bf4.fen, "d6");

  // Trap: 5.e4? fxe4 6.Ng5
  const m5e4 = play(rootFen, "e4");
  const m5fxe4 = play(m5e4.fen, "fxe4");
  const m6ng5 = play(m5fxe4.fen, "Ng5");

  const nMainLeaf = makeNode("n4", m6d6.fen, 4, "black", {
    move: { uci: m6d6.uci, san: m6d6.san, by: "our" },
    games: 400,
    rootShare: 0.4,
    stopReason: "max_depth",
  });
  const n6Bg2 = makeNode("n3", m6bg2.fen, 3, "black", {
    move: { uci: m6bg2.uci, san: m6bg2.san, by: "opponent" },
    games: 420,
    rootShare: 0.42,
    children: [nMainLeaf],
  });
  const n5OO = makeNode("n2", m5oo.fen, 2, "black", {
    move: { uci: m5oo.uci, san: m5oo.san, by: "our" },
    games: 480,
    rootShare: 0.48,
    children: [n6Bg2],
  });
  const n5g3 = makeNode("n1", m5g3.fen, 1, "black", {
    move: { uci: m5g3.uci, san: m5g3.san, by: "opponent" },
    games: 500,
    rootShare: 0.5,
    children: [n5OO],
  });

  const n6Nxe4 = makeNode("n7", m6nxe4.fen, 3, "black", {
    move: { uci: m6nxe4.uci, san: m6nxe4.san, by: "opponent" },
    games: 250,
    rootShare: 0.25,
    stopReason: "max_depth",
  });
  const n5Ne4 = makeNode("n6", m5ne4.fen, 2, "black", {
    move: { uci: m5ne4.uci, san: m5ne4.san, by: "our" },
    games: 280,
    rootShare: 0.28,
    children: [n6Nxe4],
  });
  const n5Bg5 = makeNode("n5", m5bg5.fen, 1, "black", {
    move: { uci: m5bg5.uci, san: m5bg5.san, by: "opponent" },
    games: 300,
    rootShare: 0.3,
    children: [n5Ne4],
  });

  const n5d6 = makeNode("n9", m5d6.fen, 2, "black", {
    move: { uci: m5d6.uci, san: m5d6.san, by: "our" },
    games: 100,
    rootShare: 0.1,
    stopReason: "max_depth",
  });
  const n5Bf4 = makeNode("n8", m5bf4.fen, 1, "black", {
    move: { uci: m5bf4.uci, san: m5bf4.san, by: "opponent" },
    games: 120,
    rootShare: 0.12,
    children: [n5d6],
  });

  const n6Ng5 = makeNode("n12", m6ng5.fen, 3, "black", {
    role: "refutation",
    move: { uci: m6ng5.uci, san: m6ng5.san, by: "opponent" },
    games: 0,
    rootShare: 0,
    stopReason: "refutation_stable",
  });
  const n5fxe4 = makeNode("n11", m5fxe4.fen, 2, "black", {
    role: "refutation",
    move: { uci: m5fxe4.uci, san: m5fxe4.san, by: "our" },
    games: 0,
    rootShare: 0,
    children: [n6Ng5],
  });
  const n5e4Trap = makeNode("n10", m5e4.fen, 1, "black", {
    role: "trap",
    move: { uci: m5e4.uci, san: m5e4.san, by: "opponent" },
    games: 40,
    rootShare: 0.04,
    trap: {
      maiaProb: 0.12,
      expectedScoreLoss: 0.22,
      evalSource: "wdl",
      refutationMove: { uci: m5fxe4.uci, san: m5fxe4.san },
      popular: false,
      relevance: 0.0264,
    },
    children: [n5fxe4],
  });

  const root = makeNode("n0", rootFen, 0, "black", {
    games: 1000,
    rootShare: 1,
    // Intentionally put rarer deviation before popular one to verify frequency sorting.
    children: [n5Bf4, n5g3, n5Bg5, n5e4Trap],
  });

  return {
    kind: "ai-chapter-tree",
    version: 1,
    source: "xd",
    rootLine: "1. d4 f5 2. c4 Nf6 3. Nc3 g6 4. Nf3 Bg7",
    rootMoves,
    startFen: rootFen,
    rootKey: keyHexOf(rootFen),
    side: "black",
    level: "intermediate",
    eloLabel: "1600-2000",
    maiaElo: 1800,
    profile: "pratica",
    concessionCp: 60,
    budget: { maxDepth: 12, maxNodes: 180 },
    minOpponentShare: 0.05,
    minGames: 20,
    minPracticalGames: 10,
    traps: {
      minMaiaProb: 0.05,
      minExpectedScoreLoss: 0.1,
      maxPerChapter: 8,
      maxPerPosition: 2,
      maxRefutationPlies: 6,
      maiaMinElo: 1800,
      maiaFloorApplied: true,
      maiaFloorNote: null,
    },
    stats: {
      nodes: 13,
      leaves: 4,
      transpositions: 0,
      traps: 1,
      popularTraps: 0,
      refutationNodes: 2,
      stockfishEvaluations: 10,
      maiaEvaluations: 10,
      xdPositions: 5,
    },
    root,
  };
}

test("CHAPTER_BUDGET_PRESETS defines small/medium/large with 15/20/25 line caps", () => {
  assert.equal(CHAPTER_BUDGET_PRESETS.small.maxLines, 15);
  assert.equal(CHAPTER_BUDGET_PRESETS.medium.maxLines, 20);
  assert.equal(CHAPTER_BUDGET_PRESETS.large.maxLines, 25);
  assert.ok(CHAPTER_BUDGET_PRESETS.small.maxDepth < CHAPTER_BUDGET_PRESETS.medium.maxDepth);
  assert.ok(CHAPTER_BUDGET_PRESETS.medium.maxDepth < CHAPTER_BUDGET_PRESETS.large.maxDepth);
  assert.ok(CHAPTER_BUDGET_PRESETS.small.maxNodes < CHAPTER_BUDGET_PRESETS.medium.maxNodes);
  assert.ok(CHAPTER_BUDGET_PRESETS.medium.maxNodes < CHAPTER_BUDGET_PRESETS.large.maxNodes);
});

test("buildChapterLines orders main line first, deviations by frequency, then traps with localized titles", () => {
  const tree = buildSampleTree();
  const packIds = buildPackIdMap(tree.root);
  const comments: Record<string, string> = {
    root: "Leningrad Dutch main tabiya.",
    [packIds.get("n1")!]: "White fianchettoes.",
    [packIds.get("n5")!]: "White pins the knight on f6.",
    [packIds.get("n10")!]: "Greedy pawn push that drops e4.",
  };

  const enLines = buildChapterLines(tree, comments, {
    language: "en",
    chapterTitle: "Leningrad Dutch",
  });
  assert.equal(enLines.length, 4);
  assert.equal(enLines[0].isMain, true);
  assert.equal(enLines[0].title, "5.g3 O-O 6.Bg2");
  // Popular deviation (300 games) before rarer deviation (120 games).
  assert.equal(enLines[1].title, "5.Bg5 Ne4 6.Nxe4");
  assert.equal(enLines[2].title, "5.Bf4 d6");
  // Trap line in English.
  assert.equal(enLines[3].isTrap, true);
  assert.equal(enLines[3].title, "Trap: 5.e4?");

  // Trap line in Portuguese.
  const ptLines = buildChapterLines(tree, comments, {
    language: "pt-br",
    chapterTitle: "Holandesa Leningrado",
  });
  assert.equal(ptLines[3].title, "Armadilha: 5.e4?");
});

test("buildChapterLines repeats trunk comments in every line and respects maxLines cap", () => {
  const tree = buildSampleTree();
  const comments: Record<string, string> = {
    root: "Shared root comment for every line.",
  };

  const lines = buildChapterLines(tree, comments, {
    language: "en",
    maxLines: 2,
    chapterTitle: "Leningrad Dutch",
  });
  assert.equal(lines.length, 2);
  // The cap keeps the trap over the deviations, and the main line stays first.
  assert.deepEqual(lines.map((line) => line.title), ["5.g3 O-O 6.Bg2", "Trap: 5.e4?"]);
  for (const line of lines) {
    assert.ok(line.pgn.includes("Shared root comment for every line."), `line ${line.title} should repeat root comment`);
  }
});

test("chapterLinesToPgn re-imports cleanly via variationsFromChapterPgn", () => {
  const tree = buildSampleTree();
  const packIds = buildPackIdMap(tree.root);
  const comments: Record<string, string> = {
    root: "Estude a ruptura central em Carlsen–Caruana, 2019.",
    [packIds.get("n1")!]: "Fianchetto plan.",
    [packIds.get("n5")!]: "Bishop pin on g5.",
    [packIds.get("n10")!]: "Trap move comment.",
  };

  const lines = buildChapterLines(tree, comments, {
    language: "pt-br",
    chapterTitle: "Holandesa Leningrado",
  });
  const pgn = chapterLinesToPgn(lines);

  const imported = variationsFromChapterPgn(pgn, {
    color: "black",
    split: false,
    titleFormat: "headers",
    mainLast: false,
    allowDuplicates: false,
  });

  assert.equal(imported.lines.length, 4);
  assert.equal(imported.warnings.length, 0);
  assert.deepEqual(
    imported.lines.map((l) => l.title),
    ["5.g3 O-O 6.Bg2", "5.Bg5 Ne4 6.Nxe4", "5.Bf4 d6", "Armadilha: 5.e4?"],
  );

  // Verify comments survived the round-trip into each imported variation.
  for (const line of imported.lines) {
    const parsed = importPgn(line.toPgn());
    const moves = flattenMainLine(parsed.tree);
    assert.ok(moves.some((m) => m.comment?.includes("Carlsen–Caruana, 2019")));
  }
});

test("pruneChapterTreeBranch removes the targeted branch and updates stats", () => {
  const tree = buildSampleTree();
  const packIds = buildPackIdMap(tree.root);
  const bg5PackId = packIds.get("n5")!;

  const { tree: pruned, removedPackIds } = pruneChapterTreeBranch(tree, bg5PackId);
  assert.equal(removedPackIds.length, 3);
  assert.equal(pruned.stats.nodes, tree.stats.nodes - 3);
  assert.equal(pruned.stats.leaves, 3);
  assert.equal(pruned.root.children.length, 3);

  // Pruning root is a no-op.
  const rootPrune = pruneChapterTreeBranch(tree, "root");
  assert.equal(rootPrune.removedPackIds.length, 0);
  assert.equal(rootPrune.tree, tree);
});
