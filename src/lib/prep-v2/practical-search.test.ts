import assert from "node:assert/strict";
import test from "node:test";
import { Chess } from "chess.js";
import { bookKey } from "@/src/chess/opening-book";
import type { CountsBook, CountsPosition } from "@/src/chess/opening-book-counts-format";
import type { PlayerGame } from "@/src/lib/player-types";
import { buildOpponentTree } from "./opponent-tree";
import {
  CachedEvaluator,
  computeOpponentPolicy,
  computeTreeSummaryMetrics,
  detectOnlyMove,
  developMiniRepertoire,
  evalLineToExpectedScoreStm,
  formatPracticalPrepText,
  lineCpStm,
  nodeSfScoreOurPov,
  searchPracticalDeviations,
  type EvalRequest,
  type PositionEval,
  type PositionEvaluator,
  type StockfishLineEval,
} from "./practical-search";

function makeGame(id: string, color: "white" | "black", moves: string[], year = 2025): PlayerGame {
  return {
    id,
    source: "lichess",
    color,
    year,
    month: 6,
    playedAt: Date.UTC(year, 5, 1),
    moves: moves.filter((m) => !m.endsWith(".")).join(" "),
    winner: null,
    whiteName: "White",
    blackName: "Black",
    whiteRating: null,
    blackRating: null,
    event: null,
    eco: null,
    opening: null,
    playerResult: null,
    pgn: `[Event "Test"]\n[UTCDate "${year}.06.01"]\n\n${moves.join(" ")} *`,
  };
}

function makeLine(
  move: string,
  cp: number,
  wdl: [number, number, number],
  depth = 20,
): StockfishLineEval {
  return { move, pv: [move], cp, mate: null, wdl, depth, nodes: 1000 };
}

class FakeEvaluator implements PositionEvaluator {
  private readonly map: Map<string, (req: EvalRequest) => PositionEval>;
  public calls: EvalRequest[] = [];

  constructor(entries: Record<string, PositionEval | ((req: EvalRequest) => PositionEval)> = {}) {
    this.map = new Map();
    for (const [fen, val] of Object.entries(entries)) {
      const norm = new Chess(fen).fen().split(" ").slice(0, 4).join(" ");
      this.map.set(norm, typeof val === "function" ? val : () => val);
    }
  }

  async evaluateBatch(requests: readonly EvalRequest[]): Promise<PositionEval[]> {
    this.calls.push(...requests);
    return requests.map((req) => {
      const board = new Chess(req.fen);
      const norm = board.fen().split(" ").slice(0, 4).join(" ");
      const fn = this.map.get(norm);
      if (fn) return fn(req);

      // Default deterministic neutral eval for any unconfigured position
      const legal = board.moves({ verbose: true });
      const lines: StockfishLineEval[] = legal.slice(0, 5).map((m, idx) =>
        makeLine(m.lan, -idx * 15, [200, 600, 200], req.budget === "deep_leaf" ? 30 : 20),
      );
      const uniform = legal.length > 0 ? 1 / legal.length : 0;
      return {
        fen: board.fen(),
        budget: req.budget,
        stockfish: {
          depth: req.budget === "deep_leaf" ? 30 : 20,
          nodes: 1000,
          bestMove: lines[0]?.move ?? null,
          lines,
        },
        maia: {
          elo: req.elo,
          oppoElo: req.oppoElo,
          moves: legal.map((m) => ({ uci: m.lan, prob: uniform })),
          expectedScoreWhite: 0.5,
          expectedScoreStm: 0.5,
        },
      };
    });
  }
}

test("concession gate respects solida (20cp), pratica (60cp), and armadilha (unlimited + flagged + never recommended)", async () => {
  // Position after 1.e4 e5 2.Nf3 Nc6 (White to move = our turn)
  const b = new Chess();
  b.move("e4"); b.move("e5"); b.move("Nf3"); b.move("Nc6");
  const startFen = b.fen();

  const games = [
    makeGame("1", "black", ["1.", "e4", "e5", "2.", "Nf3", "Nc6", "3.", "Bb5", "a6"]),
    makeGame("2", "black", ["1.", "e4", "e5", "2.", "Nf3", "Nc6", "3.", "Bb5", "a6"]),
  ];

  // At startFen:
  // - f1b5 (Bb5, main): +30 cp
  // - f1c4 (Bc4): +15 cp (concession 15 cp -> passes solida & pratica)
  // - d2d4 (d4): -10 cp (concession 40 cp -> fails solida, passes pratica)
  // - b2b4 (b4): -120 cp (concession 150 cp -> fails solida & pratica, passes armadilha as trap)
  const evaluator = new FakeEvaluator({
    [startFen]: (req) => ({
      fen: startFen,
      budget: req.budget,
      stockfish: {
        depth: req.budget === "deep_leaf" ? 30 : 20,
        nodes: 1000,
        bestMove: "f1b5",
        lines: [
          makeLine("f1b5", 30, [250, 560, 190]),
          makeLine("f1c4", 15, [220, 580, 200]),
          makeLine("d2d4", -10, [180, 580, 240]),
          makeLine("b2b4", -120, [100, 400, 500]),
        ],
      },
      maia: {
        elo: req.elo,
        moves: [
          { uci: "f1b5", prob: 0.5 },
          { uci: "f1c4", prob: 0.3 },
          { uci: "d2d4", prob: 0.15 },
          { uci: "b2b4", prob: 0.05 },
        ],
        expectedScoreWhite: 0.53,
        expectedScoreStm: 0.53,
      },
    }),
  });

  const solida = await searchPracticalDeviations(
    {
      games,
      ourColor: "white",
      ourRating: 2300,
      opponentRating: 2400,
      start: "1.e4 e5 2.Nf3 Nc6",
      profile: "solida",
      minPracticalGain: -1,
      maxOurMoves: 2,
      skipDeepLeaf: true,
    },
    evaluator,
  );
  assert.equal(solida.concessionLimitCp, 20);
  assert.ok(solida.deviations.every((d) => d.metrics.concessionCp <= 20));
  assert.ok(solida.rejected.some((r) => r.moveUci === "d2d4" && r.reason === "concession_limit"));
  assert.ok(solida.rejected.some((r) => r.moveUci === "b2b4" && r.reason === "concession_limit"));

  const pratica = await searchPracticalDeviations(
    {
      games,
      ourColor: "white",
      ourRating: 2300,
      opponentRating: 2400,
      start: "1.e4 e5 2.Nf3 Nc6",
      profile: "pratica",
      minPracticalGain: -1,
      maxOurMoves: 2,
      maxDeviationNodes: 1,
      maxDeviations: 5,
      skipDeepLeaf: true,
    },
    evaluator,
  );
  assert.equal(pratica.concessionLimitCp, 60);
  assert.ok(pratica.deviations.some((d) => d.moveUci === "d2d4"));
  assert.ok(pratica.rejected.some((r) => r.moveUci === "b2b4"));

  const armadilha = await searchPracticalDeviations(
    {
      games,
      ourColor: "white",
      ourRating: 2300,
      opponentRating: 2400,
      start: "1.e4 e5 2.Nf3 Nc6",
      profile: "armadilha",
      minPracticalGain: -1,
      maxOurMoves: 2,
      maxDeviationNodes: 1,
      maxDeviations: 5,
      skipDeepLeaf: true,
    },
    evaluator,
  );
  const trap = armadilha.deviations.find((d) => d.moveUci === "b2b4");
  assert.ok(trap, "armadilha should include b2b4");
  assert.equal(trap.isTrap, true);
  assert.equal(trap.recommended, false);
});

test("critical defence is always included even if improbable, and unexpanded mass uses SF eval", async () => {
  // Position after 1.e4 e5 2.Nf3 Nc6 3.Bb5 (Black to move = HIS node)
  const bRoot = new Chess();
  bRoot.move("e4"); bRoot.move("e5"); bRoot.move("Nf3"); bRoot.move("Nc6");
  const rootFen = bRoot.fen();

  const bAfterBc4 = new Chess(rootFen);
  bAfterBc4.move("Bc4");
  const hisFen = bAfterBc4.fen();

  const games = [
    makeGame("1", "black", ["1.", "e4", "e5", "2.", "Nf3", "Nc6", "3.", "Bb5", "a6"]),
  ];

  // After 3.Bc4:
  // - Maia gives 0.94 to Nf6 (g8f6) and 0.05 to Bc5 (f8c5), and 0.01 to d6 (d7d6)
  // - Stockfish critical defence is d7d6 (0.01 prob!), which gives Black +200 cp (White = 0.25 E)
  // - g8f6 gives White 0.70 E, f8c5 gives White 0.60 E
  // - Unexpanded mass (0.05 on f8c5 etc.) uses node SF eval (from White POV: -200 cp -> ~0.24 E)
  const evaluator = new FakeEvaluator({
    [rootFen]: {
      fen: rootFen,
      budget: "search",
      stockfish: {
        depth: 20,
        nodes: 1000,
        bestMove: "f1b5",
        lines: [makeLine("f1b5", 20, [220, 580, 200]), makeLine("f1c4", 10, [210, 580, 210])],
      },
      maia: {
        elo: 2300,
        moves: [{ uci: "f1b5", prob: 0.6 }, { uci: "f1c4", prob: 0.4 }],
        expectedScoreWhite: 0.51,
        expectedScoreStm: 0.51,
      },
    },
    [hisFen]: (req) => ({
      fen: hisFen,
      budget: req.budget,
      stockfish: {
        depth: req.budget === "deep_leaf" ? 30 : 20,
        nodes: 1000,
        bestMove: "d7d6",
        // Black POV: d7d6 is best (+200 cp -> [750, 200, 50] => Black 0.85 E, White 0.15 E)
        lines: [
          makeLine("d7d6", 200, [750, 200, 50]),
          makeLine("g8f6", -150, [100, 400, 500]),
        ],
      },
      maia: {
        elo: req.elo,
        moves: [
          { uci: "g8f6", prob: 0.94 },
          { uci: "f8c5", prob: 0.05 },
          { uci: "d7d6", prob: 0.01 },
        ],
        expectedScoreWhite: 0.15,
        expectedScoreStm: 0.85,
      },
    }),
  });

  const res = await searchPracticalDeviations(
    {
      games,
      ourColor: "white",
      ourRating: 2300,
      opponentRating: 2400,
      start: "1.e4 e5 2.Nf3 Nc6",
      profile: "pratica",
      minPracticalGain: -1,
      policyCoverage: 0.92,
      maxOurMoves: 2,
      maxDeviationNodes: 1,
      maxDeviations: 5,
      skipDeepLeaf: true,
    },
    evaluator,
  );

  const bc4 = res.deviations.find((d) => d.moveUci === "f1c4");
  assert.ok(bc4, "Bc4 should be in deviations");
  const hisNode = bc4.tree.children[0].node;
  const replyUcis = hisNode.children.map((c) => c.uci);
  assert.ok(replyUcis.includes("g8f6"), "high-prob move g8f6 included");
  assert.ok(replyUcis.includes("d7d6"), "improbable critical defence d7d6 MUST be included");
  assert.ok(!replyUcis.includes("f8c5"), "f8c5 not needed once 92% covered by g8f6 (94%)");

  // Check practical value backup includes unexpanded mass * node SF eval (0.15)
  const g8f6Child = hisNode.children.find((c) => c.uci === "g8f6")!;
  const d7d6Child = hisNode.children.find((c) => c.uci === "d7d6")!;
  const unexpanded = 1 - g8f6Child.prob - d7d6Child.prob;
  const expectedBackup =
    g8f6Child.prob * g8f6Child.node.practicalValue +
    d7d6Child.prob * d7d6Child.node.practicalValue +
    unexpanded * hisNode.sfExpectedScore;
  assert.ok(Math.abs(hisNode.practicalValue - expectedBackup) < 1e-9);
});

test("detectOnlyMove uses ERROR_REGRET_THRESHOLD (0.10 E)", () => {
  const fen = new Chess().fen();
  const onlyMoveEval: PositionEval = {
    fen,
    budget: "search",
    stockfish: {
      depth: 20,
      nodes: 100,
      bestMove: "e2e4",
      lines: [
        makeLine("e2e4", 150, [600, 300, 100]), // 0.75 E
        makeLine("d2d4", 0, [200, 600, 200]),   // 0.50 E (gap 0.25 > 0.10)
      ],
    },
    maia: { elo: 2000, moves: [], expectedScoreWhite: 0.75, expectedScoreStm: 0.75 },
  };
  assert.equal(detectOnlyMove(fen, onlyMoveEval), true);

  const multiGoodEval: PositionEval = {
    fen,
    budget: "search",
    stockfish: {
      depth: 20,
      nodes: 100,
      bestMove: "e2e4",
      lines: [
        makeLine("e2e4", 30, [250, 560, 190]), // 0.53 E
        makeLine("d2d4", 20, [230, 580, 190]), // 0.52 E (gap 0.01 <= 0.10)
      ],
    },
    maia: { elo: 2000, moves: [], expectedScoreWhite: 0.53, expectedScoreStm: 0.53 },
  };
  assert.equal(detectOnlyMove(fen, multiGoodEval), false);
});

test("computeOpponentPolicy mixes recency-weighted own games with Maia prior", () => {
  const fen = new Chess().fen();
  const evalRes: PositionEval = {
    fen,
    budget: "search",
    stockfish: { depth: 20, nodes: 100, bestMove: "e2e4", lines: [] },
    maia: {
      elo: 2000,
      moves: [
        { uci: "e2e4", prob: 0.5 },
        { uci: "d2d4", prob: 0.5 },
      ],
      expectedScoreWhite: 0.5,
      expectedScoreStm: 0.5,
    },
  };
  const policy = computeOpponentPolicy(fen, evalRes, {
    key: "k",
    fen,
    turn: "w",
    isOpponentTurn: true,
    games: 3,
    moves: [
      {
        san: "d4",
        uci: "d2d4",
        toKey: "k2",
        count: 3,
        sources: { pgn: 3 },
        timeControls: { unknown: 3 },
        recencyWeight: 3,
      },
    ],
  });
  // (3 + 1*0.5) / (3 + 1) = 3.5 / 4 = 0.875 for d2d4
  assert.ok(Math.abs((policy.get("d2d4") ?? 0) - 0.875) < 1e-6);
  // (0 + 1*0.5) / (3 + 1) = 0.125 for e2e4 (normalized over all legal moves with tail)
  assert.ok((policy.get("e2e4") ?? 0) > 0);
});

test("deep_leaf is called for leaves when skipDeepLeaf is false, and text formatter outputs readable tree", async () => {
  const games = [
    makeGame("1", "black", ["1.", "e4", "c5", "2.", "Nf3", "d6", "3.", "d4", "cxd4"]),
  ];
  const evaluator = new FakeEvaluator();
  const res = await searchPracticalDeviations(
    {
      games,
      ourColor: "white",
      ourRating: 2300,
      opponentRating: 2500,
      start: "1.e4 c5 2.Nf3 d6",
      profile: "pratica",
      minPracticalGain: -1,
      maxOurMoves: 2,
      maxShortlist: 2,
      skipDeepLeaf: false,
    },
    evaluator,
  );

  assert.ok(res.stats.deepLeafBatchCalls >= 1, "should call deep_leaf batch");
  assert.ok(evaluator.calls.some((c) => c.budget === "deep_leaf"));
  assert.ok(res.mainLine !== null, "mainLine should be populated");
  assert.equal(res.mainLine.evalDepth, 30);
  assert.ok(Array.isArray(res.rejected));

  const text = formatPracticalPrepText(res);
  assert.ok(text.includes("Preparação v2"));
  assert.ok(text.includes("Variante principal completa"));
  if (res.deviations.length > 0) {
    assert.ok(text.includes("Concession:"));
    assert.ok(text.includes("Branches to memorize:"));
  }
});

test("deviations can be found at deeper OUR nodes and stop rules terminate lines", async () => {
  const games = [
    makeGame("1", "black", ["1.", "e4", "c5", "2.", "Nf3", "d6", "3.", "d4", "cxd4", "4.", "Nxd4", "Nf6"]),
    makeGame("2", "black", ["1.", "e4", "c5", "2.", "Nf3", "d6", "3.", "d4", "cxd4", "4.", "Nxd4", "Nf6"]),
  ];
  const evaluator = new FakeEvaluator();
  const res = await searchPracticalDeviations(
    {
      games,
      ourColor: "white",
      ourRating: 2300,
      opponentRating: 2500,
      start: "1.e4 c5 2.Nf3",
      profile: "pratica",
      minPracticalGain: -1,
      maxOurMoves: 3,
      maxDeviations: 3,
      skipDeepLeaf: true,
    },
    evaluator,
  );

  // At 1.e4 c5 2.Nf3, it's Black's turn, so all deviations MUST be at deeper OUR nodes (after 2...d6, 3...cxd4, etc.)
  assert.ok(res.deviations.length > 0);
  assert.ok(res.deviations.every((d) => d.pathSans.length >= 1));

  // Verify every leaf has a valid stopReason
  const checkLeaves = (node: typeof res.deviations[0]["tree"]) => {
    if (node.children.length === 0) {
      assert.ok(
        node.stopReason === "move_cap" ||
          node.stopReason === "low_reach_prob" ||
          node.stopReason === "out_of_prep_settled" ||
          node.stopReason === "terminal" ||
          node.stopReason === "budget",
      );
      return;
    }
    for (const c of node.children) checkLeaves(c.node);
  };
  for (const d of res.deviations) checkLeaves(d.tree);
});

test("combinedChances at band 2200 gives clearly larger E gap for +50 cp than Stockfish WDL", () => {
  const fen = new Chess().fen();
  // Realistic Stockfish 19 WDL for ~+35..+50 cp in an opening (see eval-service README): ~62/934/4 => E = 0.529 (gap 0.029)
  const line = makeLine("e2e4", 50, [62, 934, 4]);
  const wdlOnlyEs = evalLineToExpectedScoreStm(line);
  const wdlGap = wdlOnlyEs - 0.5;

  const calibratedEs = evalLineToExpectedScoreStm(line, {
    fen,
    rawChances: { white: 1 / 3, draw: 1 / 3, black: 1 / 3 },
    band: 2200,
  });
  const calibratedGap = calibratedEs - 0.5;

  assert.ok(
    calibratedGap > wdlGap * 1.3,
    `Expected band-2200 calibrated gap (${calibratedGap.toFixed(4)}) to be clearly larger than SF WDL gap (${wdlGap.toFixed(4)})`,
  );
});

test("settle rule requires >= 3 his moves AND |E(search) - E(d30)| <= 0.03 stability", async () => {
  const games = [
    makeGame("1", "black", ["e4", "e5", "Nf3", "Nc6"]),
  ];

  // When search gives 0.50 and deep_leaf gives 0.50 (stable: diff 0 <= 0.03),
  // it still must expand at least 3 of HIS moves before settling.
  const stableEval = new FakeEvaluator();
  const stableRes = await searchPracticalDeviations(
    {
      games,
      ourColor: "white",
      ourRating: 2300,
      opponentRating: 2400,
      start: "1.e4 e5 2.Nf3 Nc6",
      minPracticalGain: -1,
      maxOurMoves: 6,
      maxDeviationNodes: 1,
      maxShortlist: 1,
      maxDeviations: 1,
      maxRepliesPerNode: 1,
      skipDeepLeaf: false,
    },
    stableEval,
  );
  assert.ok(stableRes.deviations.length === 1);
  // Count max his-moves depth in the tree: must be >= 3 before any out_of_prep_settled
  const checkSettleDepth = (n: typeof stableRes.deviations[0]["tree"], hisDepth: number) => {
    if (n.stopReason === "out_of_prep_settled") {
      assert.ok(hisDepth >= 3, `settled too early at hisDepth=${hisDepth}`);
    }
    for (const c of n.children) {
      checkSettleDepth(c.node, n.isOurTurn ? hisDepth : hisDepth + 1);
    }
  };
  checkSettleDepth(stableRes.deviations[0].tree, 0);

  // When search gives +30 cp (~0.53 E) and deep_leaf gives +300 cp (~0.85 E),
  // |E(search) - E(d30)| > 0.03, so it must NOT settle at hisDepth 3 and instead hit move_cap!
  const unstableEval: PositionEvaluator = {
    async evaluateBatch(requests) {
      return requests.map((req) => {
        const board = new Chess(req.fen);
        const legal = board.moves({ verbose: true });
        const cp = req.budget === "deep_leaf" ? 300 : 30;
        const wdl: [number, number, number] = req.budget === "deep_leaf" ? [800, 150, 50] : [250, 560, 190];
        const lines: StockfishLineEval[] = legal.slice(0, 2).map((m, idx) =>
          makeLine(m.lan, cp - idx * 10, wdl, req.budget === "deep_leaf" ? 30 : 20),
        );
        return {
          fen: board.fen(),
          budget: req.budget,
          stockfish: {
            depth: req.budget === "deep_leaf" ? 30 : 20,
            nodes: 1000,
            bestMove: lines[0]?.move ?? null,
            lines,
          },
          maia: {
            elo: req.elo,
            moves: legal.map((m, idx) => ({ uci: m.lan, prob: idx === 0 ? 1 : 0 })),
            expectedScoreWhite: 0.5,
            expectedScoreStm: 0.5,
          },
        };
      });
    },
  };
  const unstableRes = await searchPracticalDeviations(
    {
      games,
      ourColor: "white",
      ourRating: 2300,
      opponentRating: 2400,
      start: "1.e4 e5 2.Nf3 Nc6",
      minPracticalGain: -1,
      maxOurMoves: 4,
      maxDeviationNodes: 1,
      maxShortlist: 1,
      maxDeviations: 1,
      maxRepliesPerNode: 1,
      skipDeepLeaf: false,
    },
    unstableEval,
  );
  const collectStops = (n: typeof unstableRes.deviations[0]["tree"], out: string[]) => {
    if (n.stopReason) out.push(n.stopReason);
    for (const c of n.children) collectStops(c.node, out);
  };
  const stops: string[] = [];
  collectStops(unstableRes.deviations[0].tree, stops);
  assert.ok(!stops.includes("out_of_prep_settled"), "unstable eval must not settle early");
  assert.ok(stops.includes("move_cap"), "should reach move_cap when unstable");
});

test("recommendation filter rejects known_to_him (>2 faced) and no_gain (<0.015 E)", async () => {
  const bRoot = new Chess();
  bRoot.move("e4"); bRoot.move("e5"); bRoot.move("Nf3"); bRoot.move("Nc6");
  const rootFen = bRoot.fen();

  // Opponent faced Bc4 3 times (> 2) and Bb5 10 times (main). Neutral eval => 0 gain.
  const games = [
    ...Array.from({ length: 10 }, (_, i) => makeGame(`m${i}`, "black", ["e4", "e5", "Nf3", "Nc6", "Bb5", "a6"])),
    ...Array.from({ length: 3 }, (_, i) => makeGame(`b${i}`, "black", ["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5"])),
  ];
  const evaluator = new FakeEvaluator({
    [rootFen]: (req) => ({
      fen: rootFen,
      budget: req.budget,
      stockfish: {
        depth: req.depth ?? 20,
        nodes: 1000,
        bestMove: "f1b5",
        lines: [
          makeLine("f1b5", 20, [220, 580, 200]),
          makeLine("f1c4", 15, [210, 580, 210]),
          makeLine("d2d4", 10, [205, 580, 215]),
        ],
      },
      maia: {
        elo: req.elo,
        moves: [
          { uci: "f1b5", prob: 0.6 },
          { uci: "f1c4", prob: 0.3 },
          { uci: "d2d4", prob: 0.1 },
        ],
        expectedScoreWhite: 0.52,
        expectedScoreStm: 0.52,
      },
    }),
  });
  const res = await searchPracticalDeviations(
    {
      games,
      ourColor: "white",
      ourRating: 2300,
      opponentRating: 2400,
      start: "1.e4 e5 2.Nf3 Nc6",
      maxDeviationNodes: 1,
      maxOurMoves: 2,
      skipDeepLeaf: true,
    },
    evaluator,
  );

  // Neutral fake evaluator gives 0 gain -> 0 recommended deviations is expected!
  assert.equal(res.deviations.length, 0);
  assert.ok(res.rejected.some((r) => r.moveUci === "f1c4" && r.reason === "known_to_him"));
  assert.ok(res.rejected.some((r) => r.reason === "no_gain"));
});

test("two-stage search uses depth 16 in Stage 1 and records stage1_cutoff in rejected", async () => {
  const games = [makeGame("1", "black", ["e4", "e5", "Nf3", "Nc6"])];
  const evaluator = new FakeEvaluator();
  const res = await searchPracticalDeviations(
    {
      games,
      ourColor: "white",
      ourRating: 2300,
      opponentRating: 2400,
      start: "1.e4 e5 2.Nf3 Nc6",
      minPracticalGain: -1,
      maxDeviationNodes: 1,
      maxShortlist: 1,
      maxOurMoves: 2,
      skipDeepLeaf: true,
    },
    evaluator,
  );

  assert.ok(evaluator.calls.some((c) => c.depth === 16), "Stage 1 must request depth 16");
  assert.ok(
    res.rejected.some((r) => r.reason === "stage1_cutoff" && typeof r.stage1ExpectedOpponentError === "number"),
    "Candidates beyond maxShortlist should be recorded with stage1_cutoff and stage1ExpectedOpponentError",
  );
});

test("findPathChance computes product of good-move probabilities along critical line", async () => {
  const bRoot = new Chess();
  bRoot.move("e4"); bRoot.move("e5"); bRoot.move("Nf3"); bRoot.move("Nc6");
  const rootFen = bRoot.fen();

  const bAfterBc4 = new Chess(rootFen);
  bAfterBc4.move("Bc4");
  const hisFen1 = bAfterBc4.fen();

  // After Bc4, Black's critical move g8f6 has prob 0.70, and a bad move a7a6 has prob 0.30.
  // Only g8f6 is within 0.10 E of best => findPathChance at this node is 0.70.
  const evaluator = new FakeEvaluator({
    [rootFen]: {
      fen: rootFen,
      budget: "search",
      stockfish: {
        depth: 20,
        nodes: 1000,
        bestMove: "f1b5",
        lines: [makeLine("f1b5", 20, [220, 580, 200]), makeLine("f1c4", 15, [210, 580, 210])],
      },
      maia: {
        elo: 2300,
        moves: [{ uci: "f1b5", prob: 0.7 }, { uci: "f1c4", prob: 0.3 }],
        expectedScoreWhite: 0.52,
        expectedScoreStm: 0.52,
      },
    },
    [hisFen1]: (req) => ({
      fen: hisFen1,
      budget: req.budget,
      stockfish: {
        depth: req.depth ?? 20,
        nodes: 1000,
        bestMove: "g8f6",
        lines: [
          makeLine("g8f6", 0, [200, 600, 200]),    // 0.50 E (good)
          makeLine("a7a6", -200, [50, 300, 650]), // 0.20 E (bad, gap 0.30 > 0.10)
        ],
      },
      maia: {
        elo: req.elo,
        moves: [
          { uci: "g8f6", prob: 0.7 },
          { uci: "a7a6", prob: 0.3 },
        ],
        expectedScoreWhite: 0.5,
        expectedScoreStm: 0.5,
      },
    }),
  });

  const games = [makeGame("1", "black", ["e4", "e5", "Nf3", "Nc6", "Bb5", "a6"])];
  const res = await searchPracticalDeviations(
    {
      games,
      ourColor: "white",
      ourRating: 2300,
      opponentRating: 2400,
      start: "1.e4 e5 2.Nf3 Nc6",
      minPracticalGain: -1,
      maxDeviationNodes: 1,
      maxOurMoves: 2,
      maxDeviations: 5,
      skipDeepLeaf: true,
    },
    evaluator,
  );

  const bc4 = res.deviations.find((d) => d.moveUci === "f1c4");
  assert.ok(bc4, "Bc4 should be present");
  // Along critical line: hisNode1 has goodProb = 0.70, and deeper default FakeEvaluator his-nodes have goodProb = 1.0
  assert.ok(
    Math.abs(bc4.metrics.findPathChance - 0.7) < 1e-6,
    `Expected findPathChance ≈ 0.70, got ${bc4.metrics.findPathChance}`,
  );
});

function makeCountsBook(entries: Array<{ fen: string; pos: CountsPosition }>): CountsBook {
  const map = new Map<bigint, CountsPosition>();
  for (const { fen, pos } of entries) {
    map.set(bookKey(fen), {
      total: pos.total,
      moves: [...pos.moves].sort((a, b) => b.games - a.games),
    });
  }
  return {
    maxPly: 40,
    keyCount: map.size,
    entryCount: entries.reduce((acc, e) => acc + e.pos.moves.length, 0),
    positionFor(key: bigint) {
      return map.get(key) ?? null;
    },
  };
}

test("mainLine follows his trunk, most-faced at our nodes, XD book continuation, out-of-theory stop, and d30 eval", async () => {
  // Start after 1.e4 c5 2.Nf3 (Black to move = HIS turn)
  // In his games:
  // - 2...d6 (4 games) vs 2...Nc6 (1 game) -> >= 3, trunk picks 2...d6
  // - At 3. (OUR turn): 3 games faced 3.d4, 1 game faced 3.Bb5+ -> >= 3, picks 3.d4
  // - At 3... (HIS turn): 2 games played 3...cxd4 (< minHisGames=3!) -> stops his games and switches to XD book!
  const games = [
    makeGame("1", "black", ["1.", "e4", "c5", "2.", "Nf3", "d6", "3.", "d4", "cxd4"]),
    makeGame("2", "black", ["1.", "e4", "c5", "2.", "Nf3", "d6", "3.", "d4", "cxd4"]),
    makeGame("3", "black", ["1.", "e4", "c5", "2.", "Nf3", "d6", "3.", "d4"]),
    makeGame("4", "black", ["1.", "e4", "c5", "2.", "Nf3", "d6", "3.", "Bb5+"]),
    makeGame("5", "black", ["1.", "e4", "c5", "2.", "Nf3", "Nc6", "3.", "d4"]),
  ];

  // Book continues from 3.d4 (since 3...cxd4 only had 2 < 3 his games):
  // - 3...cxd4 (150 games, total 160 >= 20)
  // - 4.Nxd4 (100 games, total 120 >= 20)
  // - 4...Nf6 (80 games, total 100 >= 20)
  // - 5.Nc3 has only 15 games total (< 20 default) -> stops out_of_theory!
  const b = new Chess();
  b.move("e4"); b.move("c5"); b.move("Nf3"); b.move("d6"); b.move("d4");
  const fenAfterD4 = b.fen();
  b.move("cxd4");
  const fenAfterCxd4 = b.fen();
  b.move("Nxd4");
  const fenAfterNxd4 = b.fen();
  b.move("Nf6");
  const fenAfterNf6 = b.fen();

  const countsBook = makeCountsBook([
    {
      fen: fenAfterD4,
      pos: { total: 160, moves: [{ uci: "c5d4", games: 150 }, { uci: "g8f6", games: 10 }] },
    },
    {
      fen: fenAfterCxd4,
      pos: { total: 120, moves: [{ uci: "f3d4", games: 100 }, { uci: "d1d4", games: 20 }] },
    },
    {
      fen: fenAfterNxd4,
      pos: { total: 100, moves: [{ uci: "g8f6", games: 80 }, { uci: "a7a6", games: 20 }] },
    },
    {
      fen: fenAfterNf6,
      pos: { total: 15, moves: [{ uci: "b1c3", games: 15 }] },
    },
  ]);

  // Configure deep_leaf eval for fenAfterNf6 with rawChances so combinedChances is used
  const evaluator = new FakeEvaluator({
    [fenAfterNf6]: (req) => ({
      fen: fenAfterNf6,
      budget: req.budget,
      stockfish: {
        depth: req.budget === "deep_leaf" ? 30 : 20,
        nodes: 5000,
        bestMove: "b1c3",
        lines: [makeLine("b1c3", 45, [250, 550, 200], req.budget === "deep_leaf" ? 30 : 20)],
      },
      maia: {
        elo: req.elo,
        oppoElo: req.oppoElo,
        moves: [{ uci: "b1c3", prob: 0.9 }],
        rawChances: { white: 0.35, draw: 0.45, black: 0.20 },
        expectedScoreWhite: 0.575,
        expectedScoreStm: 0.575,
      },
    }),
  });

  // High minPracticalGain so no deviation passes -> triggers fallback formatting too
  const res = await searchPracticalDeviations(
    {
      games,
      ourColor: "white",
      ourRating: 2300,
      opponentRating: 2500,
      start: "1.e4 c5 2.Nf3",
      profile: "pratica",
      countsBook,
      minPracticalGain: 0.9,
      skipDeepLeaf: false,
    },
    evaluator,
  );

  assert.equal(res.deviations.length, 0);
  assert.ok(res.mainLine !== null);
  const ml = res.mainLine;

  assert.equal(ml.moves.length, 5);
  assert.deepEqual(
    ml.moves.map((m) => [m.san, m.playedBy, m.source, m.games]),
    [
      ["d6", "his", "his games", 4],
      ["d4", "our", "his games", 3],
      ["cxd4", "his", "xd book", 150],
      ["Nxd4", "our", "xd book", 100],
      ["Nf6", "his", "xd book", 80],
    ],
  );
  assert.equal(ml.endFen, fenAfterNf6);
  assert.equal(ml.stopReason, "out_of_theory");
  assert.equal(ml.evalDepth, 30);
  assert.equal(ml.sfCp, 45);
  // combinedChances differs from raw SF WDL (0.25 + 0.275 = 0.525)
  assert.ok(ml.expectedScore !== null && ml.expectedScore > 0.5 && ml.expectedScore < 0.7);
  assert.ok(
    evaluator.calls.some((c) => c.budget === "deep_leaf" && c.fen === fenAfterNf6),
    "should evaluate mainLine endFen with deep_leaf",
  );

  // Verify configurable minBookGames = 10 continues one more ply
  const resMin10 = await searchPracticalDeviations(
    {
      games,
      ourColor: "white",
      ourRating: 2300,
      opponentRating: 2500,
      start: "1.e4 c5 2.Nf3",
      profile: "pratica",
      countsBook,
      minBookGames: 10,
      minPracticalGain: 0.9,
      skipDeepLeaf: true,
    },
    evaluator,
  );
  assert.equal(resMin10.mainLine?.moves.length, 6);
  assert.equal(resMin10.mainLine?.moves[5].san, "Nc3");
  assert.equal(resMin10.mainLine?.moves[5].source, "xd book");
  assert.equal(resMin10.mainLine?.stopReason, "out_of_theory");

  // Verify ply cap stop
  const resPlyCap = await searchPracticalDeviations(
    {
      games,
      ourColor: "white",
      ourRating: 2300,
      opponentRating: 2500,
      start: "1.e4 c5 2.Nf3",
      maxPly: 2,
      countsBook,
      minPracticalGain: 0.9,
      skipDeepLeaf: true,
    },
    evaluator,
  );
  assert.equal(resPlyCap.mainLine?.moves.length, 2);
  assert.equal(resPlyCap.mainLine?.stopReason, "ply_cap");
});

test("mainLine runs on early return (no OUR nodes) and text formatter outputs pt-BR discard reasons + grouped stage1_cutoff", async () => {
  // Opponent never reaches an OUR node (only 1 half-move in game)
  const games = [
    makeGame("1", "black", ["1.", "e4", "c5"]),
    makeGame("2", "black", ["1.", "e4", "c5"]),
    makeGame("3", "black", ["1.", "e4", "c5"]),
  ];
  const evaluator = new FakeEvaluator();
  const earlyRes = await searchPracticalDeviations(
    {
      games,
      ourColor: "white",
      ourRating: 2300,
      opponentRating: 2500,
      start: "1.e4",
      skipDeepLeaf: false,
    },
    evaluator,
  );
  assert.equal(earlyRes.deviations.length, 0);
  assert.ok(earlyRes.mainLine !== null);
  assert.equal(earlyRes.mainLine.moves.length, 1);
  assert.equal(earlyRes.mainLine.moves[0].san, "c5");
  assert.equal(earlyRes.mainLine.evalDepth, 30);

  // Test pt-BR discard reasons formatting including grouped stage1_cutoff
  const syntheticResult = {
    ...earlyRes,
    concessionLimitCp: 60,
    rejected: [
      {
        nodeKey: "k1",
        nodeFen: earlyRes.startFen,
        pathSans: ["e4", "c5"],
        facedCount: 0,
        moveUci: "b2b4",
        moveSan: "b4",
        origins: ["unfaced" as const],
        concessionCp: 120,
        concessionExpectedScore: 0.08,
        reason: "concession_limit" as const,
      },
      {
        nodeKey: "k1",
        nodeFen: earlyRes.startFen,
        pathSans: ["e4", "c5"],
        facedCount: 6,
        moveUci: "f1b5",
        moveSan: "Bb5+",
        origins: ["stockfish" as const],
        concessionCp: 10,
        concessionExpectedScore: 0.01,
        reason: "known_to_him" as const,
      },
      {
        nodeKey: "k1",
        nodeFen: earlyRes.startFen,
        pathSans: ["e4", "c5"],
        facedCount: 0,
        moveUci: "c2c3",
        moveSan: "c3",
        origins: ["book" as const, "unfaced" as const],
        concessionCp: 15,
        concessionExpectedScore: 0.01,
        practicalGain: -0.04,
        reason: "no_gain" as const,
      },
      ...Array.from({ length: 7 }, (_, i) => ({
        nodeKey: "k1",
        nodeFen: earlyRes.startFen,
        pathSans: ["e4", "c5"],
        facedCount: 0,
        moveUci: `a2a${i < 2 ? 3 : 4}`,
        moveSan: `cand${i}`,
        origins: ["unfaced" as const],
        concessionCp: 20,
        concessionExpectedScore: 0.02,
        stage1ExpectedOpponentError: 0.01 * (7 - i),
        reason: "stage1_cutoff" as const,
      })),
    ],
  };

  const txt = formatPracticalPrepText(syntheticResult);
  assert.ok(txt.includes("Nenhum desvio passou no perfil pratica"));
  assert.ok(txt.includes("concessão de 1,20 acima do limite"));
  assert.ok(txt.includes("ele já jogou isto 6×"));
  assert.ok(txt.includes("ganho prático negativo (−0,040)"));
  assert.ok(txt.includes("7 candidato(s) cortado(s) na triagem"));
  assert.ok(txt.includes("e mais 2 candidato(s) cortado(s) na triagem"));
  assert.ok(txt.includes("Variante principal completa:"));
  assert.ok(txt.includes("Avaliação (d30):"));
  assert.ok(txt.includes("fim das partidas dele e da teoria da Base XD"));
});

test("mainLine d30 evaluation runs even when maxEvalCalls budget is exhausted", async () => {
  const games = [
    makeGame("1", "black", ["1.", "e4", "c5", "2.", "Nf3", "d6", "3.", "d4", "cxd4"]),
    makeGame("2", "black", ["1.", "e4", "c5", "2.", "Nf3", "d6", "3.", "d4", "cxd4"]),
    makeGame("3", "black", ["1.", "e4", "c5", "2.", "Nf3", "d6", "3.", "d4", "cxd4"]),
  ];
  const evaluator = new FakeEvaluator();
  const res = await searchPracticalDeviations(
    {
      games,
      ourColor: "white",
      ourRating: 2300,
      opponentRating: 2500,
      start: "1.e4 c5 2.Nf3 d6",
      maxEvalCalls: 2,
      skipDeepLeaf: false,
    },
    evaluator,
  );

  assert.ok(res.mainLine !== null);
  assert.equal(res.mainLine.evalDepth, 30);
  assert.ok(res.mainLine.sfCp !== null);
  assert.ok(
    evaluator.calls.some((c) => c.budget === "deep_leaf" && c.fen === res.mainLine?.endFen),
    "mainLine deep_leaf must run even after maxEvalCalls is exhausted",
  );
});

test("exported tree helpers (CachedEvaluator, developMiniRepertoire, computeTreeSummaryMetrics, lineCpStm, nodeSfScoreOurPov) work directly", async () => {
  assert.equal(lineCpStm({ move: "e2e4", pv: ["e2e4"], cp: 45, mate: null, wdl: null, depth: 16, nodes: 100 }), 45);
  assert.equal(lineCpStm({ move: "e2e4", pv: ["e2e4"], cp: null, mate: 2, wdl: null, depth: 16, nodes: 100 }), 9980);

  const games = [makeGame("1", "black", ["1.", "e4", "c5", "2.", "Nf3", "d6"])];
  const opponentTree = buildOpponentTree(games, { color: "black", start: "1.e4 c5" });
  const evaluator = new FakeEvaluator();
  const cachedEval = new CachedEvaluator(evaluator, "white", 2100, 2100, 50);

  const rootEvMap = await cachedEval.ensureBatch([{ fen: opponentTree.startFen }], "search");
  const rootEv = rootEvMap.get(opponentTree.startFen)!;
  const sf = nodeSfScoreOurPov(rootEv, "white", 2100);
  assert.ok(sf.es >= 0 && sf.es <= 1);

  const { tree } = await developMiniRepertoire(
    opponentTree.startFen,
    [opponentTree.startFen],
    "b1c3",
    "Nc3",
    ["unfaced"],
    cachedEval,
    {
      ourColor: "white",
      band: 2100,
      opponentTree,
      countsBook: null,
      concessionLimitCp: 1000,
      maxOurMoves: 3,
      minHisMovesBeforeSettle: 3,
      policyCoverage: 0.8,
      minReachProb: 0.05,
      maxRepliesPerNode: 3,
      skipDeepLeaf: true,
    },
  );
  const summary = computeTreeSummaryMetrics(tree, cachedEval, opponentTree);
  assert.ok(tree.practicalValue >= 0 && tree.practicalValue <= 1);
  assert.ok(summary.findPathChance >= 0 && summary.findPathChance <= 1);
  assert.ok(summary.expectedOpponentError >= 0);
  assert.ok(!evaluator.calls.some((c) => c.budget === "deep_leaf"));
});
