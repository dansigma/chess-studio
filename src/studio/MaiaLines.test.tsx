import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, afterEach, before, beforeEach, test, type TestContext } from "node:test";
import { act, cleanup, render } from "@testing-library/react";
import { DEFAULT_POSITION } from "chess.js";
import type { MaiaPosition, MaiaResponse } from "@/src/engine/maia/protocol";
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
let request: MaiaPosition | undefined;
let weightsFetches = 0;
let sfWorkers: Array<{
  url: string;
  commands: string[];
  emit: (line: string) => void;
  fail: () => void;
  terminated: boolean;
}> = [];

function installMockWorker(t: TestContext) {
  postCount = 0;
  request = undefined;
  weightsFetches = 0;
  t.mock.method(globalThis, "fetch", async () => {
    weightsFetches++;
    return new Response(null, { status: 503 });
  });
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
        request = cmd as MaiaPosition;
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
  assert.equal(request?.model, "ft");
  assert.equal(request?.elo, 2000);
  // Engine inactive and no eval: uses the fine-tuned Maia-only draw calibration.
  assert.ok(view.getByRole("img", { name: "Chances of this position in a classical game between two 2000 players: White 15%, draw 73%, Black 11%" }));

  // Depth < 14 with active engine still falls back.
  act(() => {
    useStudioStore.getState().setEngineActive(true);
    useStudioStore.getState().putEvalCache(DEFAULT_POSITION, { pawns: 0.3, label: "+0.30", depth: 13 });
  });
  assert.ok(view.getByRole("img", { name: "Chances of this position in a classical game between two 2000 players: White 15%, draw 73%, Black 11%" }));
  assert.equal(postCount, 1);

  // Depth >= 14 with active engine switches to combined model without rerunning Maia.
  act(() => {
    useStudioStore.getState().putEvalCache(DEFAULT_POSITION, { pawns: 0.3, label: "+0.30", depth: 14 });
  });
  assert.ok(view.getByRole("img", { name: "Chances of this position in a classical game between two 2000 players: White 29%, draw 51%, Black 20%" }));
  assert.equal(postCount, 1);

  // Pausing/stopping the engine falls back without rerunning Maia.
  act(() => {
    useStudioStore.getState().setEngineActive(false);
  });
  assert.ok(view.getByRole("img", { name: "Chances of this position in a classical game between two 2000 players: White 15%, draw 73%, Black 11%" }));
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
  assert.equal(request?.model, "base");
  assert.equal(sfWorkers.length, 0);
  assert.equal(weightsFetches, 0);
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

test("MaiaLines uses the per-band re-rank if the v2 weights fetch fails", async (t) => {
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
  assert.ok(sf.commands.includes("go depth 10"));
  await act(async () => sf.emit("bestmove g1f3"));
  await act(async () => sf.emit("readyok"));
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

test("MaiaLines runs the per-band search when the unconstrained search has no best move", async (t) => {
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
    sf.emit("bestmove (none)");
  });
  await act(async () => sf.emit("readyok"));
  assert.ok(sf.commands.includes("ucinewgame"));
  assert.ok(sf.commands.includes("go depth 10 searchmoves e2e4 d2d4 c2c4 g1f3 b1c3"));

  await act(async () => {
    sf.emit("info depth 10 multipv 1 score cp 40 pv g1f3");
    sf.emit("info depth 10 multipv 2 score cp 20 pv d2d4");
    sf.emit("info depth 10 multipv 3 score cp 10 pv c2c4");
    sf.emit("info depth 10 multipv 4 score cp -250 pv e2e4");
    sf.emit("info depth 10 multipv 5 score cp -300 pv b1c3");
    sf.emit("bestmove g1f3");
  });

  assert.deepEqual(
    view.getAllByRole("button").map((button) => button.textContent?.replace(/^\d+%/, "")),
    ["d4", "Nf3", "c4"],
  );
});

test("MaiaLines admits a sixth candidate from the unconstrained search and keeps the hash warm", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  installMockWorker(t);
  const { weights } = JSON.parse(readFileSync(new URL("../engine/maia/fixtures/rerank-v2.json", import.meta.url), "utf8"));
  t.mock.method(globalThis, "fetch", async () => Response.json(weights));

  const view = render(<MaiaLines onPlay={() => undefined} />);
  act(() => t.mock.timers.tick(150));
  await act(async () => reply?.({
    result: { ...fiveMovesResult, moves: [...fiveMovesResult.moves, { uci: "e2e3", prob: 0.01 }] },
  }));
  const sf = sfWorkers[0];
  await act(async () => {
    sf.emit("uciok");
    sf.emit("readyok");
    sf.emit("readyok");
    sf.emit("info depth 4 score cp 15 pv d2d4");
    sf.emit("info depth 6 score cp 10 pv g1f3");
    sf.emit("bestmove e2e3");
  });
  await act(async () => sf.emit("readyok"));

  assert.deepEqual(sf.commands.filter((cmd) => cmd.startsWith("go")), [
    "go depth 10",
    "go depth 10 searchmoves e2e4 d2d4 c2c4 g1f3 b1c3 e2e3",
  ]);
  assert.ok(sf.commands.includes("setoption name MultiPV value 6"));
  assert.equal(sf.commands.filter((cmd) => cmd.startsWith("setoption name Hash")).length, 1);
  assert.ok(!sf.commands.includes("ucinewgame"));

  await act(async () => {
    const moves = ["e2e3", "d2d4", "c2c4", "g1f3", "e2e4", "b1c3"];
    for (const depth of [4, 6, 10]) {
      moves.forEach((move, index) => sf.emit(
        `info depth ${depth} multipv ${index + 1} score cp ${index === 0 ? 300 : -100 * index} pv ${move}`,
      ));
    }
    sf.emit("bestmove e2e3");
  });
  assert.equal(sf.commands.filter((cmd) => cmd.startsWith("go")).length, 2);
  assert.equal(view.getAllByRole("button").length, 3);
  assert.notEqual(view.getAllByRole("button")[0].textContent, "42%e4");
});
