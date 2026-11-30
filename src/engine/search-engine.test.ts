import assert from "node:assert/strict";
import test from "node:test";
import type { EngineInfo, EngineLine } from "@/src/engine/stockfish-client";
import { createSearchEngine } from "./search-engine.ts";

const FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

function line(multipv: number, scoreCp: number, uci: string): EngineLine {
  return { multipv, depth: 12, scoreCp, mate: null, pvUci: [uci], pvSan: [], bound: null };
}

function info(partial: Partial<EngineInfo>): EngineInfo {
  return { depth: 0, running: true, ready: true, failed: false, lines: [], nps: 0, nodes: 0, threaded: false, fen: FEN, ...partial };
}

type Listener = (value: EngineInfo) => void;

function fakeClient() {
  let listener: Listener | null = null;
  const calls: unknown[][] = [];
  return {
    client: {
      analyze: (...args: unknown[]) => {
        calls.push(args);
      },
      subscribe: (next: Listener) => {
        listener = next;
        return () => {
          listener = null;
        };
      },
    },
    calls,
    emit: (value: EngineInfo) => listener?.(value),
    hasListener: () => listener !== null,
  };
}

test("resolves with all lines, white-relative, once the target depth is reached", async () => {
  const fake = fakeClient();
  const engine = createSearchEngine(fake.client as never, 2, () => false);
  const pending = engine.analyze(FEN, { depth: 12, lines: 3, timeoutMs: 1000, fresh: true });
  assert.deepEqual(fake.calls[0], [FEN, 12, 3, 2, undefined, true]);
  fake.emit(info({ depth: 8, lines: [line(1, 20, "e2e4")] }));
  fake.emit(info({ depth: 12, lines: [line(1, 30, "e2e4"), line(2, 10, "d2d4"), line(3, 0, "c2c4")] }));
  const result = await pending;
  assert.equal(result?.lines.length, 3);
  assert.equal(result?.lines[0].whitePawns, 0.3);
  assert.equal(result?.lines[1].uci, "d2d4");
  assert.equal(fake.hasListener(), false);
});

test("a search that is silent for a while and then resumes still resolves", async () => {
  const fake = fakeClient();
  const engine = createSearchEngine(fake.client as never, 1, () => false);
  const pending = engine.analyze(FEN, { depth: 12, lines: 3, timeoutMs: 1000, fresh: false });
  fake.emit(info({ depth: 6, lines: [line(1, 20, "e2e4")] }));
  // The client delivers nothing for a while, then the search resumes.
  await new Promise((resolve) => setTimeout(resolve, 15));
  fake.emit(info({ depth: 12, running: false, lines: [line(1, 25, "e2e4"), line(2, 10, "d2d4"), line(3, 0, "c2c4")] }));
  const result = await pending;
  assert.equal(result?.depth, 12);
  assert.equal(result?.lines[0].whitePawns, 0.25);
});

test("a search cut short is re-issued instead of graded", async () => {
  const fake = fakeClient();
  const engine = createSearchEngine(fake.client as never, 1, () => false);
  const pending = engine.analyze(FEN, { depth: 16, lines: 3, timeoutMs: 1000, fresh: false, legalMoves: 20 });
  // A stopped search: shallow, one stale line, not running.
  fake.emit(info({ depth: 13, running: false, lines: [line(1, 80, "e2e4")] }));
  assert.equal(fake.calls.length, 2);
  fake.emit(info({ depth: 16, running: false, lines: [line(1, 30, "e2e4"), line(2, 10, "d2d4"), line(3, 0, "c2c4")] }));
  const result = await pending;
  assert.equal(result?.depth, 16);
  assert.equal(result?.lines.length, 3);
});

test("a shallow end is accepted for a forced move or a found mate", async () => {
  const forced = fakeClient();
  const forcedPending = createSearchEngine(forced.client as never, 1, () => false).analyze(FEN, {
    depth: 16,
    lines: 3,
    timeoutMs: 1000,
    fresh: false,
    legalMoves: 1,
  });
  forced.emit(info({ depth: 1, running: false, lines: [line(1, 0, "e2e4")] }));
  assert.equal((await forcedPending)?.depth, 1);
  assert.equal(forced.calls.length, 1);

  const mate = fakeClient();
  const matePending = createSearchEngine(mate.client as never, 1, () => false).analyze(FEN, {
    depth: 16,
    lines: 3,
    timeoutMs: 1000,
    fresh: false,
    legalMoves: 20,
  });
  mate.emit(info({ depth: 7, running: false, lines: [{ ...line(1, 0, "e2e4"), scoreCp: null, mate: 3 }, line(2, -50, "d2d4"), line(3, -60, "c2c4")] }));
  assert.equal((await matePending)?.depth, 7);
  assert.equal(mate.calls.length, 1);
});

test("after the restarts are used up the shallow result is accepted", async () => {
  const fake = fakeClient();
  const engine = createSearchEngine(fake.client as never, 1, () => false);
  const pending = engine.analyze(FEN, { depth: 16, lines: 3, timeoutMs: 1000, fresh: false, legalMoves: 20 });
  for (let i = 0; i < 3; i += 1) {
    fake.emit(info({ depth: 11, running: false, lines: [line(1, 20, "e2e4"), line(2, 10, "d2d4"), line(3, 0, "c2c4")] }));
  }
  assert.equal((await pending)?.depth, 11);
  assert.equal(fake.calls.length, 3);
});

test("a timeout resolves with the latest partial result", async () => {
  const fake = fakeClient();
  const engine = createSearchEngine(fake.client as never, 1, () => false);
  const pending = engine.analyze(FEN, { depth: 12, lines: 3, timeoutMs: 10, fresh: false });
  fake.emit(info({ depth: 7, lines: [line(1, 40, "e2e4")] }));
  const result = await pending;
  assert.equal(result?.depth, 7);
  assert.equal(fake.hasListener(), false);
});

test("snapshots of another position are ignored and a cancel resolves null", async () => {
  const fake = fakeClient();
  let cancelled = false;
  const engine = createSearchEngine(fake.client as never, 1, () => cancelled);
  const pending = engine.analyze(FEN, { depth: 12, lines: 3, timeoutMs: 1000, fresh: false });
  fake.emit(info({ depth: 12, fen: "8/8/8/8/8/8/8/K6k w - - 0 1", lines: [line(1, 99, "a1a2")] }));
  cancelled = true;
  fake.emit(info({ depth: 3, lines: [line(1, 5, "e2e4")] }));
  assert.equal(await pending, null);
});

test("a failed worker resolves immediately instead of waiting for the timeout", async () => {
  const fake = fakeClient();
  const engine = createSearchEngine(fake.client as never, 1, () => false);
  const started = Date.now();
  const pending = engine.analyze(FEN, { depth: 12, lines: 3, timeoutMs: 5000, fresh: true });
  fake.emit(info({ failed: true, ready: false, running: true }));
  assert.equal(await pending, null);
  assert.ok(Date.now() - started < 1000);
});

test("abort resolves every in-flight search with null and clears the timers", async () => {
  const a = fakeClient();
  const engine = createSearchEngine(a.client as never, 1, () => false);
  const first = engine.analyze(FEN, { depth: 12, lines: 3, timeoutMs: 60_000, fresh: true });
  const second = engine.analyze(FEN, { depth: 12, lines: 3, timeoutMs: 60_000, fresh: true });
  engine.abort();
  assert.equal(await first, null);
  assert.equal(await second, null);
  assert.equal(a.hasListener(), false);
});

test("strict MultiPV waits for every requested line and preserves side-to-move WDL", async () => {
  const fake = fakeClient();
  const engine = createSearchEngine(fake.client as never, 1, () => false);
  const pending = engine.analyze(FEN, {
    depth: 12, lines: 2, timeoutMs: 1000, fresh: true, requireCompleteDepth: true,
  });
  const best = { ...line(1, 30, "e2e4"), wdl: [60, 936, 4] as [number, number, number] };
  fake.emit(info({ depth: 12, lines: [best, { ...line(2, 10, "d2d4"), depth: 11 }] }));
  assert.ok(fake.hasListener());
  fake.emit(info({ depth: 12, lines: [best, line(2, 5, "d2d4")] }));
  const result = await pending;
  assert.equal(result?.depth, 12);
  assert.deepEqual(result?.lines[0].wdl, [60, 936, 4]);
  assert.equal(result?.lines[1].whitePawns, 0.05);
});
