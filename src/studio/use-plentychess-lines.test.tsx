import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { act, cleanup, renderHook } from "@testing-library/react";
import { PLENTYCHESS_WORKER_URL } from "@/src/engine/plentychess";
import { setupDom, teardownDom } from "../test-utils/dom.ts";
import type { EngineInfo } from "@/src/engine/stockfish-client";
import { usePlentyChessLines } from "./use-plentychess-lines.ts";

/** Reads the hook value without TypeScript narrowing it across act()/rerender. */
const current = (result: { current: EngineInfo | null }): EngineInfo | null => result.current;

type FakeInstance = {
  url: string;
  sent: string[];
  terminated: boolean;
  onmessage: ((event: { data: string }) => void) | null;
  onerror: (() => void) | null;
  emit: (data: string) => void;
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

before(() => setupDom());
afterEach(() => {
  cleanup();
  instances.length = 0;
  delete (globalThis as { crossOriginIsolated?: unknown }).crossOriginIsolated;
  if (originalWorker) Object.defineProperty(globalThis, "Worker", originalWorker);
  else delete (globalThis as { Worker?: unknown }).Worker;
  if (originalNavigator) Object.defineProperty(globalThis, "navigator", originalNavigator);
  else delete (globalThis as { navigator?: unknown }).navigator;
});
after(() => teardownDom());

const FEN_A = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const FEN_B = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1";

function enableIsolation(): void {
  Object.defineProperty(globalThis, "Worker", { value: FakeWorker, configurable: true });
  Object.defineProperty(globalThis, "crossOriginIsolated", { value: true, configurable: true });
  Object.defineProperty(globalThis, "navigator", { value: { hardwareConcurrency: 8 }, configurable: true });
}

test("never creates a worker when supportsPlentyChess() is false", () => {
  Object.defineProperty(globalThis, "Worker", { value: FakeWorker, configurable: true });
  const { result, unmount } = renderHook(() =>
    usePlentyChessLines({ enabled: true, fen: FEN_A, depth: 18, multiPv: 2, threads: 4 }),
  );
  assert.equal(instances.length, 0);
  assert.equal(result.current, null);
  unmount();
});

test("starts lazily on enable, updates on FEN change, stops on disable, disposes on unmount", () => {
  enableIsolation();

  const { result, rerender, unmount } = renderHook(
    ({ enabled, fen, depth, multiPv, threads }) =>
      usePlentyChessLines({ enabled, fen, depth, multiPv, threads }),
    { initialProps: { enabled: false, fen: FEN_A, depth: 18, multiPv: 2, threads: 4 } },
  );

  // Disabled initially: no worker created.
  assert.equal(instances.length, 0);
  assert.equal(result.current, null);

  // Enable: lazily creates one worker and starts search.
  rerender({ enabled: true, fen: FEN_A, depth: 18, multiPv: 2, threads: 4 });
  assert.equal(instances.length, 1);
  const worker = instances[0];
  assert.equal(worker.url, PLENTYCHESS_WORKER_URL);
  assert.equal(worker.terminated, false);
  assert.equal(current(result)?.fen, FEN_A);
  assert.equal(current(result)?.running, true);
  assert.equal(current(result)?.threaded, true);

  act(() => {
    worker.emit("Generated magics in 10ms");
    worker.emit("UCI thread running");
    worker.emit("uciok");
    worker.emit("readyok");
    worker.emit("readyok");
    worker.emit("info depth 14 multipv 1 score cp 32 nodes 5000 nps 120000 pv e2e4 e7e5");
  });

  assert.ok(worker.sent.includes("setoption name Threads value 4"));
  assert.ok(worker.sent.includes("setoption name MultiPV value 2"));
  assert.ok(!worker.sent.some((msg) => msg.includes("UCI_ShowWDL")));
  assert.equal(current(result)?.lines.length, 1);
  assert.equal(current(result)?.lines[0]?.scoreCp, 32);
  assert.equal(current(result)?.lines[0]?.wdl, undefined);

  // Disable: stops search, keeps worker alive.
  worker.sent.length = 0;
  rerender({ enabled: false, fen: FEN_A, depth: 18, multiPv: 2, threads: 4 });
  assert.equal(instances.length, 1);
  assert.equal(worker.terminated, false);
  assert.ok(worker.sent.includes("stop"));
  assert.equal(current(result)?.running, false);

  // Re-enable on a new FEN: reuses the same worker.
  worker.sent.length = 0;
  rerender({ enabled: true, fen: FEN_B, depth: 20, multiPv: 3, threads: 2 });
  assert.equal(instances.length, 1);
  assert.equal(current(result)?.fen, FEN_B);
  assert.equal(current(result)?.running, true);

  act(() => {
    worker.emit("readyok");
    worker.emit("bestmove e2e4");
    worker.emit("info depth 12 multipv 1 score cp -15 nodes 2000 nps 90000 pv c7c5 g1f3");
  });

  assert.ok(worker.sent.includes("setoption name Threads value 2"));
  assert.ok(worker.sent.includes("setoption name MultiPV value 3"));
  assert.ok(worker.sent.includes(`position fen ${FEN_B}`));
  assert.ok(worker.sent.includes("go depth 20"));
  assert.equal(current(result)?.lines[0]?.scoreCp, -15);

  // Unmount: disposes worker.
  unmount();
  assert.equal(worker.terminated, true);
});
