import assert from "node:assert/strict";
import test from "node:test";
import { Chess } from "chess.js";
import { START_FEN } from "@/src/chess/tree";
import type { SharedEngineLease } from "@/src/engine/shared-engine";
import type { EngineLine } from "@/src/engine/stockfish-client";
import { offEngineLines, replayAnswerPosition } from "@/src/lib/ask-master/audit";
import { collectPositionPack, type PackPosition } from "./collect-pack";

const position: PackPosition = {
  fen: START_FEN, sanLine: [], lineFens: [START_FEN], engineBuild: "lite", engineThreads: 1, level: "1600-2000",
};

function fakeEngine() {
  let released = 0;
  let subscriptions = 0;
  const acquire = (slot: SharedEngineLease["slot"], build: SharedEngineLease["build"]): SharedEngineLease => {
    assert.equal(slot, "ask");
    return {
      slot, build, stop() {}, restart() {},
      analyze(...args) { assert.deepEqual(args, [position.fen, 18, 3, 1]); },
      subscribe() { subscriptions++; return () => { subscriptions--; }; },
      release() { released++; },
    };
  };
  return { acquire, stats: () => ({ released, subscriptions }) };
}

test("omits timed-out sources and still returns completed explorer data", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const engine = fakeEngine();
  const hanging: AbortSignal[] = [];
  t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) => {
    if (url.startsWith("/api/explorer?")) {
      const params = new URL(url, "https://example.test").searchParams;
      assert.equal(params.get("speeds"), "blitz,rapid,classical");
      assert.equal(params.get("askMasterLevel"), position.level);
      return Promise.resolve(Response.json({
        fen: position.fen, source: "lichess", opening: null,
        white: 1, draws: 0, black: 0, games: [],
        moves: [{ uci: "e2e4", san: "e4", games: 1, white: 1, draws: 0, black: 0, averageRating: null }],
      }));
    }
    hanging.push(init.signal!);
    return new Promise<Response>(() => {});
  });

  const pending = collectPositionPack(position, new AbortController().signal, engine.acquire);
  await new Promise<void>((resolve) => setImmediate(resolve));
  t.mock.timers.tick(4000);
  const pack = await pending;
  assert.equal(pack.lichess?.[0].san, "e4");
  assert.equal(pack.fen, position.fen);
  assert.equal(pack.engine, undefined);
  assert.equal(pack.xd, undefined);
  assert.equal(pack.xdGames, undefined);
  assert.equal(hanging.length, 2);
  assert.ok(hanging.every((signal) => signal.aborted));
  assert.deepEqual(engine.stats(), { released: 1, subscriptions: 0 });
});

test("aborting collection releases the engine and aborts in-flight fetches", async (t) => {
  const engine = fakeEngine();
  const controller = new AbortController();
  const requests: AbortSignal[] = [];
  t.mock.method(globalThis, "fetch", (_url: string, init: RequestInit) => {
    requests.push(init.signal!);
    return new Promise<Response>(() => {});
  });

  const pending = collectPositionPack(position, controller.signal, engine.acquire);
  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(requests.length, 3);
  assert.ok(requests.every((signal) => signal.aborted));
  assert.deepEqual(engine.stats(), { released: 1, subscriptions: 0 });
});

test("uses the deepest complete engine lines when depth 18 takes too long", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(globalThis, "fetch", () => new Promise<Response>(() => {}));
  let listener: ((info: Parameters<Parameters<SharedEngineLease["subscribe"]>[0]>[0]) => void) | undefined;
  const line = (multipv: number, san: string, uci: string) => ({
    multipv, depth: 12, scoreCp: 20, mate: null, pvUci: [uci], pvSan: [san], bound: null,
  });
  const acquire = (slot: SharedEngineLease["slot"], build: SharedEngineLease["build"]): SharedEngineLease => ({
    slot, build, stop() {}, restart() {}, release() {},
    subscribe(fn) { listener = fn; return () => {}; },
    analyze() {
      listener?.({
        depth: 12, running: true, ready: true, failed: false, nps: 0, nodes: 0, threaded: false, fen: position.fen,
        lines: [line(1, "e4", "e2e4"), line(2, "d4", "d2d4"), line(3, "Nf3", "g1f3")],
      });
    },
  });

  const pending = collectPositionPack(position, new AbortController().signal, acquire);
  await new Promise<void>((resolve) => setImmediate(resolve));
  t.mock.timers.tick(3600);
  await new Promise<void>((resolve) => setImmediate(resolve));
  t.mock.timers.tick(400);
  const pack = await pending;
  assert.equal(pack.engine?.length, 3);
});

test("requests Lichess data for the selected level and records it in the pack", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const engine = fakeEngine();
  const requests: URLSearchParams[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    if (url.startsWith("/api/explorer?")) {
      requests.push(new URL(url, "https://example.test").searchParams);
    }
    return new Response(null, { status: 503 });
  });

  for (const level of ["u1600", "1600-2000", "2000+"] as const) {
    const pending = collectPositionPack({ ...position, level }, new AbortController().signal, engine.acquire);
    t.mock.timers.tick(4000);
    assert.equal((await pending).level, level);
    assert.equal(requests.at(-1)?.get("askMasterLevel"), level);
  }
  assert.equal(requests.length, 3);
});

/** Maia moves without their worded text, which position-pack tests cover. */
function maiaMoves(pack: Awaited<ReturnType<typeof collectPositionPack>>) {
  return pack.maia?.moves.map(({ text, ...move }) => {
    assert.match(text, /Pinokio model rates/);
    return move;
  });
}

function respondingEngine(replyScore: number | undefined) {
  const calls: string[] = [];
  const line = (depth: number, multipv: number, scoreCp: number, pvUci: string[], pvSan: string[]): EngineLine =>
    ({ depth, multipv, scoreCp, mate: null, pvUci, pvSan, bound: null });
  const acquire = (slot: SharedEngineLease["slot"], build: SharedEngineLease["build"]): SharedEngineLease => {
    let listener: Parameters<SharedEngineLease["subscribe"]>[0] | undefined;
    return {
      slot, build, stop() {}, restart() {}, release() {},
      subscribe(fn) { listener = fn; return () => { listener = undefined; }; },
      analyze(fen, depth, multiPv) {
        calls.push(fen);
        const lines = multiPv === 3 ? [
          line(depth, 1, 25, ["e2e4"], ["e4"]),
          line(depth, 2, 0, ["d2d4", "d7d5"], ["d4", "d5"]),
          line(depth, 3, -300, ["g1f3", "d7d5"], ["Nf3", "d5"]),
        ] : replyScore === undefined ? [] : [
          line(depth, 1, replyScore, ["e7e5", "f4e5"], ["e5", "fxe5"]),
        ];
        listener?.({ depth, running: false, ready: true, failed: false, nps: 0, nodes: 0, threaded: false, fen, lines });
      },
    };
  };
  return { acquire, calls };
}

test("collects the top three Maia moves and audits refutations from both engine searches", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  const engine = respondingEngine(350);
  const pack = await collectPositionPack({ ...position, level: "2000+" }, new AbortController().signal, engine.acquire, {
    async analyze(request) {
      assert.deepEqual(request, { fens: [START_FEN], elo: 2200, oppoElo: 2200, lines: 3, model: "ft" });
      return { chances: null, moves: [
        { uci: "d2d4", prob: 0.15 }, { uci: "f2f4", prob: 0.4 }, { uci: "g1f3", prob: 0.2 },
        { uci: "a2a3", prob: 0.01 }, { uci: "e2e5", prob: 0.23 },
      ] };
    },
  });
  assert.deepEqual(engine.calls, [START_FEN, new Chess().move("f4").after]);
  assert.deepEqual({ ...pack.maia, moves: maiaMoves(pack) }, { elo: 2200, moves: [
    { san: "f4", trap: true }, { san: "Nf3", trap: true }, { san: "d4" },
  ] });
  assert.equal(pack.engine?.[0].san[0], "e4");
  assert.deepEqual(pack.engine?.[3], { san: ["f4", "e5", "fxe5"], eval: "-3.50" });
  const answerPosition = replayAnswerPosition(START_FEN, pack);
  assert.deepEqual(offEngineLines("[[1.f4 e5 2.fxe5]] [[1.Nf3 d5]]", answerPosition, pack), []);
  assert.equal(offEngineLines("[[1.f4 d5]]", answerPosition, pack).length, 1);
});

test("requires both Maia probability and engine loss to mark a trap", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  const engine = respondingEngine(5);
  const pack = await collectPositionPack({ ...position, level: "u1600" }, new AbortController().signal, engine.acquire, {
    async analyze({ elo }) {
      assert.equal(elo, 1800);
      return { chances: null, moves: [{ uci: "f2f4", prob: 0.7 }, { uci: "g1f3", prob: 0.04 }] };
    },
  });
  assert.deepEqual(maiaMoves(pack), [{ san: "f4" }, { san: "Nf3" }]);
  assert.equal(pack.engine?.length, 3);
});

test("failed Maia leaves the engine pack available", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  const engine = respondingEngine(undefined);
  const pack = await collectPositionPack(position, new AbortController().signal, engine.acquire, {
    async analyze() { throw new Error("model unavailable"); },
  });
  assert.equal(pack.maia, undefined);
  assert.equal(pack.engine?.length, 3);
});

test("deadlines bound Maia and the extra engine searches", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  const engine = respondingEngine(undefined);
  const request = new AbortController().signal;

  const slowMaia = collectPositionPack(position, request, engine.acquire, {
    analyze: () => new Promise(() => {}),
  });
  await new Promise<void>((resolve) => setImmediate(resolve));
  t.mock.timers.tick(4000);
  assert.equal((await slowMaia).maia, undefined);

  const slowReply = collectPositionPack(position, request, engine.acquire, {
    async analyze({ elo }) {
      assert.equal(elo, 1800);
      return { chances: null, moves: [{ uci: "f2f4", prob: 0.4 }, { uci: "g1f3", prob: 0.2 }] };
    },
  });
  await new Promise<void>((resolve) => setImmediate(resolve));
  t.mock.timers.tick(4000);
  const pack = await slowReply;
  assert.deepEqual(maiaMoves(pack), [{ san: "f4" }, { san: "Nf3", trap: true }]);
  assert.equal(pack.engine?.length, 3);
});

test("keeps at most the practical profile's traps per position and notes the Maia floor", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  const engine = respondingEngine(350);
  const pack = await collectPositionPack({ ...position, level: "u1600" }, new AbortController().signal, engine.acquire, {
    async analyze() {
      return { chances: null, moves: [{ uci: "f2f4", prob: 0.4 }, { uci: "g1f3", prob: 0.3 }, { uci: "a2a3", prob: 0.2 }] };
    },
  });
  // Nf3 loses in MultiPV and f4 after its reply search; the limit of two skips a3's search.
  assert.deepEqual(engine.calls, [START_FEN, new Chess().move("f4").after]);
  assert.deepEqual(maiaMoves(pack), [
    { san: "f4", trap: true }, { san: "Nf3", trap: true }, { san: "a3" },
  ]);
  assert.match(pack.maia?.floorNote ?? "", /minimum Elo of 1800/);
});
