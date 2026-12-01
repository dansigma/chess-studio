import assert from "node:assert/strict";
import test from "node:test";
import { Chess, DEFAULT_POSITION } from "chess.js";
import { bookKey } from "@/src/chess/opening-book";
import type { GameTree } from "@/src/chess/tree";
import type { OpponentHistory } from "./opponent-model";
import type { Wdl } from "./opening-prep-table";
import { searchWeapons, type WeaponPosition, type WeaponSearchInput } from "./weapon-search";

const EVEN: Wdl = [400, 200, 400];
const ERROR: Wdl = [250, 200, 550];
const SAFE: Wdl = [395, 200, 405];

function after(move: string) {
  const board = new Chess();
  board.move(move);
  return board.fen();
}

const base: WeaponSearchInput = {
  lines: [{ opening: "King pawn", moves: ["e4"] }],
  opponent: { rating: 2200, history: new Map() },
  userRating: 2000,
  userColor: "white",
};

type FixtureOptions = {
  narrow?: boolean;
  userRisk?: boolean;
  drawChoice?: boolean;
};

function fixture({ narrow, userRisk, drawChoice }: FixtureOptions = {}) {
  const calls: WeaponPosition[] = [];
  const evaluate = async (position: WeaponPosition) => {
    calls.push(position);
    const board = new Chess(position.fen);
    if (position.fen === DEFAULT_POSITION) {
      return {
        stockfish: [
          { uci: "e2e4", wdl: EVEN }, { uci: "d2d4", wdl: SAFE },
          { uci: "g1f3", wdl: SAFE }, { uci: "c2c4", wdl: ERROR },
        ],
        maia: [],
      };
    }
    const branch = board.get("d2") ? board.get("g1") ? "e4" : "Nf3" : "d4";
    const ply = (board.moveNumber() - 1) * 2 + Number(board.turn() === "b");
    const quiet = (from: Chess) => from.moves({ verbose: true })
      .filter(move => !/^(d2|g1|f3)/.test(move.lan) && !move.isCapture())
      .map(move => move.lan).sort();
    const spare = quiet(board);
    const at = (n: number) => position.fens[n - (ply + 1 - position.fens.length)];
    const playedSecond = (n: number) => {
      if (!at(n - 1) || !at(n)) return false;
      const before = new Chess(at(n - 1));
      before.move(quiet(before)[1]);
      return before.fen() === at(n);
    };
    const atReply = ply === 1;
    const preparedUser = ply === 2;
    const humanUser = ply === 6;
    const surprise = atReply && branch !== "e4";
    const tricky = surprise || (narrow && branch === "d4" && preparedUser) || (userRisk && branch === "d4" && humanUser);
    const stockfish = spare.slice(0, 2).map((uci, index) => ({ uci, wdl: index && tricky ? ERROR : EVEN }));
    const maia = stockfish.map(({ uci }, index) => [uci, tricky ? (index ? 0.8 : 0.2) : (index ? 0 : 1)] as const);
    let white: Wdl = EVEN;
    if (position.leaf && position.stage === "deep") {
      if (drawChoice) {
        white = branch === "d4" ? [100, 800, 100] : branch === "Nf3" ? [500, 100, 400] : EVEN;
      } else if (branch !== "e4" && playedSecond(2)) {
        white = [550, 200, 250];
      }
      if (userRisk && branch === "d4" && playedSecond(7)) white = ERROR;
    }
    const leafWdl: Wdl = board.turn() === "w" ? white : [white[2], white[1], white[0]];
    return { stockfish, maia, leafWdl };
  };
  return { evaluate, calls };
}

test("shortlist filters unsound moves and deep search rejects narrow prepared continuations", async () => {
  const options = fixture({ narrow: true });
  const { results } = await searchWeapons(base, options);
  assert.deepEqual(results.map(r => r.move), ["g1f3"]);
  assert.ok(!options.calls.some(call => call.fens[1] === after("c4")));
  assert.ok(options.calls.some(call => call.stage === "deep" && call.fens[1] === after("d4")));
});

test("the unfamiliar opponent branch gains score and reports a hard only move", async () => {
  const first = await searchWeapons(base, fixture());
  const surprise = first.results.find(r => r.move === "d2d4")!;
  assert.equal(surprise.label, "evita a abertura dele");
  assert.ok(surprise.outOfPreparation);
  assert.ok(surprise.gain > 0);
  assert.equal(surprise.hardOnlyMoves, 1);
  assert.equal(surprise.findAllChance, 0.2);
  assert.ok(Math.abs(surprise.opponentErrorChance - 0.06) < 1e-9);
  const reply = (await fixture().evaluate({
    fen: after("d4"), fens: [DEFAULT_POSITION, after("d4")], stage: "deep", leaf: false,
    signal: new AbortController().signal,
  })).stockfish[0].uci;
  const history: OpponentHistory = new Map([[bookKey(after("d4")), { own: new Map([[reply, 9]]), otherSide: false }]]);
  const known = await searchWeapons({ ...base, opponent: { ...base.opponent, history } }, fixture());
  assert.equal(known.results[0].move, "g1f3");
  assert.equal(known.results.find(result => result.move === "d2d4")?.outOfPreparation, false);
});

test("user only-move risk reduces gain and the game goal changes the ranking", async () => {
  const ordinary = await searchWeapons(base, fixture());
  const risky = await searchWeapons(base, fixture({ userRisk: true }));
  assert.ok(risky.results.find(r => r.move === "d2d4")!.gain <
    ordinary.results.find(r => r.move === "d2d4")!.gain);
  const win = await searchWeapons({ ...base, goal: "win" }, fixture({ drawChoice: true }));
  const solid = await searchWeapons({ ...base, goal: "solid" }, fixture({ drawChoice: true }));
  assert.equal(win.results[0].move, "g1f3");
  assert.equal(solid.results[0].move, "d2d4");
});

test("repertoire discounts learning and other-colour familiarity lowers rank", async () => {
  const ordinary = await searchWeapons(base, fixture());
  const move = new Chess().move("d4");
  const repertoire: GameTree = {
    startFen: DEFAULT_POSITION,
    children: [{ id: "d4", uci: move.lan, san: move.san, from: move.from, to: move.to, fen: move.after, children: [] }],
  };
  const saved = await searchWeapons({ ...base, repertoire }, fixture());
  assert.equal(saved.results.find(r => r.move === move.lan)!.newMoves,
    ordinary.results.find(r => r.move === move.lan)!.newMoves - 1);
  const history: OpponentHistory = new Map([[bookKey(move.after), { own: new Map(), otherSide: true }]]);
  const familiar = await searchWeapons({ ...base, opponent: { ...base.opponent, history } }, fixture());
  assert.equal(ordinary.results[0].move, "d2d4");
  assert.equal(familiar.results[0].move, "g1f3");
  assert.equal(familiar.results[1].familiarFromOtherSide, true);
  assert.deepEqual(await searchWeapons(base, fixture()), ordinary);
});

test("cancellation interrupts a pending evaluator and an opening deadline allows later openings", async () => {
  const cancelled = new AbortController();
  const blocked = () => new Promise<never>(() => {});
  const search = searchWeapons(base, { evaluate: blocked, signal: cancelled.signal });
  cancelled.abort();
  await assert.rejects(search, { name: "AbortError" });

  const timed = new AbortController();
  let clock = 0;
  const openings = { ...base, lines: [...base.lines, { ...base.lines[0], opening: "Second" }] };
  let deadlines = 0;
  const { evaluate } = fixture();
  const progress: string[] = [];
  const result = await searchWeapons(openings, {
    evaluate(position) {
      if (deadlines > 1) return evaluate(position);
      clock += 1;
      queueMicrotask(() => timed.abort());
      return blocked();
    },
    now: () => clock,
    deadline: () => ++deadlines === 1 ? timed.signal : new AbortController().signal,
    onProgress: update => progress.push(update.stage),
  });
  assert.deepEqual(result.timedOutOpenings, ["King pawn"]);
  assert.ok(result.results.every(row => row.opening === "Second"));
  assert.ok(result.results.length > 0);
  assert.equal(progress.at(-1), "done");

  const budgeted = await searchWeapons({ ...base, openingBudgetMs: 1 }, {
    now: () => clock,
    async evaluate(position) { clock++; return evaluate(position); },
  });
  assert.deepEqual(budgeted.timedOutOpenings, ["King pawn"]);
});

test("search respects the study limit and skips positions inside the opening when asked to avoid it", async () => {
  const unrestricted = await searchWeapons(base, fixture());
  assert.ok(unrestricted.results.length > 0);
  assert.ok(unrestricted.results.every(weapon => weapon.newMoves > 0));
  const limited = await searchWeapons({ ...base, maxNewMoves: 0 }, fixture());
  assert.equal(limited.results.length, 0);

  const options = fixture();
  await searchWeapons({
    ...base, avoidOpening: true, lines: [{ opening: "King pawn", moves: ["e4", "e5", "Nf3"], openingPly: 1 }],
  }, options);
  assert.ok(options.calls.some(call => call.stage === "shortlist" && call.fen === DEFAULT_POSITION));
  assert.ok(!options.calls.some(call => call.stage === "shortlist" && new Chess(call.fen).moveNumber() === 2));
});

test("position searches compare engine alternatives at the end of the SAN path", async () => {
  const board = new Chess();
  const moves = ["e4", "e5", "Nf3", "Nc6"];
  for (const move of moves) board.move(move);
  const fen = board.fen();
  const { calls, evaluate } = fixture();
  const { results } = await searchWeapons({
    ...base, lines: [{ opening: "Position", moves, searchAtEnd: true }],
  }, { evaluate });
  assert.ok(results.length > 0);
  assert.ok(results.every(result => result.ply === moves.length + 1 && result.fen === fen));
  assert.ok(results.every(result => result.move !== result.mainMove));
  assert.equal(calls[0].fen, fen);
  assert.equal(calls[0].fens.length, moves.length + 1);
});
