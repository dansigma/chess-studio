import assert from "node:assert/strict";
import test from "node:test";
import { gzipSync } from "node:zlib";
import { Chess, DEFAULT_POSITION } from "chess.js";
import { bookKey } from "@/src/chess/opening-book";
import type { CountsBook } from "@/src/chess/opening-book-counts-format";
import type { PlayerGame } from "@/src/lib/player-types";
import fixture from "@/scripts/opening-prep/fixtures/opponent-model.json" with { type: "json" };
import {
  buildOpponentHistory, buildOpponentHistoryAsync, difficulty, OPPONENT_HISTORY_MAX_PLY, expectedScore, familiarFromOtherSide, opponentPolicy, outOfPreparation,
} from "./opponent-model";
import { loadOpeningPrepTable, MAIA_BANDS, parseOpeningPrepTable } from "./opening-prep-table";

const NOW = Date.UTC(2026, 0, 1);
const DAY = 86_400_000;
const key = bookKey(fixture.fen);
const row = {
  key: key.toString(16).padStart(16, "0"),
  stockfish: fixture.stockfish,
  maia: Object.fromEntries(MAIA_BANDS.map((band, i) => [
    band, i === 0 ? fixture.maia : { policy: [["a8b8", 0.6 - i * 0.1]] },
  ])),
};

function gzipTable(records = 1): Buffer<ArrayBuffer> {
  return gzipSync(`${JSON.stringify({ format: "opening-prep-v1", records })}\n${JSON.stringify(row)}`);
}

async function tableForTest() {
  const buffer = gzipTable();
  const stream = new ReadableStream<Uint8Array<ArrayBuffer>>({
    start(controller) {
      for (let i = 0; i < buffer.length; i += 7) controller.enqueue(buffer.subarray(i, i + 7));
      controller.close();
    },
  });
  const table = await parseOpeningPrepTable(stream);
  assert.notEqual(table, "unavailable");
  if (table === "unavailable") throw new Error("Fixture failed to parse");
  return table;
}

function game(id: string, moves: string, extra: Partial<PlayerGame> = {}): PlayerGame {
  return {
    id, moves, color: "white", playedAt: NOW, year: null, month: null,
    winner: null, whiteName: "White", blackName: "Black", whiteRating: null,
    blackRating: null, event: null, eco: null, opening: null, playerResult: null,
    ...extra,
  };
}

const countsBook: CountsBook = {
  maxPly: 40, keyCount: 1, entryCount: 2,
  positionFor: k => k === key ? {
    total: 9, // The counts format can record omitted mass in the position total.
    moves: Object.entries(fixture.book).map(([uci, games]) => ({ uci, games })),
  } : null,
};
const emptyOpponent = { rating: 2000, history: buildOpponentHistory([], NOW) };

function close(actual: number | undefined, expected: number) {
  assert.ok(actual !== undefined && Math.abs(actual - expected) < 1e-12, `${actual} ≈ ${expected}`);
}

test("streamed table decodes rows and the model reports missing positions", async () => {
  const table = await tableForTest();
  assert.equal(table.size, 1);
  assert.deepEqual(table.positionFor(key, 2000), { stockfish: fixture.stockfish, maia: fixture.maia.policy });
  assert.equal(table.positionFor(0n, 2000), "unknown");
  assert.equal(opponentPolicy(DEFAULT_POSITION, emptyOpponent, table), "unknown");
  assert.equal(opponentPolicy(fixture.fen, emptyOpponent, "unavailable"), "unavailable");
  assert.equal(difficulty([], "unavailable"), "unavailable");
  assert.equal(difficulty([], new Map()), "unknown");
  assert.equal(await parseOpeningPrepTable(new Response(new Uint8Array(gzipTable(2))).body!), "unavailable");
});

test("loader shares in-flight work, caches success and debounces failed downloads", async t => {
  let resolveFetch!: (response: Response) => void;
  const fetchMock = t.mock.method(globalThis, "fetch", () => new Promise<Response>(resolve => {
    resolveFetch = resolve;
  }));
  const first = loadOpeningPrepTable();
  assert.equal(first, loadOpeningPrepTable());
  assert.equal(fetchMock.mock.calls[0].arguments[0], "/engine/opening-prep/opening-prep-v1-d18-2000.jsonl.gz");
  resolveFetch(new Response(null, { status: 404 }));
  assert.equal(await first, "unavailable");
  assert.equal(await loadOpeningPrepTable(), "unavailable");
  assert.equal(fetchMock.mock.callCount(), 1);

  const retry = loadOpeningPrepTable({ retry: true });
  resolveFetch(new Response(new Uint8Array(gzipTable())));
  const table = await retry;
  assert.notEqual(table, "unavailable");
  assert.equal(await loadOpeningPrepTable(), table);
  assert.equal(fetchMock.mock.callCount(), 2);
});

test("shared fixture matches the Python backtest blend and lambda", async () => {
  const table = await tableForTest();
  const opponent = {
    ...emptyOpponent,
    history: buildOpponentHistory([game("0", "Kb7", { color: "black", pgn: `[FEN "${fixture.fen}"]` })], NOW),
  };
  const policy = opponentPolicy(fixture.fen, opponent, table, countsBook);
  const position = table.positionFor(key, 2000);
  assert.ok(typeof policy !== "string" && position !== "unknown");
  for (const [uci, p] of Object.entries(fixture.policy)) close(policy.get(uci), p);
  const metrics = difficulty(position.stockfish, policy);
  assert.ok(typeof metrics !== "string");
  close(metrics.lambda, fixture.lambda);
  close(metrics.errorChance, fixture.lambda * 0.5);
  close(metrics.onlyMoveGap, 0.1);
  close(metrics.rightMoveProbability, fixture.policy.a8b8);
  close(metrics.errorProbability, fixture.policy.a8b7);
  close(metrics.coverage, 1);
});

test("no history gives the prior and many consistent games dominate it", async () => {
  const table = await tableForTest();
  const bookPrior = opponentPolicy(fixture.fen, emptyOpponent, table, countsBook);
  assert.ok(typeof bookPrior !== "string");
  close(bookPrior.get("a8b8"), 0.775);
  for (const [rating, expected] of [[1000, 0.8], [2100, 0.8], [2101, 0.5], [2300, 0.5], [2301, 0.4], [2500, 0.4], [2501, 0.3], [3000, 0.3]]) {
    const maia = opponentPolicy(fixture.fen, { ...emptyOpponent, rating }, table);
    assert.ok(typeof maia !== "string");
    close(maia.get("a8b8"), expected);
    close([...maia.values()].reduce((sum, p) => sum + p, 0), 1);
  }

  const games = Array.from({ length: 100 }, (_, i) =>
    game(String(i), "Kb7", { color: "black", pgn: `[FEN "${fixture.fen}"]` }));
  const policy = opponentPolicy(fixture.fen, { rating: 2000, history: buildOpponentHistory(games, NOW) }, table, countsBook);
  assert.ok(typeof policy !== "string" && policy.get("a8b7")! > 0.99);
});

test("decay follows UTC days and the preparation threshold is strict", () => {
  const recent = game("recent", "e4", { playedAt: NOW - 547 * DAY });
  const old = game("old", "d4", { playedAt: NOW - 548 * DAY });
  const history = buildOpponentHistory([recent, old], NOW);
  const own = history.get(bookKey(DEFAULT_POSITION))?.own;
  close(own?.get("e2e4"), 0.5 ** (547 / (365.2425 * 1.5)));
  close(own?.get("d2d4"), 0.5 ** (548 / (365.2425 * 1.5)));
  assert.equal(outOfPreparation(DEFAULT_POSITION, { rating: 2200, history: buildOpponentHistory([recent], NOW) }), false);
  assert.equal(outOfPreparation(DEFAULT_POSITION, { rating: 2200, history: buildOpponentHistory([old], NOW) }), true);
  assert.equal(outOfPreparation(DEFAULT_POSITION, {
    rating: 2200, history: new Map([[bookKey(DEFAULT_POSITION), { own: new Map([["e2e4", 0.5]]), otherSide: false }]]),
  }), false);
});

test("transpositions count, repeats count once per game, and the other colour only adds familiarity", () => {
  const board = new Chess();
  for (const san of ["Nf3", "Nf6", "g3", "g6"]) board.move(san);
  const position = board.fen();
  const games = [
    game("a", "Nf3 Nf6 g3 g6 Bg2"),
    game("b", "g3 g6 Nf3 Nf6 Bg2"),
  ];
  const sameSide = { rating: 2200, history: buildOpponentHistory(games, NOW) };
  assert.equal(familiarFromOtherSide(position, sameSide), false);
  const other = game("c", "g3 g6 Nf3 Nf6", { color: "black", playedAt: null });
  const opponent = { rating: 2200, history: buildOpponentHistory([...games, other], NOW) };
  assert.equal(familiarFromOtherSide(position, opponent), true);
  assert.deepEqual([...opponent.history.get(bookKey(position))!.own], [["f1g2", 2]]);
  const repeated = game("d", "Nf3 Nf6 Ng1 Ng8 e4");
  assert.deepEqual([...buildOpponentHistory([repeated], NOW).get(bookKey(DEFAULT_POSITION))!.own], [["g1f3", 1]]);
});

test("difficulty distinguishes an unlikely only move from good alternatives and reports partial coverage", () => {
  const policy = new Map([["a8b8", 0.05], ["a8b7", 0.85], ["a8a7", 0.1]]);
  const best = { uci: "a8b8", wdl: [800, 200, 0] } as const;
  const only = difficulty([best, { uci: "a8b7", wdl: [0, 0, 1000] }], policy);
  const easy = difficulty([best, { uci: "a8b7", wdl: [810, 180, 10] }], policy);
  assert.ok(typeof only !== "string" && typeof easy !== "string");
  close(only.lambda, 0.765);
  close(only.rightMoveProbability, 0.05);
  close(only.coverage, 0.9);
  close(easy.lambda, 0);
  close(easy.rightMoveProbability, 0.9);
  close(expectedScore([100, 800, 100], "win"), 0.3);
  close(expectedScore([100, 800, 100], "balanced"), 0.5);
  close(expectedScore([100, 800, 100], "solid"), 0.66);
  const win = difficulty([best, { uci: "a8b7", wdl: [810, 180, 10] }], policy, "win");
  assert.ok(typeof win !== "string");
  close(win.rightMoveProbability, 0.85);
});

test("difficulty charges unevaluated policy mass the worst listed regret when all five lines are present", () => {
  const lines = [
    { uci: "a1a2", wdl: [500, 500, 0] },
    { uci: "a1a3", wdl: [480, 520, 0] },
    { uci: "a1a4", wdl: [450, 550, 0] },
    { uci: "a1a5", wdl: [400, 600, 0] },
    { uci: "a1a6", wdl: [300, 600, 100] },
  ] as const;
  const policy = new Map([["a1a2", 0.5], ["h1h2", 0.5]]);
  const metrics = difficulty(lines, policy);
  assert.ok(typeof metrics !== "string");
  close(metrics.coverage, 0.5);
  // best E = 0.75, worst listed E = 0.6 -> floor 0.15 on the unevaluated half
  close(metrics.lambda, 0.075);
  close(metrics.errorProbability, 0.5);
  const short = difficulty(lines.slice(0, 4), policy);
  assert.ok(typeof short !== "string");
  close(short.lambda, 0);
});

test("the table keeps the best line's clamped centipawns and each band's Maia value head", async () => {
  const valued = {
    key: "00000000000000ab",
    stockfish: [{ uci: "e2e4", score: { mate: -3 }, wdl: [0, 0, 1000] }],
    maia: Object.fromEntries(MAIA_BANDS.map((band, i) => [band, {
      policy: [["e2e4", 1]], wdl: [0.1 * (i + 1), 0.5, 0.5 - 0.1 * (i + 1)],
    }])),
  };
  const plain = { ...valued, key: "00000000000000ac", stockfish: [{ uci: "e2e4", wdl: [0, 0, 1000] }],
    maia: Object.fromEntries(MAIA_BANDS.map(band => [band, { policy: [["e2e4", 1]] }])) };
  const lines = [{ format: "opening-prep-v1", records: 2 }, valued, plain].map(value => JSON.stringify(value)).join("\n");
  const buffer = gzipSync(lines);
  const table = await parseOpeningPrepTable(new ReadableStream<Uint8Array<ArrayBuffer>>({
    start(controller) { controller.enqueue(new Uint8Array(buffer)); controller.close(); },
  }));
  assert.ok(table !== "unavailable");
  const at2400 = table.positionFor(0xabn, 2400);
  assert.ok(at2400 !== "unknown");
  assert.equal(at2400.cp, -1000);
  assert.deepEqual(at2400.maiaWdl?.map(value => Math.round(value * 100) / 100), [0.3, 0.5, 0.2]);
  const bare = table.positionFor(0xacn, 2000);
  assert.ok(bare !== "unknown");
  assert.equal(bare.cp, undefined);
  assert.equal(bare.maiaWdl, undefined);
});

test("history stops at the search horizon and the async builder matches the sync one", async () => {
  // Knight shuffles repeat positions, so build a long game of distinct moves instead.
  const board = new Chess();
  const sans: string[] = [];
  while (sans.length < OPPONENT_HISTORY_MAX_PLY + 10) {
    const moves = board.moves();
    const move = moves[sans.length % moves.length];
    sans.push(board.move(move).san);
    if (board.isGameOver()) break;
  }
  assert.ok(sans.length > OPPONENT_HISTORY_MAX_PLY);
  const games = [game("long", sans.join(" ")), ...Array.from({ length: 45 }, (_, i) => game(`g${i}`, "e4 e5 Nf3"))];
  const history = buildOpponentHistory(games, NOW);

  const replay = new Chess();
  for (const san of sans.slice(0, OPPONENT_HISTORY_MAX_PLY)) replay.move(san);
  assert.ok(history.has(bookKey(replay.fen())), "the position at the horizon is recorded");
  replay.move(sans[OPPONENT_HISTORY_MAX_PLY]);
  assert.equal(history.has(bookKey(replay.fen())), false, "later positions are not");

  const asyncHistory = await buildOpponentHistoryAsync(games, NOW);
  const flatten = (h: typeof history) => JSON.stringify(Array.from(h, ([key, entry]) =>
    [key.toString(), [...entry.own], entry.otherSide, entry.games]));
  assert.equal(flatten(asyncHistory), flatten(history));

  const aborted = new AbortController();
  aborted.abort();
  await assert.rejects(buildOpponentHistoryAsync(games, NOW, aborted.signal));
});
