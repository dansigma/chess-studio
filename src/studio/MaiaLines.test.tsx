import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, test, type TestContext } from "node:test";
import { act, cleanup, render } from "@testing-library/react";
import { DEFAULT_POSITION } from "chess.js";
import type { MaiaResponse } from "@/src/engine/maia/protocol";
import { setupDom, teardownDom } from "../test-utils/dom.ts";

const { MaiaLines } = await import("./MaiaLines.tsx");
const { useStudioStore } = await import("@/src/store/studio-store.ts");
const { DEFAULT_SETTINGS } = await import("@/src/store/slices/settings.ts");
const { importPgn } = await import("@/src/chess/pgn.ts");

before(() => setupDom());
after(() => teardownDom());
afterEach(() => cleanup());

let reply: ((data: MaiaResponse) => void) | undefined;
let postCount = 0;
let sfWorkers: Array<{
  url: string;
  commands: string[];
  emit: (line: string) => void;
  fail: () => void;
  terminated: boolean;
}> = [];

function installMockWorker(t: TestContext) {
  postCount = 0;
  reply = undefined;
  sfWorkers = [];

  class MockWorker {
    onmessage: ((event: { data: unknown }) => void) | undefined;
    onerror: (() => void) | undefined;
    private readonly isSf: boolean;
    private readonly sfRecord: (typeof sfWorkers)[number] | null = null;
    constructor(url: string | URL) {
      const urlStr = String(url);
      this.isSf = urlStr.includes("stockfish");
      if (this.isSf) {
        const rec = {
          url: urlStr,
          commands: [] as string[],
          emit: (line: string) => this.onmessage?.({ data: line }),
          fail: () => this.onerror?.(),
          terminated: false,
        };
        this.sfRecord = rec;
        sfWorkers.push(rec);
      } else {
        reply = (data) => this.onmessage?.({ data });
      }
    }
    postMessage(cmd: unknown) {
      if (this.isSf) {
        this.sfRecord?.commands.push(String(cmd));
      } else {
        postCount++;
      }
    }
    terminate() {
      if (this.sfRecord) this.sfRecord.terminated = true;
    }
  }

  const previousWorker = Object.getOwnPropertyDescriptor(globalThis, "Worker");
  Object.defineProperty(globalThis, "Worker", { configurable: true, value: MockWorker });
  t.after(() => {
    if (previousWorker) Object.defineProperty(globalThis, "Worker", previousWorker);
    else Reflect.deleteProperty(globalThis, "Worker");
  });
}

beforeEach(() => {
  const { title, tree, path, headers } = importPgn('[Event "MaiaLines test"]\n\n*');
  useStudioStore.setState({
    boards: [{
      id: "maia-lines-board",
      remoteId: null,
      title,
      tree,
      path,
      headers,
      orientation: "white",
      repertoireColor: null,
      dirty: false,
      preview: false,
    }],
    activeBoardId: "maia-lines-board",
    settings: { ...DEFAULT_SETTINGS, locale: "en", maiaEnabled: true, maiaElo: 2000, maiaChancesMode: "classical" },
    workspaceView: "studio",
    evalByFen: {},
    engineActive: false,
  });
});

const rawResult = {
  moves: [{ uci: "e2e4", prob: 0.45 }],
  chances: { white: 0.15, draw: 0.74, black: 0.11 },
};

test("MaiaLines uses combined chances at depth >= 14 when engine is active, and recombines without rerunning Maia", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  installMockWorker(t);

  const view = render(<MaiaLines onPlay={() => undefined} />);
  act(() => t.mock.timers.tick(150));
  assert.equal(postCount, 1);

  await act(async () => reply?.({ result: rawResult }));
  // Engine inactive and no eval: falls back to Maia-only classical calibration (3% / 95% / 2%).
  assert.ok(view.getByRole("img", { name: "Chances of this position in a classical game between two 2000 players: White 3%, draw 95%, Black 2%" }));

  // Depth < 14 with active engine still falls back.
  act(() => {
    useStudioStore.getState().setEngineActive(true);
    useStudioStore.getState().putEvalCache(DEFAULT_POSITION, { pawns: 0.3, label: "+0.30", depth: 13 });
  });
  assert.ok(view.getByRole("img", { name: "Chances of this position in a classical game between two 2000 players: White 3%, draw 95%, Black 2%" }));
  assert.equal(postCount, 1);

  // Depth >= 14 with active engine switches to combined model without rerunning Maia.
  act(() => {
    useStudioStore.getState().putEvalCache(DEFAULT_POSITION, { pawns: 0.3, label: "+0.30", depth: 14 });
  });
  assert.ok(view.getByRole("img", { name: "Chances of this position in a classical game between two 2000 players: White 11%, draw 82%, Black 7%" }));
  assert.equal(postCount, 1);

  // Pausing/stopping the engine falls back without rerunning Maia.
  act(() => {
    useStudioStore.getState().setEngineActive(false);
  });
  assert.ok(view.getByRole("img", { name: "Chances of this position in a classical game between two 2000 players: White 3%, draw 95%, Black 2%" }));
  assert.equal(postCount, 1);
});

test("MaiaLines keeps raw chances in online mode even with active deep Stockfish eval", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  installMockWorker(t);

  useStudioStore.setState((state) => ({
    settings: { ...state.settings, maiaChancesMode: "online" },
    engineActive: true,
  }));
  useStudioStore.getState().putEvalCache(DEFAULT_POSITION, { pawns: 2.5, label: "+2.50", depth: 20 });

  const view = render(<MaiaLines onPlay={() => undefined} />);
  act(() => t.mock.timers.tick(150));
  assert.equal(postCount, 1);

  await act(async () => reply?.({ result: rawResult }));
  assert.ok(view.getByRole("img", { name: "Chances of this position in an online game between two 2000 players: White 15%, draw 74%, Black 11%" }));
  assert.equal(sfWorkers.length, 0);
});

const fiveMovesResult = {
  moves: [
    { uci: "e2e4", prob: 0.42 },
    { uci: "d2d4", prob: 0.25 },
    { uci: "c2c4", prob: 0.15 },
    { uci: "g1f3", prob: 0.12 },
    { uci: "b1c3", prob: 0.04 },
  ],
  chances: { white: 0.15, draw: 0.74, black: 0.11 },
};

test("MaiaLines shows raw moves immediately, then swaps to re-ranked moves in classical mode", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  installMockWorker(t);

  const view = render(<MaiaLines onPlay={() => undefined} />);
  act(() => t.mock.timers.tick(150));
  assert.equal(postCount, 1);

  await act(async () => reply?.({ result: fiveMovesResult }));

  // Raw top-3: e4, d4, c4 (Nf3 is 4th so not shown yet)
  let buttons = view.getAllByRole("button");
  assert.deepEqual(buttons.map((b) => b.textContent?.replace(/^\d+%/, "")), ["e4", "d4", "c4"]);

  // Dedicated lite worker created with /engine/stockfish.js
  assert.equal(sfWorkers.length, 1);
  assert.equal(sfWorkers[0].url, "/engine/stockfish.js");
  const sf = sfWorkers[0];

  await act(async () => {
    sf.emit("uciok");
    sf.emit("readyok");
    sf.emit("readyok");
  });
  assert.ok(sf.commands.some((c) => c === "go depth 10 searchmoves e2e4 d2d4 c2c4 g1f3 b1c3"));

  await act(async () => {
    sf.emit("info depth 10 multipv 1 score cp 40 pv g1f3");
    sf.emit("info depth 10 multipv 2 score cp 20 pv d2d4");
    sf.emit("info depth 10 multipv 3 score cp 10 pv c2c4");
    sf.emit("info depth 10 multipv 4 score cp -250 pv e2e4");
    sf.emit("info depth 10 multipv 5 score cp -300 pv b1c3");
    sf.emit("bestmove g1f3");
  });

  // Re-ranked top-3: d4, Nf3, c4 (Nf3 enters top-3, blundered e4 drops out)
  buttons = view.getAllByRole("button");
  assert.deepEqual(buttons.map((b) => b.textContent?.replace(/^\d+%/, "")), ["d4", "Nf3", "c4"]);

  // Main engine state untouched
  assert.equal(useStudioStore.getState().engineActive, false);
  assert.deepEqual(useStudioStore.getState().evalByFen, {});

  view.unmount();
  assert.equal(sf.terminated, true);
});

test("MaiaLines drops stale Stockfish re-rank results on navigation", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  installMockWorker(t);

  const view = render(<MaiaLines onPlay={() => undefined} />);
  act(() => t.mock.timers.tick(150));
  await act(async () => reply?.({ result: fiveMovesResult }));

  const sf = sfWorkers[0];
  await act(async () => {
    sf.emit("uciok");
    sf.emit("readyok");
    sf.emit("readyok");
  });

  // Navigate to a new position (play e2e4) before Stockfish finishes
  act(() => {
    const state = useStudioStore.getState();
    const { title, tree, path, headers } = importPgn('[Event "MaiaLines nav"]\n\n1. e4 *');
    useStudioStore.setState({
      boards: [{ ...state.boards[0], title, tree, path, headers }],
    });
  });

  // Late bestmove from old position must be ignored
  await act(async () => {
    sf.emit("info depth 10 multipv 1 score cp 40 pv g1f3");
    sf.emit("info depth 10 multipv 2 score cp -250 pv e2e4");
    sf.emit("bestmove g1f3");
  });

  assert.equal(view.queryAllByRole("button").length, 0);
});

test("MaiaLines silently keeps raw Maia moves if Stockfish worker fails", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  installMockWorker(t);

  const view = render(<MaiaLines onPlay={() => undefined} />);
  act(() => t.mock.timers.tick(150));
  await act(async () => reply?.({ result: fiveMovesResult }));

  // First error triggers 1s retry; second consecutive error marks failed=true
  await act(async () => sfWorkers[0].fail());
  act(() => t.mock.timers.tick(1100));
  await act(async () => sfWorkers[1].fail());

  const buttons = view.getAllByRole("button");
  assert.deepEqual(buttons.map((b) => b.textContent?.replace(/^\d+%/, "")), ["e4", "d4", "c4"]);
  assert.equal(view.queryByRole("status"), null);
});
