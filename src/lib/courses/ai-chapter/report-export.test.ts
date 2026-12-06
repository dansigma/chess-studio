import assert from "node:assert/strict";
import test from "node:test";
import { Chess } from "chess.js";
import { CHAPTER_BUDGET_PRESETS } from "./chapter-lines.ts";
import { keyHexOf } from "./chapter-tree.ts";
import { buildChapterReportExport } from "./report-export.ts";
import { emptyChapterRunMetrics, recordLlmCall } from "./run-metrics.ts";
import type { ChapterTree, ChapterTreeNode } from "./types.ts";

const ROOT_LINE = "1.d4 f5 2.c4 Nf6 3.Nc3 g6 4.Nf3 Bg7";

function nodeFrom(
  board: Chess,
  san: string,
  role: ChapterTreeNode["role"],
  by: "our" | "opponent",
  extra: Partial<ChapterTreeNode> = {},
): ChapterTreeNode {
  const played = board.move(san);
  const fen = board.fen();
  return {
    id: `id-${san}-${fen.slice(0, 8)}`,
    role,
    fen,
    key: keyHexOf(fen),
    ply: extra.ply ?? 0,
    turn: fen.split(" ")[1] === "b" ? "b" : "w",
    isOurTurn: fen.split(" ")[1] === "b",
    move: { uci: played.lan, san: played.san, by },
    trap: null,
    games: extra.games ?? 100,
    share: extra.share ?? 0.5,
    rootShare: extra.rootShare ?? 0.5,
    results: { white: 40, draws: 30, black: 30 },
    stockfish: null,
    maia: null,
    practicalScore: null,
    transposesTo: null,
    transposesToKey: null,
    stopReason: null,
    children: [],
    ...extra,
  };
}

function makeTree(): { tree: ChapterTree; uciByLabel: Record<string, string> } {
  const rootBoard = new Chess();
  const rootMoves: string[] = [];
  for (const san of ["d4", "f5", "c4", "Nf6", "Nc3", "g6", "Nf3", "Bg7"]) {
    rootMoves.push(rootBoard.move(san).san);
  }
  const rootFen = rootBoard.fen();

  const uciByLabel: Record<string, string> = {};

  // Main: 5.Bf4 e6, then White 6.e3 (only main opponent reply) with 6...d6.
  const mainBoard = new Chess(rootFen);
  const bf4 = nodeFrom(mainBoard, "Bf4", "main", "opponent", { games: 500, share: 0.7 });
  uciByLabel.Bf4 = bf4.move!.uci;
  const e6 = nodeFrom(mainBoard, "e6", "main", "our", { games: 300 });
  const e3 = nodeFrom(mainBoard, "e3", "main", "opponent", { games: 200 });
  const d6 = nodeFrom(mainBoard, "d6", "main", "our", { games: 150, stopReason: "max_depth" });
  e3.children = [d6];
  e6.children = [e3];
  bf4.children = [e6];

  // Trap: 6.Ne5? at the same White-to-move node, refuted by 6...d6 attacking the knight.
  const trapBoard = new Chess(rootFen);
  trapBoard.move("Bf4");
  trapBoard.move("e6");
  const ne5 = nodeFrom(trapBoard, "Ne5", "trap", "opponent", { games: 0, share: 0 });
  uciByLabel.Ne5 = ne5.move!.uci;
  ne5.trap = {
    maiaProb: 0.12,
    expectedScoreLoss: 0.2,
    evalSource: "wdl",
    refutationMove: { uci: "d7d6", san: "d6" },
    popular: false,
    relevance: 0.014,
  };
  const refutation = nodeFrom(trapBoard, "d6", "refutation", "our", {
    games: 0,
    share: 0,
    stopReason: "refutation_stable",
  });
  ne5.children = [refutation];
  e6.children = [e3, ne5];

  // Deviation: 5.Bg5 e6.
  const devBoard = new Chess(rootFen);
  const bg5 = nodeFrom(devBoard, "Bg5", "main", "opponent", { games: 120, share: 0.17 });
  uciByLabel.Bg5 = bg5.move!.uci;
  const devE6 = nodeFrom(devBoard, "e6", "main", "our", { games: 80, stopReason: "max_depth" });
  bg5.children = [devE6];

  const root: ChapterTreeNode = {
    id: "n0",
    role: "main",
    fen: rootFen,
    key: keyHexOf(rootFen),
    ply: 0,
    turn: "w",
    isOurTurn: false,
    move: null,
    trap: null,
    games: 4242,
    share: 1,
    rootShare: 1,
    results: { white: 1800, draws: 1200, black: 1242 },
    stockfish: null,
    maia: null,
    practicalScore: null,
    transposesTo: null,
    transposesToKey: null,
    stopReason: null,
    children: [bf4, bg5],
  };

  const tree: ChapterTree = {
    kind: "ai-chapter-tree",
    version: 1,
    source: "xd",
    rootLine: ROOT_LINE,
    rootMoves,
    startFen: rootFen,
    rootKey: keyHexOf(rootFen),
    side: "black",
    level: "beginner",
    eloLabel: "u1600",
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
      maiaFloorNote: "Maia floor note.",
    },
    stats: {
      nodes: 7,
      leaves: 3,
      transpositions: 0,
      traps: 1,
      popularTraps: 0,
      refutationNodes: 1,
      stockfishEvaluations: 7,
      maiaEvaluations: 7,
      xdPositions: 5,
    },
    root,
  };
  return { tree, uciByLabel };
}

test("buildChapterReportExport emits context, lines with roles and comments, traps, thresholds and metrics", () => {
  const { tree, uciByLabel } = makeTree();
  const metrics = recordLlmCall(emptyChapterRunMetrics("2026-12-06T00:00:00.000Z"), {
    promptTokens: 1000,
    completionTokens: 500,
    totalTokens: 1500,
    cost: 0.0123,
  });
  const exported = buildChapterReportExport({
    tree,
    comments: {
      root: "Root comment.",
      [uciByLabel.Bg5]: "Deviation comment.",
    },
    courseId: "course-uuid-1",
    courseTitle: "Dutch for Black",
    language: "pt-br",
    chapterTitle: "Leningrad Dutch",
    budgetPreset: CHAPTER_BUDGET_PRESETS.medium,
    packMaxBytes: 120 * 1024,
    metrics,
    validationReport: { passed: 5, regenerated: 1, flagged: 0, total: 6, nodes: {} },
    exportedAt: "2026-12-06T12:00:00.000Z",
  });

  assert.equal(exported.kind, "ai-chapter-report-export");
  assert.equal(exported.version, 1);
  assert.equal(exported.context.rootLine, ROOT_LINE);
  assert.equal(exported.context.side, "black");
  assert.equal(exported.context.level, "beginner");
  assert.equal(exported.context.eloLabel, "u1600");
  assert.equal(exported.context.profile, "pratica");
  assert.equal(exported.context.language, "pt-br");
  assert.equal(exported.context.courseId, "course-uuid-1");
  assert.deepEqual(exported.context.rootMoves, ["d4", "f5", "c4", "Nf6", "Nc3", "g6", "Nf3", "Bg7"]);
  assert.equal(exported.stats.rootGames, 4242);
  assert.equal(exported.stats.lines, 3);

  assert.equal(exported.thresholds.minOpponentShare, 0.05);
  assert.equal(exported.thresholds.minMaiaProb, 0.05);
  assert.equal(exported.thresholds.minExpectedScoreLoss, 0.1);
  assert.deepEqual(exported.thresholds.budget, { preset: "medium", maxDepth: 12, maxNodes: 180, maxLines: 20 });

  assert.equal(exported.traps.length, 1);
  assert.equal(exported.traps[0].label, "6.Ne5");
  assert.equal(exported.traps[0].maiaProb, 0.12);
  assert.equal(exported.traps[0].maiaProbPct, 12);
  assert.equal(exported.traps[0].expectedScoreLoss, 0.2);
  assert.equal(exported.traps[0].refutationMove.san, "d6");

  const allMoves = exported.lines.flatMap((line) => line.moves);
  const byLabel = new Map(allMoves.filter((m) => m.label).map((m) => [m.label, m]));
  assert.equal(byLabel.get("5.Bf4")?.role, "main");
  assert.equal(byLabel.get("5.Bg5")?.role, "deviation");
  assert.equal(byLabel.get("5.Bg5")?.comment, "Deviation comment.");
  assert.equal(byLabel.get("5.Bg5")?.nodeId, uciByLabel.Bg5);
  assert.equal(byLabel.get("6.Ne5")?.role, "trap");
  const trapLine = exported.lines.find((line) => line.isTrap);
  assert.equal(trapLine?.moves[trapLine.moves.length - 1]?.role, "refutation");
  assert.equal(exported.lines[0].moves[0].nodeId, "root");
  assert.equal(exported.lines[0].moves[0].comment, "Root comment.");

  const mainLine = exported.lines.find((line) => line.isMain);
  assert.ok(mainLine);
  assert.deepEqual(
    mainLine.moves.filter((m) => m.san).map((m) => m.san),
    ["Bf4", "e6", "e3", "d6"],
  );
  assert.ok(exported.lines.some((line) => line.isTrap));

  assert.equal(exported.metrics?.llmCalls, 1);
  assert.equal(exported.metrics?.cost, 0.0123);
  assert.deepEqual(exported.validation, {
    passed: 5,
    regenerated: 1,
    flagged: 0,
    stillFailing: 0,
    total: 6,
  });
});
