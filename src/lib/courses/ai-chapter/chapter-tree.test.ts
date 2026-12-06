import assert from "node:assert/strict";
import test from "node:test";
import { Chess } from "chess.js";
import { bookKey } from "@/src/chess/opening-book";
import type { PositionEval } from "@/src/chess/review-engine";
import { HISTORY_LENGTH } from "@/src/engine/maia/encode";
import { PROFILE_DEFAULT_CONCESSION_CP } from "@/src/lib/prep-v2/practical-search";
import { buildChapterPack } from "./chapter-pack.ts";
import {
  COURSE_PROFILE_CONCESSION_CP,
  COURSE_PROFILE_TRAP_CONFIG,
  buildChapterTree,
  flattenChapterTree,
  lineExpectedScoreStm,
  maiaEloForLevel,
  opponentMoveLoss,
  mateFromWhitePawns,
  practicalScore,
  type BuildChapterTreeInput,
  type ChapterTree,
  type ChapterTreeDeps,
  type ChapterTreeNode,
  type ChapterXdPosition,
} from "./chapter-tree.ts";

const ROOT_SEQ = ["d4", "f5", "c4", "Nf6", "Nc3", "g6", "Nf3", "Bg7"];
const LENINGRAD = "1. d4 f5 2. c4 Nf6 3. Nc3 g6 4. Nf3 Bg7";

function keyHexOf(fen: string): string {
  return bookKey(fen).toString(16).padStart(16, "0");
}

function fenAfter(sans: readonly string[]): string {
  const board = new Chess();
  for (const san of sans) board.move(san);
  return board.fen();
}

function keyAfter(sans: readonly string[]): string {
  return keyHexOf(fenAfter(sans));
}

type FakeMoveSpec = { san: string; games: number; white: number; draws: number; black: number };

function xdPosition(seq: readonly string[], moves: FakeMoveSpec[]): ChapterXdPosition {
  const fen = fenAfter(seq);
  const board = new Chess(fen);
  const legal = new Map(board.moves({ verbose: true }).map((m) => [m.san, m]));
  return {
    total: moves.reduce((sum, m) => sum + m.games, 0),
    white: moves.reduce((sum, m) => sum + m.white, 0),
    draws: moves.reduce((sum, m) => sum + m.draws, 0),
    black: moves.reduce((sum, m) => sum + m.black, 0),
    moves: moves.map((m) => {
      const legalMove = legal.get(m.san);
      assert.ok(legalMove, `fixture move ${m.san} must be legal after ${seq.join(" ")}`);
      return { uci: legalMove.lan, san: m.san, games: m.games, white: m.white, draws: m.draws, black: m.black };
    }),
  };
}

type SfSpec = { san: string; cp: number; wdl?: readonly [number, number, number] };
type MaiaSpec = { san: string; prob: number };

/** Fixture lines: `cp` is from the side to move's point of view, like Stockfish's UCI output. */
function sfLines(fen: string, specs: SfSpec[]): PositionEval["lines"] {
  const board = new Chess(fen);
  const flip = board.turn() === "w" ? 1 : -1;
  const legal = new Map(board.moves({ verbose: true }).map((m) => [m.san, m]));
  return specs.map((spec) => {
    const legalMove = legal.get(spec.san);
    assert.ok(legalMove, `fixture Stockfish move ${spec.san} must be legal at ${fen}`);
    return {
      whitePawns: (spec.cp * flip) / 100,
      ...(spec.wdl ? { wdl: spec.wdl } : {}),
      uci: legalMove.lan,
      pv: [legalMove.lan],
    };
  });
}

function maiaMoves(fen: string, specs: MaiaSpec[]): Array<{ uci: string; prob: number }> {
  const board = new Chess(fen);
  const legal = new Map(board.moves({ verbose: true }).map((m) => [m.san, m]));
  return specs.map((spec) => {
    const legalMove = legal.get(spec.san);
    assert.ok(legalMove, `fixture Maia move ${spec.san} must be legal at ${fen}`);
    return { uci: legalMove.lan, prob: spec.prob };
  });
}

function makeDeps(options: {
  xd: Map<string, ChapterXdPosition>;
  sfBySeq?: Map<string, SfSpec[]>;
  maiaBySeq?: Map<string, MaiaSpec[]>;
  xdCalls?: string[];
  sfCalls?: string[];
  maiaCalls?: string[];
  maiaHistories?: string[][];
  failStockfishAt?: Set<string>;
}): ChapterTreeDeps {
  const sfBySeq = options.sfBySeq ?? new Map();
  const maiaBySeq = options.maiaBySeq ?? new Map();
  return {
    xd: async (fen) => {
      options.xdCalls?.push(fen);
      return options.xd.get(keyHexOf(fen)) ?? { total: 0, white: 0, draws: 0, black: 0, moves: [] };
    },
    stockfish: async (fen) => {
      const key = keyHexOf(fen);
      options.sfCalls?.push(key);
      if (options.failStockfishAt?.has(key)) throw new Error("engine crashed");
      const specs = sfBySeq.get(key);
      if (specs) return { depth: 18, lines: sfLines(fen, specs) };
      const board = new Chess(fen);
      const flip = board.turn() === "w" ? 1 : -1;
      const legal = board.moves({ verbose: true }).slice(0, 3);
      return {
        depth: 18,
        lines: legal.map((m, i) => ({ whitePawns: ((20 - i * 20) * flip) / 100, uci: m.lan, pv: [m.lan] })),
      };
    },
    maia: async (fens, request) => {
      void request;
      const fen = fens[fens.length - 1];
      const key = keyHexOf(fen);
      options.maiaHistories?.push([...fens]);
      options.maiaCalls?.push(key);
      const custom = maiaBySeq.get(key);
      if (custom) {
        return {
          moves: maiaMoves(fen, custom),
          chances: { white: 0.4, draw: 0.3, black: 0.3 },
          inferenceMs: 1,
        };
      }
      const board = new Chess(fen);
      const probs = [0.5, 0.3, 0.2];
      return {
        moves: board.moves({ verbose: true }).slice(0, 3).map((m, i) => ({ uci: m.lan, prob: probs[i] })),
        chances: { white: 0.4, draw: 0.3, black: 0.3 },
        inferenceMs: 1,
      };
    },
  };
}

function sfMap(entries: Array<[readonly string[], SfSpec[]]>): Map<string, SfSpec[]> {
  return new Map(entries.map(([seq, specs]) => [keyAfter(seq), specs]));
}

function maiaMap(entries: Array<[readonly string[], MaiaSpec[]]>): Map<string, MaiaSpec[]> {
  return new Map(entries.map(([seq, specs]) => [keyAfter(seq), specs]));
}

function leningradDeps(
  extra: { xdCalls?: string[]; sfCalls?: string[]; maiaCalls?: string[]; maiaHistories?: string[][]; failStockfishAt?: Set<string> } = {},
): ChapterTreeDeps {
  const bg5 = [...ROOT_SEQ, "Bg5"];
  const bf4 = [...ROOT_SEQ, "Bf4"];
  const e3 = [...ROOT_SEQ, "e3"];
  const g3 = [...ROOT_SEQ, "g3"];
  const xd = new Map<string, ChapterXdPosition>([
    [keyAfter(ROOT_SEQ), xdPosition(ROOT_SEQ, [
      { san: "Bg5", games: 4120, white: 1650, draws: 1420, black: 1050 },
      { san: "Bf4", games: 2980, white: 1100, draws: 1050, black: 830 },
      { san: "e3", games: 1740, white: 650, draws: 620, black: 470 },
      { san: "g3", games: 860, white: 300, draws: 330, black: 230 },
      { san: "h3", games: 210, white: 80, draws: 70, black: 60 },
    ])],
    [keyAfter(bg5), xdPosition(bg5, [
      { san: "Ne4", games: 900, white: 300, draws: 250, black: 350 },
      { san: "d6", games: 1400, white: 520, draws: 480, black: 400 },
      { san: "h6", games: 700, white: 260, draws: 230, black: 210 },
      { san: "e6", games: 620, white: 230, draws: 210, black: 180 },
      { san: "Nh5", games: 500, white: 190, draws: 170, black: 140 },
    ])],
    [keyAfter(bf4), xdPosition(bf4, [
      { san: "e6", games: 1100, white: 420, draws: 380, black: 300 },
      { san: "d6", games: 900, white: 300, draws: 320, black: 280 },
      { san: "Ne4", games: 700, white: 180, draws: 170, black: 350 },
      { san: "c6", games: 280, white: 110, draws: 90, black: 80 },
    ])],
    [keyAfter(e3), xdPosition(e3, [
      { san: "e6", games: 900, white: 320, draws: 330, black: 250 },
      { san: "d5", games: 600, white: 210, draws: 220, black: 170 },
      { san: "Ne4", games: 240, white: 90, draws: 80, black: 70 },
    ])],
    [keyAfter(g3), xdPosition(g3, [
      { san: "d6", games: 500, white: 180, draws: 170, black: 150 },
      { san: "e6", games: 360, white: 140, draws: 120, black: 100 },
    ])],
    [keyAfter([...bg5, "Ne4"]), xdPosition([...bg5, "Ne4"], [
      { san: "Nxe4", games: 480, white: 200, draws: 160, black: 120 },
      { san: "e3", games: 260, white: 90, draws: 110, black: 60 },
      { san: "Bd2", games: 160, white: 60, draws: 55, black: 45 },
    ])],
    [keyAfter([...bf4, "d6"]), xdPosition([...bf4, "d6"], [
      { san: "e3", games: 400, white: 170, draws: 140, black: 90 },
      { san: "Bg5", games: 300, white: 120, draws: 110, black: 70 },
      { san: "Bd2", games: 200, white: 80, draws: 70, black: 50 },
    ])],
    [keyAfter([...e3, "d5"]), xdPosition([...e3, "d5"], [
      { san: "g3", games: 300, white: 120, draws: 110, black: 70 },
      { san: "Bd2", games: 200, white: 80, draws: 70, black: 50 },
      { san: "h3", games: 100, white: 40, draws: 35, black: 25 },
    ])],
    [keyAfter([...g3, "d6"]), xdPosition([...g3, "d6"], [
      { san: "e3", games: 250, white: 100, draws: 90, black: 60 },
      { san: "e4", games: 150, white: 60, draws: 50, black: 40 },
      { san: "Bd2", games: 100, white: 40, draws: 35, black: 25 },
    ])],
  ]);
  return makeDeps({
    xd,
    sfBySeq: sfMap([
      [[...bg5], [{ san: "Ne4", cp: 30 }, { san: "d6", cp: 10 }, { san: "h6", cp: -20 }]],
      [[...bf4], [{ san: "e6", cp: 0 }, { san: "d6", cp: -10 }, { san: "Ne4", cp: -80 }]],
      [[...e3], [{ san: "e6", cp: 10 }, { san: "d5", cp: 0 }]],
      [[...g3], [{ san: "d6", cp: 5 }, { san: "e6", cp: 0 }]],
    ]),
    ...extra,
  });
}

function baseInput(overrides: Partial<BuildChapterTreeInput> = {}): BuildChapterTreeInput {
  return {
    rootLine: LENINGRAD,
    side: "black",
    level: "intermediate",
    profile: "pratica",
    budget: { maxDepth: 3, maxNodes: 250 },
    ...overrides,
  };
}

function childBySan(node: ChapterTreeNode, san: string): ChapterTreeNode {
  const child = node.children.find((c) => c.move?.san === san);
  assert.ok(child, `expected child ${san}, got ${node.children.map((c) => c.move?.san).join(",")}`);
  return child;
}

function pathBySans(root: ChapterTreeNode, sans: readonly string[]): ChapterTreeNode {
  return sans.reduce<ChapterTreeNode>((node, san) => childBySan(node, san), root);
}

test("course concession table is separate from prep (armadilha 100 here, unbounded in prep)", () => {
  assert.deepEqual(COURSE_PROFILE_CONCESSION_CP, { solida: 20, pratica: 60, armadilha: 100 });
  // The prep table is unchanged: its armadilha concession is still unbounded.
  assert.equal(PROFILE_DEFAULT_CONCESSION_CP.solida, 20);
  assert.equal(PROFILE_DEFAULT_CONCESSION_CP.pratica, 60);
  assert.equal(PROFILE_DEFAULT_CONCESSION_CP.armadilha, Number.POSITIVE_INFINITY);
});

test("level -> Maia Elo mapping records the Elo actually used", () => {
  assert.deepEqual(maiaEloForLevel("beginner"), { label: "u1600", elo: 1800 });
  assert.deepEqual(maiaEloForLevel("intermediate"), { label: "1600-2000", elo: 1800 });
  assert.deepEqual(maiaEloForLevel("advanced"), { label: "2000+", elo: 2200 });
});

test("Leningrad: white opponent moves 5.Bg5/5.Bf4/5.e3 (most played first), one black reply each", async () => {
  const tree: ChapterTree = await buildChapterTree(baseInput(), leningradDeps());

  assert.equal(tree.kind, "ai-chapter-tree");
  assert.equal(tree.source, "xd");
  assert.deepEqual(tree.rootMoves, ROOT_SEQ);
  assert.equal(tree.side, "black");
  assert.equal(tree.maiaElo, 1800);
  assert.equal(tree.eloLabel, "1600-2000");
  assert.equal(tree.concessionCp, 60);
  assert.equal(tree.root.move, null);
  assert.equal(tree.root.isOurTurn, false);
  assert.equal(tree.root.games, 9910);
  assert.equal(tree.root.share, 1);
  assert.deepEqual(tree.root.results, { white: 3780, draws: 3490, black: 2640 });

  // Opponent children: share >= 5% at the root, ordered by games descending.
  assert.deepEqual(tree.root.children.map((c) => c.move?.san), ["Bg5", "Bf4", "e3", "g3"]);
  assert.ok(tree.root.children.every((c) => c.move?.by === "opponent"));

  const bg5 = childBySan(tree.root, "Bg5");
  assert.equal(bg5.games, 4120);
  assert.ok(Math.abs(bg5.share - 4120 / 9910) < 1e-12);
  assert.ok(Math.abs(bg5.rootShare - 4120 / 9910) < 1e-12);
  assert.deepEqual(bg5.results, { white: 1650, draws: 1420, black: 1050 });
  assert.equal(bg5.isOurTurn, true);

  // Exactly one our move per branch, preferring the best practical score
  // within the concession over raw popularity / Stockfish order.
  assert.equal(bg5.children.length, 1);
  assert.equal(bg5.children[0].move?.san, "Ne4");
  assert.equal(bg5.children[0].move?.by, "our");

  const bf4 = childBySan(tree.root, "Bf4");
  assert.equal(bf4.children.length, 1);
  // Ne4 has the best database score for Black but concedes 80 cp > pratica 60,
  // so it is excluded; between e6/d6 the practical score picks d6.
  assert.equal(bf4.children[0].move?.san, "d6");

  const ne4 = bg5.children[0];
  assert.deepEqual(ne4.children.map((c) => c.move?.san), ["Nxe4", "e3", "Bd2"]);

  // Every node, leaves included, carries games, results, Stockfish and Maia.
  for (const node of flattenChapterTree(tree.root)) {
    assert.ok(node.games > 0, `node ${node.id} (${node.move?.san ?? "root"}) needs a game count`);
    assert.equal(node.results.white + node.results.draws + node.results.black, node.games);
    assert.ok(node.stockfish, `node ${node.id} (${node.move?.san ?? "root"}) needs a Stockfish eval`);
    assert.ok(node.maia, `node ${node.id} (${node.move?.san ?? "root"}) needs Maia probabilities`);
    assert.equal(node.maia?.elo, 1800);
    assert.ok((node.maia?.moves.length ?? 0) > 0);
    assert.equal(node.key.length, 16);
  }
  assert.equal(bg5.stockfish?.lines[0]?.san, "Ne4");
  assert.deepEqual(bg5.stockfish?.principalVariation, ["Ne4"]);
  // Scores are stored from White's point of view: +30 cp for Black is -0.30.
  assert.equal(bg5.stockfish?.lines[0]?.whitePawns, -0.3);
  assert.ok(bg5.children[0].practicalScore !== null);

  assert.equal(tree.stats.transpositions, 0);
  assert.ok(tree.stats.nodes >= 10);
});

test("armadilha profile (100 cp) admits the trapping Ne4 that pratica excludes", async () => {
  const tree = await buildChapterTree(baseInput({ profile: "armadilha" }), leningradDeps());
  assert.equal(tree.concessionCp, 100);
  const bf4 = pathBySans(tree.root, ["Bf4"]);
  assert.equal(bf4.children[0]?.move?.san, "Ne4");
});

test("advanced level records Maia Elo 2200 on the tree and nodes", async () => {
  const tree = await buildChapterTree(
    baseInput({ level: "advanced", budget: { maxDepth: 1, maxNodes: 10 } }),
    leningradDeps(),
  );
  assert.equal(tree.maiaElo, 2200);
  assert.equal(tree.eloLabel, "2000+");
  assert.ok(flattenChapterTree(tree.root).every((n) => n.maia?.elo === 2200));
});

test("depth budget stops lines with max_depth leaves", async () => {
  const tree = await buildChapterTree(baseInput({ budget: { maxDepth: 1, maxNodes: 250 } }), leningradDeps());
  assert.equal(tree.stats.nodes, 5);
  assert.ok(tree.root.children.every((c) => c.stopReason === "max_depth" && c.children.length === 0));
});

test("node budget caps creation and marks frontier leaves max_nodes", async () => {
  const tree = await buildChapterTree(baseInput({ budget: { maxDepth: 3, maxNodes: 3 } }), leningradDeps());
  assert.equal(tree.stats.nodes, 3);
  assert.deepEqual(tree.root.children.map((c) => c.move?.san), ["Bg5", "Bf4"]);
  assert.ok(tree.root.children.every((c) => c.stopReason === "max_nodes"));
});

test("a move below the minimum games sample ends the line out_of_theory", async () => {
  const xd = new Map<string, ChapterXdPosition>([
    [keyAfter([]), xdPosition([], [
      { san: "e4", games: 285, white: 110, draws: 100, black: 75 },
      { san: "d4", games: 15, white: 5, draws: 5, black: 5 },
    ])],
    [keyAfter(["e4"]), xdPosition(["e4"], [
      { san: "c5", games: 285, white: 100, draws: 100, black: 85 },
    ])],
  ]);
  const deps = makeDeps({ xd, sfBySeq: sfMap([[["e4"], [{ san: "c5", cp: 10 }]]]) });
  const tree = await buildChapterTree(
    { rootLine: "", side: "black", level: "beginner", profile: "pratica", budget: { maxDepth: 2, maxNodes: 50 } },
    deps,
  );
  const d4 = childBySan(tree.root, "d4");
  assert.equal(d4.games, 15);
  assert.equal(d4.stopReason, "out_of_theory");
  assert.equal(d4.children.length, 0);
  const e4 = childBySan(tree.root, "e4");
  assert.equal(e4.children[0]?.move?.san, "c5");
});

test("transposition: the second path to a position ends there and points at the first node", async () => {
  // Branch A and B reach the same position only at ply 6 (after ...d5 / ...e6
  // respectively); at ply 5 Black's pawns still differ (e6 vs d5).
  const a = ["d4", "Nf6", "c4", "e6", "Nf3"];
  const b = ["d4", "Nf6", "Nf3", "d5", "c4"];
  const xd = new Map<string, ChapterXdPosition>([
    [keyAfter([]), xdPosition([], [
      { san: "d4", games: 600, white: 250, draws: 200, black: 150 },
      { san: "Nf3", games: 400, white: 160, draws: 140, black: 100 },
    ])],
    [keyAfter(["d4"]), xdPosition(["d4"], [
      { san: "Nf6", games: 400, white: 150, draws: 140, black: 110 },
      { san: "d5", games: 200, white: 80, draws: 70, black: 50 },
    ])],
    [keyAfter(["d4", "Nf6"]), xdPosition(["d4", "Nf6"], [
      { san: "c4", games: 260, white: 100, draws: 90, black: 70 },
      { san: "Nf3", games: 140, white: 50, draws: 50, black: 40 },
    ])],
    [keyAfter(["d4", "Nf6", "c4"]), xdPosition(["d4", "Nf6", "c4"], [
      { san: "e6", games: 180, white: 70, draws: 60, black: 50 },
      { san: "d5", games: 80, white: 30, draws: 30, black: 20 },
    ])],
    [keyAfter(["d4", "Nf6", "Nf3"]), xdPosition(["d4", "Nf6", "Nf3"], [
      { san: "d5", games: 100, white: 35, draws: 35, black: 30 },
      { san: "e6", games: 40, white: 15, draws: 15, black: 10 },
    ])],
    [keyAfter(["d4", "Nf6", "c4", "e6"]), xdPosition(["d4", "Nf6", "c4", "e6"], [
      { san: "Nf3", games: 120, white: 45, draws: 45, black: 30 },
      { san: "Nc3", games: 60, white: 25, draws: 20, black: 15 },
    ])],
    [keyAfter(["d4", "Nf6", "Nf3", "d5"]), xdPosition(["d4", "Nf6", "Nf3", "d5"], [
      { san: "c4", games: 70, white: 25, draws: 25, black: 20 },
      { san: "Nc3", games: 30, white: 12, draws: 10, black: 8 },
    ])],
    [keyAfter(a), xdPosition(a, [
      { san: "d5", games: 90, white: 30, draws: 35, black: 25 },
      { san: "c6", games: 30, white: 12, draws: 10, black: 8 },
    ])],
    [keyAfter(b), xdPosition(b, [
      { san: "e6", games: 50, white: 18, draws: 17, black: 15 },
      { san: "c6", games: 20, white: 8, draws: 7, black: 5 },
    ])],
  ]);
  const sfCalls: string[] = [];
  const maiaCalls: string[] = [];
  const deps = makeDeps({
    xd,
    sfCalls,
    maiaCalls,
    sfBySeq: sfMap([
      [["d4"], [{ san: "Nf6", cp: 20 }, { san: "d5", cp: 0 }]],
      [["d4", "Nf6", "c4"], [{ san: "e6", cp: 10 }, { san: "d5", cp: 0 }]],
      [["d4", "Nf6", "Nf3"], [{ san: "d5", cp: 10 }, { san: "e6", cp: 0 }]],
      [a, [{ san: "d5", cp: 10 }, { san: "c6", cp: 0 }]],
      [b, [{ san: "e6", cp: 10 }, { san: "c6", cp: 0 }]],
    ]),
  });
  const tree = await buildChapterTree(
    { rootLine: "", side: "black", level: "beginner", profile: "pratica", budget: { maxDepth: 6, maxNodes: 250 } },
    deps,
  );

  const first = pathBySans(tree.root, ["d4", "Nf6", "c4", "e6", "Nf3", "d5"]);
  const second = pathBySans(tree.root, ["d4", "Nf6", "Nf3", "d5", "c4", "e6"]);
  assert.equal(first.key, second.key);
  assert.equal(first.transposesTo, null);
  assert.equal(first.stopReason, "max_depth");
  assert.equal(second.transposesTo, first.id);
  assert.equal(second.transposesToKey, first.key);
  assert.equal(second.stopReason, "transposition");
  assert.equal(second.children.length, 0);
  assert.equal(tree.stats.transpositions, 1);

  // Evaluations are cached by bookKey: the transposed position is evaluated once.
  assert.equal(sfCalls.filter((k) => k === first.key).length, 1);
  assert.equal(maiaCalls.filter((k) => k === first.key).length, 1);
});

test("output is a plain JSON tree (no bigint / class instances)", async () => {
  const tree = await buildChapterTree(baseInput({ budget: { maxDepth: 1, maxNodes: 10 } }), leningradDeps());
  const roundTripped = JSON.parse(JSON.stringify(tree)) as ChapterTree;
  assert.equal(roundTripped.root.key, tree.root.key);
  assert.equal(roundTripped.root.children[0].move?.san, "Bg5");
  assert.equal(roundTripped.stats.nodes, tree.stats.nodes);
});

test("each profile picks a different move in the same position (solida / pratica / armadilha)", async () => {
  // After 1.e4 e5, White to move. Engine order Nf3 > Bc4 > f4 > Qh5, database
  // score the other way round: a wider concession admits a more practical move.
  const seq = ["e4", "e5"];
  const xd = new Map<string, ChapterXdPosition>([
    [keyAfter(seq), xdPosition(seq, [
      { san: "Nf3", games: 100, white: 45, draws: 24, black: 31 },
      { san: "Bc4", games: 100, white: 55, draws: 16, black: 29 },
      { san: "f4", games: 100, white: 65, draws: 10, black: 25 },
      { san: "Qh5", games: 100, white: 75, draws: 10, black: 15 },
    ])],
  ]);
  const sfBySeq = sfMap([[seq, [
    { san: "Nf3", cp: 30 },
    { san: "Bc4", cp: -10 },
    { san: "f4", cp: -50 },
    { san: "Qh5", cp: -90 },
  ]]]);
  const pick = async (profile: BuildChapterTreeInput["profile"]) => {
    const tree = await buildChapterTree(
      { rootLine: "1.e4 e5", side: "white", level: "beginner", profile, budget: { maxDepth: 1, maxNodes: 10 } },
      makeDeps({ xd, sfBySeq }),
    );
    return tree.root.children[0]?.move?.san;
  };
  assert.equal(await pick("solida"), "Nf3");
  assert.equal(await pick("pratica"), "Bc4");
  assert.equal(await pick("armadilha"), "f4");
});

test("practical score needs a sample: one lucky game does not beat a well-tested move", async () => {
  const seq = ["e4", "e5"];
  const xd = new Map<string, ChapterXdPosition>([
    [keyAfter(seq), xdPosition(seq, [
      { san: "Nf3", games: 500, white: 230, draws: 90, black: 180 },
      { san: "Bc4", games: 1, white: 1, draws: 0, black: 0 },
    ])],
  ]);
  const sfBySeq = sfMap([[seq, [{ san: "Nf3", cp: 30 }, { san: "Bc4", cp: 20 }]]]);
  const input: BuildChapterTreeInput = {
    rootLine: "1.e4 e5", side: "white", level: "beginner", profile: "pratica", budget: { maxDepth: 1, maxNodes: 10 },
  };
  const sampled = await buildChapterTree(input, makeDeps({ xd, sfBySeq }));
  assert.equal(sampled.root.children[0]?.move?.san, "Nf3");
  assert.equal(sampled.minPracticalGames, 10);
  assert.equal(sampled.root.children[0]?.practicalScore, 0.55);
  // Without the minimum sample the 1-game 100% move would win.
  const raw = await buildChapterTree({ ...input, minPracticalGames: 0 }, makeDeps({ xd, sfBySeq }));
  assert.equal(raw.root.children[0]?.move?.san, "Bc4");

  assert.equal(practicalScore(undefined, "white", 10), null);
  assert.equal(practicalScore({ games: 9, white: 9, draws: 0, black: 0 }, "white", 10), null);
  assert.equal(practicalScore({ games: 4, white: 0, draws: 2, black: 2 }, "black", 0), 0.75);
});

test("a Stockfish failure leaves that node without an eval instead of aborting the chapter", async () => {
  const bg5 = keyAfter([...ROOT_SEQ, "Bg5"]);
  const e3 = keyAfter([...ROOT_SEQ, "e3"]);
  const tree = await buildChapterTree(
    baseInput({ budget: { maxDepth: 2, maxNodes: 50 } }),
    leningradDeps({ failStockfishAt: new Set([bg5, e3]) }),
  );
  const bg5Node = childBySan(tree.root, "Bg5");
  assert.equal(bg5Node.stockfish, null);
  assert.ok(bg5Node.maia);
  // Our turn without an engine eval: the line ends there, explained.
  assert.equal(bg5Node.stopReason, "no_engine_eval");
  assert.equal(bg5Node.children.length, 0);
  assert.equal(childBySan(tree.root, "Bf4").children[0]?.move?.san, "d6");
});

test("cancelling the build rejects instead of returning a partial tree", async () => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(buildChapterTree(baseInput({ signal: controller.signal }), leningradDeps()));
});

test("Maia receives the move history (oldest first, current position last)", async () => {
  const maiaHistories: string[][] = [];
  await buildChapterTree(baseInput({ budget: { maxDepth: 1, maxNodes: 10 } }), leningradDeps({ maiaHistories }));
  const rootFen = fenAfter(ROOT_SEQ);
  const rootHistory = maiaHistories.find((fens) => fens[fens.length - 1] === rootFen);
  assert.ok(rootHistory);
  assert.equal(rootHistory.length, HISTORY_LENGTH);
  assert.equal(rootHistory[HISTORY_LENGTH - 2], fenAfter(ROOT_SEQ.slice(0, -1)));

  const bg5Fen = fenAfter([...ROOT_SEQ, "Bg5"]);
  const bg5History = maiaHistories.find((fens) => fens[fens.length - 1] === bg5Fen);
  assert.ok(bg5History);
  assert.equal(bg5History.length, HISTORY_LENGTH);
  assert.equal(bg5History[HISTORY_LENGTH - 2], rootFen);
});

test("a FEN root is accepted and rejects invalid lines and budgets", async () => {
  const fen = fenAfter(ROOT_SEQ);
  const tree = await buildChapterTree(baseInput({ rootLine: fen, budget: { maxDepth: 1, maxNodes: 10 } }), leningradDeps());
  assert.equal(tree.rootKey, keyAfter(ROOT_SEQ));
  assert.deepEqual(tree.rootMoves, []);
  assert.deepEqual(tree.root.children.map((c) => c.move?.san), ["Bg5", "Bf4", "e3", "g3"]);

  await assert.rejects(buildChapterTree(baseInput({ rootLine: "1.d4 Ke7 2.Qxh7" }), leningradDeps()), /Invalid move/);
  await assert.rejects(buildChapterTree(baseInput({ budget: { maxDepth: -1 } }), leningradDeps()), /maxDepth/);
  await assert.rejects(buildChapterTree(baseInput({ budget: { maxNodes: 0 } }), leningradDeps()), /maxNodes/);
});

test("mate scores decode from White's pawns", () => {
  assert.equal(mateFromWhitePawns(9990), 1);
  assert.equal(mateFromWhitePawns(-9980), -2);
  assert.equal(mateFromWhitePawns(3.5), null);
});

// --- SIG-1668: traps with Maia and Stockfish ---

test("Leningrad trap: 7.Ne5 appears as a trap after 5.Bg5 Ne4 6.Nxe4 fxe4 with refutation winning the knight", async () => {
  const bg5 = [...ROOT_SEQ, "Bg5"];
  const ne4 = [...bg5, "Ne4"];
  const nxe4 = [...ne4, "Nxe4"];
  const fxe4 = [...nxe4, "fxe4"];
  const ne5 = [...fxe4, "Ne5"];
  const d6 = [...ne5, "d6"];
  const qa4 = [...d6, "Qa4+"];
  const c6 = [...qa4, "c6"];
  const nxc6 = [...c6, "Nxc6"];
  const bxc6 = [...nxc6, "bxc6"];

  const xd = new Map<string, ChapterXdPosition>([
    [keyAfter(ROOT_SEQ), xdPosition(ROOT_SEQ, [
      { san: "Bg5", games: 1000, white: 400, draws: 320, black: 280 },
    ])],
    [keyAfter(bg5), xdPosition(bg5, [
      { san: "Ne4", games: 600, white: 200, draws: 180, black: 220 },
    ])],
    [keyAfter(ne4), xdPosition(ne4, [
      { san: "Nxe4", games: 500, white: 190, draws: 160, black: 150 },
    ])],
    [keyAfter(nxe4), xdPosition(nxe4, [
      { san: "fxe4", games: 480, white: 170, draws: 150, black: 160 },
    ])],
    // 7.Ne5 is NOT in XD (or has 0 games); only the main move 7.Nd2 is popular.
    [keyAfter(fxe4), xdPosition(fxe4, [
      { san: "Nd2", games: 400, white: 160, draws: 130, black: 110 },
    ])],
  ]);

  const sfBySeq = sfMap([
    [bg5, [{ san: "Ne4", cp: 20, wdl: [380, 420, 200] }]],
    [nxe4, [{ san: "fxe4", cp: 15, wdl: [360, 440, 200] }]],
    // 7.Ne5 is also NOT in White's MultiPV at 6...fxe4, so it must be evaluated after the move.
    [fxe4, [
      { san: "Nd2", cp: 35, wdl: [450, 350, 200] },
      { san: "Ng1", cp: -20, wdl: [250, 450, 300] },
    ]],
    // After 7.Ne5?, Black's refutation 7...d6 traps the knight (Black ES = 0.875 -> White ES = 0.125; loss = 0.50).
    [ne5, [{ san: "d6", cp: 320, wdl: [800, 150, 50] }]],
    [d6, [{ san: "Qa4+", cp: -320, wdl: [50, 150, 800] }]],
    [qa4, [{ san: "c6", cp: 320, wdl: [800, 150, 50] }]],
    [c6, [{ san: "Nxc6", cp: -320, wdl: [50, 150, 800] }]],
    [nxc6, [{ san: "bxc6", cp: 330, wdl: [810, 140, 50] }]],
    [bxc6, [{ san: "e3", cp: -330, wdl: [50, 140, 810] }]],
  ]);

  const maiaBySeq = maiaMap([
    [ROOT_SEQ, [{ san: "Bg5", prob: 0.5 }]],
    [ne4, [{ san: "Nxe4", prob: 0.6 }]],
    [fxe4, [
      { san: "Nd2", prob: 0.52 },
      { san: "Ne5", prob: 0.18 },
    ]],
  ]);

  const tree = await buildChapterTree(
    baseInput({ budget: { maxDepth: 6, maxNodes: 250 } }),
    makeDeps({ xd, sfBySeq, maiaBySeq }),
  );

  const fxe4Node = pathBySans(tree.root, ["Bg5", "Ne4", "Nxe4", "fxe4"]);
  assert.equal(fxe4Node.role, "main");
  assert.equal(fxe4Node.trap, null);
  assert.deepEqual(fxe4Node.children.map((c) => c.move?.san), ["Nd2", "Ne5"]);

  const trapNode = childBySan(fxe4Node, "Ne5");
  assert.equal(trapNode.role, "trap");
  assert.equal(trapNode.games, 0);
  assert.ok(trapNode.trap);
  assert.equal(trapNode.trap.maiaProb, 0.18);
  assert.ok(Math.abs(trapNode.trap.expectedScoreLoss - 0.5) < 1e-9);
  assert.equal(trapNode.trap.evalSource, "wdl");
  assert.deepEqual(trapNode.trap.refutationMove, { uci: "d7d6", san: "d6" });
  assert.deepEqual(trapNode.stockfish?.lines[0]?.wdl, [800, 150, 50]);

  // Refutation plays out 7...d6 8.Qa4+ c6 9.Nxc6 bxc6 and stops once the knight is cleanly won.
  const refLeaf = pathBySans(trapNode, ["d6", "Qa4+", "c6", "Nxc6", "bxc6"]);
  assert.equal(refLeaf.role, "refutation");
  assert.equal(refLeaf.trap, null);
  assert.equal(refLeaf.stopReason, "refutation_material_won");
  assert.equal(refLeaf.children.length, 0);

  // Every main node carries role "main", every refutation step carries role "refutation".
  assert.equal(tree.root.role, "main");
  assert.equal(childBySan(fxe4Node, "Nd2").role, "main");
  assert.equal(childBySan(trapNode, "d6").role, "refutation");
  assert.equal(tree.stats.traps, 1);
  assert.equal(tree.stats.refutationNodes, 5);

  // Still plain JSON.
  const roundTripped = JSON.parse(JSON.stringify(tree)) as ChapterTree;
  const roundTrippedTrap = pathBySans(roundTripped.root, ["Bg5", "Ne4", "Nxe4", "fxe4", "Ne5"]);
  assert.equal(roundTrippedTrap.role, "trap");
  assert.equal(roundTrippedTrap.trap?.refutationMove.san, "d6");
});

test("trap loss uses expected score (WDL or whiteWinChance fallback), not centipawns, without REGRET_CALIBRATION_FACTOR", async () => {
  // Direct helper checks: WDL vs cp_fallback, White vs Black, mate scores.
  assert.deepEqual(lineExpectedScoreStm({ whitePawns: 0, wdl: [400, 400, 200] }, "w"), { score: 0.6, source: "wdl" });
  assert.deepEqual(lineExpectedScoreStm({ whitePawns: 0, wdl: [100, 200, 700] }, "b"), { score: 0.2, source: "wdl" });
  const fbWhite = lineExpectedScoreStm({ whitePawns: 2.0, wdl: null }, "w");
  const fbBlack = lineExpectedScoreStm({ whitePawns: 2.0, wdl: null }, "b");
  assert.equal(fbWhite.source, "cp_fallback");
  assert.ok(fbWhite.score > 0.65 && fbWhite.score < 0.75);
  assert.ok(Math.abs(fbWhite.score + fbBlack.score - 1) < 1e-9);
  assert.equal(lineExpectedScoreStm({ whitePawns: 9990, wdl: null }, "w").score, 1);
  assert.equal(lineExpectedScoreStm({ whitePawns: -9990, wdl: null }, "b").score, 1);

  // 1) Uncalibrated threshold: 0.12 expected-score loss MUST trigger a trap
  // (if REGRET_CALIBRATION_FACTOR = 0.5 were applied, 0.06 < 0.10 would miss it).
  const root = ["e4", "e5"];
  const xd = new Map<string, ChapterXdPosition>([
    [keyAfter(root), xdPosition(root, [
      { san: "Nf3", games: 500, white: 220, draws: 160, black: 120 },
    ])],
  ]);
  const sfBySeq = sfMap([
    [root, [{ san: "Nf3", cp: 20, wdl: [400, 400, 200] }]], // White ES = 0.60
    // After 2.Qh5, Black ES = 0.52 -> White ES = 0.48 -> loss = 0.12 >= 0.10.
    [[...root, "Qh5"], [{ san: "Nc6", cp: 15, wdl: [320, 400, 280] }]],
    [[...root, "Qh5", "Nc6"], [{ san: "Bc4", cp: -15, wdl: [280, 400, 320] }]],
    [[...root, "Qh5", "Nc6", "Bc4"], [{ san: "g6", cp: 15, wdl: [320, 400, 280] }]],
  ]);
  const maiaBySeq = maiaMap([
    [root, [{ san: "Nf3", prob: 0.6 }, { san: "Qh5", prob: 0.15 }]],
  ]);
  const uncalibrated = await buildChapterTree(
    { rootLine: "1.e4 e5", side: "black", level: "intermediate", profile: "pratica", budget: { maxDepth: 2, maxNodes: 50 } },
    makeDeps({ xd, sfBySeq, maiaBySeq }),
  );
  const qh5 = childBySan(uncalibrated.root, "Qh5");
  assert.equal(qh5.role, "trap");
  assert.ok(Math.abs((qh5.trap?.expectedScoreLoss ?? 0) - 0.12) < 1e-9);
  assert.equal(qh5.trap?.evalSource, "wdl");

  // 2) Already-lost position: huge centipawn drop (-500 -> -900 cp) but tiny WDL ES loss (0.03 -> 0.005 = 0.025 < 0.10) is NOT a trap.
  const sfAlreadyLost = sfMap([
    [root, [{ san: "Nf3", cp: -500, wdl: [10, 40, 950] }]], // White ES = 0.03
    [[...root, "Qh5"], [{ san: "Nc6", cp: 900, wdl: [990, 10, 0] }]], // Black ES = 0.995 -> White ES = 0.005 -> loss = 0.025
  ]);
  const alreadyLost = await buildChapterTree(
    { rootLine: "1.e4 e5", side: "black", level: "intermediate", profile: "pratica", budget: { maxDepth: 2, maxNodes: 50 } },
    makeDeps({ xd, sfBySeq: sfAlreadyLost, maiaBySeq }),
  );
  assert.equal(alreadyLost.stats.traps, 0);
  assert.equal(alreadyLost.root.children.find((c) => c.move?.san === "Qh5"), undefined);

  // 3) Missing WDL uses whiteWinChance fallback and records evalSource: "cp_fallback".
  const sfNoWdl = sfMap([
    [root, [{ san: "Nf3", cp: 20 }]],
    [[...root, "Qh5"], [{ san: "Nc6", cp: 250 }]],
    [[...root, "Qh5", "Nc6"], [{ san: "Bc4", cp: -250 }]],
    [[...root, "Qh5", "Nc6", "Bc4"], [{ san: "g6", cp: 250 }]],
  ]);
  const fallbackTree = await buildChapterTree(
    { rootLine: "1.e4 e5", side: "black", level: "intermediate", profile: "pratica", budget: { maxDepth: 2, maxNodes: 50 } },
    makeDeps({ xd, sfBySeq: sfNoWdl, maiaBySeq }),
  );
  const fbTrap = childBySan(fallbackTree.root, "Qh5");
  assert.equal(fbTrap.role, "trap");
  assert.equal(fbTrap.trap?.evalSource, "cp_fallback");
  assert.ok((fbTrap.trap?.expectedScoreLoss ?? 0) >= 0.10);
});

test("refutation stop rules: stable eval, max plies, terminal mate, and mid-exchange guard", async () => {
  const root = ["e4", "e5"];
  const xd = new Map<string, ChapterXdPosition>([
    [keyAfter(root), xdPosition(root, [
      { san: "Nf3", games: 500, white: 220, draws: 160, black: 120 },
    ])],
  ]);
  const maiaBySeq = maiaMap([
    [root, [{ san: "Nf3", prob: 0.6 }, { san: "Qh5", prob: 0.2 }]],
  ]);

  // 1) Stable eval: after 2 plies in a quiet position with delta <= 0.03, stops with refutation_stable.
  const stableTree = await buildChapterTree(
    { rootLine: "1.e4 e5", side: "black", level: "intermediate", profile: "pratica", budget: { maxDepth: 2, maxNodes: 50 } },
    makeDeps({
      xd,
      maiaBySeq,
      sfBySeq: sfMap([
        [root, [{ san: "Nf3", cp: 20, wdl: [400, 400, 200] }]],
        [[...root, "Qh5"], [{ san: "Nc6", cp: 200, wdl: [700, 200, 100] }]],
        [[...root, "Qh5", "Nc6"], [{ san: "Bc4", cp: -200, wdl: [100, 200, 700] }]],
        [[...root, "Qh5", "Nc6", "Bc4"], [{ san: "g6", cp: 205, wdl: [710, 190, 100] }]],
      ]),
    }),
  );
  const stableLeaf = pathBySans(stableTree.root, ["Qh5", "Nc6", "Bc4"]);
  assert.equal(stableLeaf.stopReason, "refutation_stable");
  assert.equal(stableLeaf.children.length, 0);

  // 2) Move cap: swinging evaluations never stabilize, so refutation stops at maxRefutationPlies.
  const capTree = await buildChapterTree(
    {
      rootLine: "1.e4 e5",
      side: "black",
      level: "intermediate",
      profile: "pratica",
      budget: { maxDepth: 2, maxNodes: 50 },
      traps: { maxRefutationPlies: 3 },
    },
    makeDeps({
      xd,
      maiaBySeq,
      sfBySeq: sfMap([
        [root, [{ san: "Nf3", cp: 20, wdl: [400, 400, 200] }]],
        [[...root, "Qh5"], [{ san: "Nc6", cp: 200, wdl: [700, 200, 100] }]],
        [[...root, "Qh5", "Nc6"], [{ san: "Bc4", cp: -260, wdl: [60, 140, 800] }]], // swing 0.80 -> 0.87
        [[...root, "Qh5", "Nc6", "Bc4"], [{ san: "g6", cp: 200, wdl: [700, 200, 100] }]], // swing 0.87 -> 0.80
        [[...root, "Qh5", "Nc6", "Bc4", "g6"], [{ san: "Qf3", cp: -280, wdl: [50, 120, 830] }]], // swing 0.80 -> 0.89
      ]),
    }),
  );
  const capLeaf = pathBySans(capTree.root, ["Qh5", "Nc6", "Bc4", "g6"]);
  assert.equal(capLeaf.stopReason, "refutation_max_plies");
  assert.equal(capLeaf.children.length, 0);

  // 3) Terminal mate: Fool's Mate (1.f3 e5 2.g4?? Qh4#) stops with terminal.
  const foolRoot = ["f3", "e5"];
  const foolTree = await buildChapterTree(
    { rootLine: "1.f3 e5", side: "black", level: "beginner", profile: "pratica", budget: { maxDepth: 2, maxNodes: 50 } },
    makeDeps({
      xd: new Map([[keyAfter(foolRoot), xdPosition(foolRoot, [{ san: "e4", games: 200, white: 80, draws: 60, black: 60 }])]]),
      maiaBySeq: maiaMap([[foolRoot, [{ san: "e4", prob: 0.5 }, { san: "g4", prob: 0.15 }]]]),
      sfBySeq: sfMap([
        [foolRoot, [{ san: "e4", cp: -40, wdl: [200, 400, 400] }]],
        [[...foolRoot, "g4"], [{ san: "Qh4#", cp: 9990, wdl: [1000, 0, 0] }]],
      ]),
    }),
  );
  const mateLeaf = pathBySans(foolTree.root, ["g4", "Qh4#"]);
  assert.equal(mateLeaf.role, "refutation");
  assert.equal(mateLeaf.stopReason, "terminal");
});

test("profiles and limits cap traps per position and per chapter", async () => {
  assert.equal(COURSE_PROFILE_TRAP_CONFIG.solida.minMaiaProb, 0.08);
  assert.equal(COURSE_PROFILE_TRAP_CONFIG.pratica.minMaiaProb, 0.05);
  assert.equal(COURSE_PROFILE_TRAP_CONFIG.armadilha.minMaiaProb, 0.03);

  const root = ["e4", "e5"];
  const xd = new Map<string, ChapterXdPosition>([
    [keyAfter(root), xdPosition(root, [
      { san: "Nf3", games: 500, white: 220, draws: 160, black: 120 },
    ])],
  ]);
  const sfBySeq = sfMap([
    [root, [{ san: "Nf3", cp: 20, wdl: [400, 400, 200] }]],
    [[...root, "Qh5"], [{ san: "Nc6", cp: 250, wdl: [750, 150, 100] }]],
    [[...root, "Qh5", "Nc6"], [{ san: "Bc4", cp: -250, wdl: [100, 150, 750] }]],
    [[...root, "Qh5", "Nc6", "Bc4"], [{ san: "g6", cp: 250, wdl: [750, 150, 100] }]],
    [[...root, "Ke2"], [{ san: "Nc6", cp: 300, wdl: [800, 150, 50] }]],
    [[...root, "Ke2", "Nc6"], [{ san: "Ke1", cp: -300, wdl: [50, 150, 800] }]],
    [[...root, "Ke2", "Nc6", "Ke1"], [{ san: "Nf6", cp: 300, wdl: [800, 150, 50] }]],
    [[...root, "Na3"], [{ san: "Nf6", cp: 250, wdl: [750, 150, 100] }]],
    [[...root, "Na3", "Nf6"], [{ san: "Nc4", cp: -250, wdl: [100, 150, 750] }]],
    [[...root, "Na3", "Nf6", "Nc4"], [{ san: "d5", cp: 250, wdl: [750, 150, 100] }]],
  ]);
  // Three losing moves with Maia probabilities 0.10, 0.06, 0.04.
  const maiaBySeq = maiaMap([
    [root, [
      { san: "Nf3", prob: 0.6 },
      { san: "Qh5", prob: 0.10 },
      { san: "Ke2", prob: 0.06 },
      { san: "Na3", prob: 0.04 },
    ]],
  ]);

  const run = (profile: BuildChapterTreeInput["profile"], traps?: BuildChapterTreeInput["traps"]) =>
    buildChapterTree(
      { rootLine: "1.e4 e5", side: "black", level: "intermediate", profile, budget: { maxDepth: 2, maxNodes: 100 }, traps },
      makeDeps({ xd, sfBySeq, maiaBySeq }),
    );

  const solida = await run("solida");
  assert.deepEqual(solida.root.children.filter((c) => c.role === "trap").map((c) => c.move?.san), ["Qh5"]);

  const pratica = await run("pratica");
  assert.deepEqual(pratica.root.children.filter((c) => c.role === "trap").map((c) => c.move?.san), ["Qh5", "Ke2"]);

  const armadilha = await run("armadilha");
  assert.deepEqual(armadilha.root.children.filter((c) => c.role === "trap").map((c) => c.move?.san), ["Qh5", "Ke2", "Na3"]);

  // Explicit chapter cap overrides profile cap.
  const capped = await run("armadilha", { maxPerChapter: 1 });
  assert.equal(capped.stats.traps, 1);
  assert.deepEqual(capped.root.children.filter((c) => c.role === "trap").map((c) => c.move?.san), ["Qh5"]);
});

test("browser Maia 1800 Elo floor limitation is recorded in the JSON for beginner and intermediate levels", async () => {
  const beginner = await buildChapterTree(
    baseInput({ level: "beginner", budget: { maxDepth: 1, maxNodes: 20 } }),
    leningradDeps(),
  );
  assert.equal(beginner.traps.maiaMinElo, 1800);
  assert.equal(beginner.traps.maiaFloorApplied, true);
  assert.ok(beginner.traps.maiaFloorNote?.includes("1800"));
  assert.ok(beginner.traps.maiaFloorNote?.includes("underestimated"));

  const intermediate = await buildChapterTree(
    baseInput({ level: "intermediate", budget: { maxDepth: 1, maxNodes: 20 } }),
    leningradDeps(),
  );
  assert.equal(intermediate.traps.maiaFloorApplied, true);
  assert.ok(intermediate.traps.maiaFloorNote?.includes("1600-2000"));

  const advanced = await buildChapterTree(
    baseInput({ level: "advanced", budget: { maxDepth: 1, maxNodes: 20 } }),
    leningradDeps(),
  );
  assert.equal(advanced.traps.maiaMinElo, 1800);
  assert.equal(advanced.traps.maiaFloorApplied, false);
  assert.equal(advanced.traps.maiaFloorNote, null);
});

test("trap transposing into an existing position stops as transposition and reuses the bookKey cache", async () => {
  // After 1.e4 e5, 2.Nf3 Nc6 is the main line. Suppose 2.Nc3 is a trap whose
  // refutation plays 2...Nf6 3.Nf3? Wait: simpler transposition:
  // Root 1.e4 e5 -> main 2.Nf3 Nc6 3.Bc4. Trap 2.Bc4 Nc6 -> 3.Nf3 transposes into 2.Nf3 Nc6 3.Bc4!
  const root = ["e4", "e5"];
  const xd = new Map<string, ChapterXdPosition>([
    [keyAfter(root), xdPosition(root, [{ san: "Nf3", games: 500, white: 220, draws: 160, black: 120 }])],
    [keyAfter([...root, "Nf3"]), xdPosition([...root, "Nf3"], [{ san: "Nc6", games: 400, white: 170, draws: 130, black: 100 }])],
    [keyAfter([...root, "Nf3", "Nc6"]), xdPosition([...root, "Nf3", "Nc6"], [{ san: "Bc4", games: 300, white: 130, draws: 100, black: 70 }])],
  ]);
  const sfCalls: string[] = [];
  const tree = await buildChapterTree(
    { rootLine: "1.e4 e5", side: "black", level: "intermediate", profile: "pratica", budget: { maxDepth: 3, maxNodes: 50 } },
    makeDeps({
      xd,
      sfCalls,
      maiaBySeq: maiaMap([[root, [{ san: "Nf3", prob: 0.6 }, { san: "Bc4", prob: 0.2 }]]]),
      sfBySeq: sfMap([
        [root, [{ san: "Nf3", cp: 20, wdl: [400, 400, 200] }]],
        [[...root, "Nf3"], [{ san: "Nc6", cp: 0, wdl: [300, 400, 300] }]],
        [[...root, "Bc4"], [{ san: "Nc6", cp: 250, wdl: [750, 150, 100] }]],
        [[...root, "Bc4", "Nc6"], [{ san: "Nf3", cp: -250, wdl: [100, 150, 750] }]],
      ]),
    }),
  );

  const mainTarget = pathBySans(tree.root, ["Nf3", "Nc6", "Bc4"]);
  const transposedRef = pathBySans(tree.root, ["Bc4", "Nc6", "Nf3"]);
  assert.equal(transposedRef.role, "refutation");
  assert.equal(transposedRef.stopReason, "transposition");
  assert.equal(transposedRef.transposesTo, mainTarget.id);
  assert.equal(transposedRef.transposesToKey, mainTarget.key);
  assert.equal(sfCalls.filter((k) => k === mainTarget.key).length, 1);
});

test("loss compares like with like: WDL only when both lines have it, else whiteWinChance for both", () => {
  // Same position, both WDL: 0.60 - 0.40 = 0.20.
  const both = opponentMoveLoss(
    { whitePawns: 0.2, wdl: [400, 400, 200] }, "w",
    { whitePawns: -0.5, wdl: [200, 400, 400] }, "w",
  );
  assert.equal(both.source, "wdl");
  assert.ok(Math.abs(both.loss - 0.2) < 1e-9);

  // Best line has WDL but the played line does not: both fall back to cp, so
  // equal cp means no loss (mixing scales would have invented one).
  const mixed = opponentMoveLoss(
    { whitePawns: 0.2, wdl: [400, 400, 200] }, "w",
    { whitePawns: 0.2, wdl: null }, "b",
  );
  assert.equal(mixed.source, "cp_fallback");
  assert.ok(mixed.loss < 1e-9);
});

test("a popular main-line blunder is marked as a trap in place, refuted by the main line, outside the caps", async () => {
  const root = ["e4", "e5"];
  const ke2 = [...root, "Ke2"];
  const xd = new Map<string, ChapterXdPosition>([
    [keyAfter(root), xdPosition(root, [
      { san: "Nf3", games: 500, white: 220, draws: 160, black: 120 },
      { san: "Ke2", games: 100, white: 25, draws: 25, black: 50 },
    ])],
    [keyAfter(ke2), xdPosition(ke2, [{ san: "Nc6", games: 60, white: 15, draws: 15, black: 30 }])],
  ]);
  const sfBySeq = sfMap([
    [root, [
      { san: "Nf3", cp: 20, wdl: [400, 400, 200] },
      { san: "Ke2", cp: -150, wdl: [100, 400, 500] },
    ]],
    [ke2, [{ san: "Nc6", cp: 150, wdl: [500, 400, 100] }]],
  ]);
  const maiaBySeq = maiaMap([
    [root, [{ san: "Nf3", prob: 0.6 }, { san: "Ke2", prob: 0.1 }]],
  ]);
  const tree = await buildChapterTree(
    {
      rootLine: "1.e4 e5", side: "black", level: "intermediate", profile: "pratica",
      budget: { maxDepth: 2, maxNodes: 50 }, traps: { maxPerChapter: 0 },
    },
    makeDeps({ xd, sfBySeq, maiaBySeq }),
  );

  assert.equal(childBySan(tree.root, "Nf3").role, "main");
  const trap = childBySan(tree.root, "Ke2");
  assert.equal(trap.role, "trap");
  assert.equal(trap.games, 100);
  assert.ok(trap.trap);
  assert.equal(trap.trap.popular, true);
  assert.equal(trap.trap.maiaProb, 0.1);
  assert.equal(trap.trap.evalSource, "wdl");
  assert.ok(Math.abs(trap.trap.expectedScoreLoss - 0.3) < 1e-9);
  // The refutation is our main-line reply, which keeps role "main".
  assert.deepEqual(trap.trap.refutationMove, { uci: "b8c6", san: "Nc6" });
  assert.equal(childBySan(trap, "Nc6").role, "main");
  assert.equal(tree.stats.traps, 1);
  assert.equal(tree.stats.popularTraps, 1);
  assert.equal(tree.stats.refutationNodes, 0);

  // When the main line ends at the blunder (depth budget), the refutation is
  // still played out below it.
  const shallow = await buildChapterTree(
    { rootLine: "1.e4 e5", side: "black", level: "intermediate", profile: "pratica", budget: { maxDepth: 1, maxNodes: 50 } },
    makeDeps({ xd, sfBySeq, maiaBySeq }),
  );
  const shallowTrap = childBySan(shallow.root, "Ke2");
  assert.equal(shallowTrap.role, "trap");
  assert.equal(childBySan(shallowTrap, "Nc6").role, "refutation");
  assert.ok(shallow.stats.refutationNodes >= 1);
});

test("traps are ranked by relevance (reach x Maia probability x loss), not by BFS order", async () => {
  const root = ["e4", "e5"];
  const nf3 = [...root, "Nf3"];
  const nc6 = [...nf3, "Nc6"];
  const xd = new Map<string, ChapterXdPosition>([
    [keyAfter(root), xdPosition(root, [{ san: "Nf3", games: 500, white: 220, draws: 160, black: 120 }])],
    [keyAfter(nf3), xdPosition(nf3, [{ san: "Nc6", games: 400, white: 170, draws: 130, black: 100 }])],
    [keyAfter(nc6), xdPosition(nc6, [{ san: "Bc4", games: 300, white: 130, draws: 100, black: 70 }])],
  ]);
  const sfBySeq = sfMap([
    [root, [{ san: "Nf3", cp: 20, wdl: [400, 400, 200] }]],
    [nf3, [{ san: "Nc6", cp: -20, wdl: [200, 400, 400] }]],
    [nc6, [{ san: "Bc4", cp: 20, wdl: [400, 400, 200] }]],
    // Root trap 2.Na3: loss 0.35, Maia 0.04, reach 1 -> relevance 0.014.
    [[...root, "Na3"], [{ san: "Nf6", cp: 150, wdl: [600, 300, 100] }]],
    // Deeper trap 3.Ke2: loss 0.50, Maia 0.30, reach 0.8 -> relevance 0.12.
    [[...nc6, "Ke2"], [{ san: "Nf6", cp: 400, wdl: [850, 100, 50] }]],
  ]);
  const maiaBySeq = maiaMap([
    [root, [{ san: "Nf3", prob: 0.6 }, { san: "Na3", prob: 0.04 }]],
    [nc6, [{ san: "Bc4", prob: 0.5 }, { san: "Ke2", prob: 0.3 }]],
  ]);
  const run = (traps?: BuildChapterTreeInput["traps"]) =>
    buildChapterTree(
      { rootLine: "1.e4 e5", side: "black", level: "intermediate", profile: "armadilha", budget: { maxDepth: 3, maxNodes: 100 }, traps },
      makeDeps({ xd, sfBySeq, maiaBySeq }),
    );

  const all = await run();
  const trapSans = flattenChapterTree(all.root).filter((n) => n.role === "trap").map((n) => n.move?.san);
  assert.deepEqual(trapSans.sort(), ["Ke2", "Na3"]);

  const one = await run({ maxPerChapter: 1 });
  const only = flattenChapterTree(one.root).filter((n) => n.role === "trap");
  assert.deepEqual(only.map((n) => n.move?.san), ["Ke2"]);
  assert.ok(Math.abs((only[0].trap?.relevance ?? 0) - 0.8 * 0.3 * 0.5) < 1e-9);
});

test("onProgress reports tree and traps stages without changing the built tree", async () => {
  const root = ["e4", "e5"];
  const nf3 = [...root, "Nf3"];
  const xd = new Map<string, ChapterXdPosition>([
    [keyAfter(root), xdPosition(root, [{ san: "Nf3", games: 500, white: 220, draws: 160, black: 120 }])],
    [keyAfter(nf3), xdPosition(nf3, [{ san: "Nc6", games: 400, white: 170, draws: 130, black: 100 }])],
  ]);
  const sfBySeq = sfMap([
    [root, [{ san: "Nf3", cp: 20, wdl: [400, 400, 200] }]],
    [nf3, [{ san: "Nc6", cp: -20, wdl: [200, 400, 400] }]],
    [[...root, "Na3"], [{ san: "Nf6", cp: 200, wdl: [700, 200, 100] }]],
  ]);
  const maiaBySeq = maiaMap([
    [root, [{ san: "Nf3", prob: 0.6 }, { san: "Na3", prob: 0.1 }]],
  ]);

  const events: Array<{ stage: string; positionsEvaluated: number; trapsFound: number; nodesCreated: number }> = [];
  const withProgress = await buildChapterTree(
    {
      rootLine: "1.e4 e5",
      side: "black",
      level: "intermediate",
      profile: "pratica",
      budget: { maxDepth: 2, maxNodes: 50 },
      onProgress: (p) => events.push({ ...p }),
    },
    makeDeps({ xd, sfBySeq, maiaBySeq }),
  );
  const withoutProgress = await buildChapterTree(
    {
      rootLine: "1.e4 e5",
      side: "black",
      level: "intermediate",
      profile: "pratica",
      budget: { maxDepth: 2, maxNodes: 50 },
    },
    makeDeps({ xd, sfBySeq, maiaBySeq }),
  );

  assert.deepEqual(withProgress, withoutProgress);
  assert.ok(events.some((e) => e.stage === "tree"), "should report tree stage");
  assert.ok(events.some((e) => e.stage === "traps"), "should report traps stage");
  const last = events[events.length - 1];
  assert.ok(last.positionsEvaluated >= 1);
  assert.equal(last.trapsFound, 1);
});

test("fetches model games only at the root, a major divergence, and the most-played line endings", async () => {
  const root = ["e4"];
  const divergence = [...root, "e5"];
  const replies: FakeMoveSpec[] = ["Nf3", "Nc3", "Bc4", "d4"].map((san, index) => {
    const games = 400 - index * 75;
    return { san, games, white: 0, draws: 0, black: games };
  });
  const deps = makeDeps({
    sfBySeq: sfMap([[root, [{ san: "e5", cp: 0 }]]]),
    xd: new Map([
      [keyAfter(root), xdPosition(root, [{ san: "e5", games: 1000, white: 0, draws: 0, black: 1000 }])],
      [keyAfter(divergence), xdPosition(divergence, replies)],
    ]),
  });
  const input = baseInput({ rootLine: "1.e4", traps: { maxPerChapter: 0 }, budget: { maxDepth: 2 } });
  const calls: string[] = [];
  const withoutGames = await buildChapterTree(input, deps);
  const tree = await buildChapterTree(input, {
    ...deps,
    xdGames: async (fen) => {
      calls.push(fen);
      if (fen === fenAfter(divergence)) throw new Error("offline");
      const game = {
        id: fen,
        whiteName: "Example, White",
        blackName: "Example, Black",
        whiteRating: 2650,
        blackRating: 2700,
        event: "Test tournament",
        year: 2019,
        month: null,
        eco: null,
        opening: null,
      };
      return [
        { ...game, id: "loss", winner: "white" },
        { ...game, winner: "black" },
        { ...game, id: "low-rated-win", whiteRating: 1100, winner: "black" },
      ];
    },
  });
  assert.deepEqual(calls, [
    fenAfter(root),
    fenAfter([...divergence, "Nf3"]),
    fenAfter(divergence),
    fenAfter([...divergence, "Nc3"]),
    fenAfter([...divergence, "Bc4"]),
  ]);
  assert.equal(tree.root.modelGame?.result, "black");
  assert.match(tree.root.modelGame?.citation ?? "", /^[^,–]+–[^,–]+, \d{4}$/);
  assert.equal(tree.root.children[0].modelGame, undefined);
  const ordinaryPack = await buildChapterPack(withoutGames, { language: "en" });
  assert.ok(ordinaryPack.nodes.every((node) => !node.games));
  const pack = await buildChapterPack(tree, { language: "en" });
  assert.equal(pack.nodes.filter((node) => node.games).length, 4);
  assert.deepEqual(pack.nodes[0].games, [tree.root.modelGame]);
  const maxBytes = ordinaryPack.meta.budget.actualBytes + 40;
  const trimmed = await buildChapterPack(tree, { language: "en", maxBytes });
  assert.ok(trimmed.meta.budget.actualBytes <= maxBytes);
  assert.ok(trimmed.nodes[0].games);
  assert.equal(trimmed.nodes.length, ordinaryPack.nodes.length);

  const oversized = structuredClone(tree);
  oversized.root.modelGame!.event = "Test tournament".repeat(maxBytes);
  const withoutOversizedGame = await buildChapterPack(oversized, { language: "en", maxBytes });
  assert.ok(withoutOversizedGame.meta.budget.actualBytes <= maxBytes);
  assert.ok(withoutOversizedGame.meta.budget.droppedFields.includes("games"));
});
