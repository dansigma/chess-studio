import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import {
  PLENTYCHESS_INFO,
  PLENTYCHESS_MAX_THREADS,
  PLENTYCHESS_WORKER_URL,
  createPlentyChessEngine,
  plentychessThreads,
  supportsPlentyChess,
} from "./plentychess.ts";
import type { EngineInfo } from "./stockfish-client.ts";

type FakeInstance = {
  url: string;
  sent: string[];
  terminated: boolean;
  onmessage: ((event: { data: string }) => void) | null;
  onerror: (() => void) | null;
  emit: (data: string) => void;
  terminate: () => void;
  postMessage: (msg: string) => void;
};

const instances: FakeInstance[] = [];

class FakeWorker {
  sent: string[] = [];
  terminated = false;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  url: string;

  constructor(url: string) {
    this.url = url;
    instances.push(this as unknown as FakeInstance);
  }

  postMessage(msg: string): void {
    this.sent.push(msg);
  }

  terminate(): void {
    this.terminated = true;
  }

  emit(data: string): void {
    this.onmessage?.({ data });
  }
}

const originalWorker = Object.getOwnPropertyDescriptor(globalThis, "Worker");
const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");

function withCrossOriginIsolation(fn: () => void): void {
  Object.defineProperty(globalThis, "Worker", { value: FakeWorker, configurable: true });
  Object.defineProperty(globalThis, "crossOriginIsolated", { value: true, configurable: true });
  Object.defineProperty(globalThis, "navigator", { value: { hardwareConcurrency: 8 }, configurable: true });
  try {
    fn();
  } finally {
    delete (globalThis as { crossOriginIsolated?: unknown }).crossOriginIsolated;
    if (originalWorker) Object.defineProperty(globalThis, "Worker", originalWorker);
    else delete (globalThis as { Worker?: unknown }).Worker;
    if (originalNavigator) Object.defineProperty(globalThis, "navigator", originalNavigator);
    else delete (globalThis as { navigator?: unknown }).navigator;
  }
}

afterEach(() => {
  instances.length = 0;
});

function snap(engine: ReturnType<typeof createPlentyChessEngine>): EngineInfo {
  let info!: EngineInfo;
  const unsub = engine.subscribe((snapshot) => {
    info = snapshot;
  });
  unsub();
  return info;
}

const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

test("PLENTYCHESS_INFO and PLENTYCHESS_WORKER_URL match spec", () => {
  assert.equal(PLENTYCHESS_WORKER_URL, "/engine/plentychess/plentychess-fb2e2b2-0179r.js");
  assert.deepEqual(PLENTYCHESS_INFO, { label: "PlentyChess", size: "71 MB" });
  assert.equal(supportsPlentyChess(), false);
});

test("createPlentyChessEngine runs multi-threaded, sends Threads, never sends UCI_ShowWDL", () => {
  withCrossOriginIsolation(() => {
    assert.equal(supportsPlentyChess(), true);
    const engine = createPlentyChessEngine();
    engine.analyze(START_FEN, 18, 3, 4);

    assert.equal(instances.length, 1);
    const worker = instances[0];
    assert.equal(worker.url, PLENTYCHESS_WORKER_URL);
    assert.equal(snap(engine).threaded, true);

    worker.emit("uciok");
    worker.emit("readyok");
    worker.emit("readyok");

    assert.ok(worker.sent.includes("setoption name Hash value 16"));
    assert.ok(worker.sent.includes("setoption name Threads value 4"));
    assert.ok(worker.sent.includes("setoption name MultiPV value 3"));
    assert.ok(!worker.sent.some((msg) => msg.includes("UCI_ShowWDL")));
    assert.ok(worker.sent.includes(`position fen ${START_FEN}`));
    assert.ok(worker.sent.includes("go depth 18"));

    worker.emit("info depth 14 seldepth 20 multipv 1 score cp 28 nodes 12000 nps 300000 pv e2e4 e7e5");
    const current = snap(engine);
    assert.equal(current.lines.length, 1);
    assert.equal(current.lines[0]?.wdl, undefined);
    assert.equal(current.lines[0]?.scoreCp, 28);
    assert.deepEqual(current.lines[0]?.pvSan, ["e4", "e5"]);

    engine.dispose();
  });
});

test("plentychessThreads shares remaining cores and caps at 16", () => {
  assert.equal(PLENTYCHESS_MAX_THREADS, 16);
  assert.equal(plentychessThreads(4, 8), 4);
  assert.equal(plentychessThreads(6, 8), 2);
  assert.equal(plentychessThreads(8, 8), 1);
  assert.equal(plentychessThreads(1, 1), 1);
  assert.equal(plentychessThreads(20, 64), 16);
  assert.equal(plentychessThreads(16, 32), 16);
  assert.equal(plentychessThreads(0, 8), 1);
});

test("createPlentyChessEngine ignores non-UCI startup and status lines", () => {
  withCrossOriginIsolation(() => {
    const engine = createPlentyChessEngine();
    engine.start();
    const worker = instances[0];

    worker.emit("Generated magics in 14ms");
    worker.emit("UCI thread running");
    assert.equal(snap(engine).ready, false);

    worker.emit("uciok");
    worker.emit("readyok");
    assert.equal(snap(engine).ready, true);

    engine.analyze(START_FEN, 16, 1, 2);
    worker.emit("readyok");

    worker.emit("Generated magics in 14ms");
    worker.emit("UCI thread running");
    worker.emit("info string NNUE evaluation using plenty.nn");
    assert.equal(snap(engine).lines.length, 0);

    worker.emit("info depth 12 multipv 1 score cp 19 nodes 5000 nps 100000 pv d2d4 d7d5");
    assert.equal(snap(engine).lines.length, 1);
    assert.equal(snap(engine).lines[0]?.scoreCp, 19);

    engine.dispose();
  });
});
