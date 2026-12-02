import assert from "node:assert/strict";
import test from "node:test";
import { Chess } from "chess.js";
import type { PlayerGame } from "@/src/lib/player-types";
import {
  computeOpponentPolicy,
  detectOnlyMove,
  evalLineToExpectedScoreStm,
  formatPracticalPrepText,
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
      maxOurMoves: 2,
      maxShortlist: 2,
      skipDeepLeaf: false,
    },
    evaluator,
  );

  assert.ok(res.stats.deepLeafBatchCalls >= 1, "should call deep_leaf batch");
  assert.ok(evaluator.calls.some((c) => c.budget === "deep_leaf"));
  assert.equal(res.mainLine, null);
  assert.ok(Array.isArray(res.rejected));

  const text = formatPracticalPrepText(res);
  assert.ok(text.includes("Preparação v2"));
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
