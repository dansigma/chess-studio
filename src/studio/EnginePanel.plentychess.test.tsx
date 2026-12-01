import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, mock, test } from "node:test";
import { setupDom, teardownDom } from "../test-utils/dom.ts";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import type { EngineInfo } from "@/src/engine/stockfish-client";
import type { UsePlentyChessLinesOptions } from "./use-plentychess-lines";

let plentychessResult: EngineInfo | null = null;
let lastPlentyChessOptions: UsePlentyChessLinesOptions | null = null;
let isolated = true;
let stockfishListener: ((info: EngineInfo) => void) | undefined;
const stockfishCalls: string[] = [];

mock.module("@/src/engine/shared-engine", {
  namedExports: {
    acquire: () => ({
      analyze: () => { stockfishCalls.push("analyze"); },
      stop: () => { stockfishCalls.push("stop"); },
      subscribe: (next: typeof stockfishListener) => {
        stockfishListener = next;
        return () => { stockfishListener = undefined; };
      },
      release: () => undefined,
    }),
  },
});

mock.module("@/src/engine/plentychess", {
  namedExports: {
    PLENTYCHESS_INFO: { label: "PlentyChess", size: "71 MB" },
    PLENTYCHESS_MAX_THREADS: 16,
    supportsPlentyChess: () => isolated,
    plentychessThreads: (engineThreads: number, cores: number) =>
      Math.min(16, Math.max(1, Math.min(engineThreads, cores - engineThreads))),
  },
});

mock.module("./use-plentychess-lines", {
  namedExports: {
    usePlentyChessLines: (options: UsePlentyChessLinesOptions) => {
      lastPlentyChessOptions = options;
      return options.enabled ? plentychessResult : null;
    },
  },
});

const { EnginePanel } = await import("./EnginePanel.tsx");
const { PlentyChessRunner } = await import("./PlentyChessRunner.tsx");
const { usePlentyChessStore } = await import("./plentychess-store.ts");
const { useStudioStore } = await import("@/src/store/studio-store.ts");
const { DEFAULT_SETTINGS } = await import("@/src/store/slices/settings.ts");
const { importPgn } = await import("@/src/chess/pgn.ts");

before(() => setupDom());
beforeEach(() => {
  isolated = true;
  plentychessResult = null;
  lastPlentyChessOptions = null;
  stockfishListener = undefined;
  stockfishCalls.length = 0;
  usePlentyChessStore.getState().reset();
  const { title, tree, path, headers } = importPgn('[Event "PlentyChess test"]\n\n*');
  useStudioStore.setState({
    boards: [{
      id: "plentychess-test", remoteId: null, title, tree, path, headers,
      orientation: "white", repertoireColor: null, dirty: false, preview: false,
    }],
    activeBoardId: "plentychess-test",
    settings: {
      ...DEFAULT_SETTINGS,
      locale: "en",
      multiPv: 2,
      engineDepth: 24,
      plentychessDepth: 24,
      plentychessLines: 2,
      plentychessThreads: 1,
      engineSparkline: false,
    },
    workspaceView: "studio",
    setupMode: false,
    retry: { active: false },
    engineEval: null,
  });
});
afterEach(() => cleanup());
after(() => teardownDom());

test("hides PlentyChess switch when not cross-origin isolated", () => {
  isolated = false;
  const view = render(<><PlentyChessRunner /><EnginePanel /></>);
  fireEvent.click(view.getByRole("button", { name: "Stockfish settings" }));
  assert.equal(view.queryByRole("switch", { name: "PlentyChess" }), null);
  assert.equal(lastPlentyChessOptions?.enabled, false);
});

test("hides PlentyChess switch on mobile Studio", () => {
  isolated = true;
  const view = render(<><PlentyChessRunner mobile /><EnginePanel mobile /></>);
  fireEvent.click(view.getByRole("button", { name: "Stockfish settings" }));
  assert.equal(view.queryByRole("switch", { name: "PlentyChess" }), null);
  assert.equal(lastPlentyChessOptions?.enabled, false);
});

test("renders PlentyChess switch with 71 MB hint, displays mocked lines, and plays clicked moves", () => {
  const fen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
  plentychessResult = {
    fen,
    depth: 18,
    running: true,
    ready: true,
    failed: false,
    nps: 250000,
    nodes: 50000,
    threaded: true,
    lines: [
      {
        multipv: 1,
        depth: 18,
        scoreCp: 34,
        mate: null,
        bound: null,
        pvUci: ["e2e4", "c7c5"],
        pvSan: ["e4", "c5"],
      },
      {
        multipv: 2,
        depth: 18,
        scoreCp: 22,
        mate: null,
        bound: null,
        pvUci: ["d2d4", "d7d5"],
        pvSan: ["d4", "d5"],
      },
    ],
  };

  const view = render(<><PlentyChessRunner /><EnginePanel /></>);
  fireEvent.click(view.getByRole("button", { name: "Stockfish settings" }));
  const toggle = view.getByRole("switch", { name: "PlentyChess" });
  assert.ok(toggle instanceof window.HTMLInputElement);
  assert.equal(toggle.checked, false);
  assert.ok(view.getByText("Downloads 71 MB on first use."));
  assert.equal(view.container.querySelector("[data-plentychess-lines]"), null);

  fireEvent.click(toggle);
  assert.equal(useStudioStore.getState().settings.plentychessEnabled, true);
  // The block shows right away, but PlentyChess only searches when its own play button is pressed.
  assert.ok(view.container.querySelector("[data-plentychess-lines]"));
  assert.equal(lastPlentyChessOptions?.enabled, false);
  fireEvent.click(view.getByRole("button", { name: "Start PlentyChess" }));
  assert.equal(lastPlentyChessOptions?.enabled, true);
  assert.equal(lastPlentyChessOptions?.depth, 24);
  assert.equal(lastPlentyChessOptions?.multiPv, 2);

  const block = view.container.querySelector("[data-plentychess-lines]");
  assert.ok(block);
  assert.match(block.textContent ?? "", /PlentyChess/);
  assert.match(block.textContent ?? "", /depth 18\/24/);
  assert.match(block.textContent ?? "", /\+0\.34/);
  assert.match(block.textContent ?? "", /\+0\.22/);

  // Eval bar state remains untouched by PlentyChess.
  assert.equal(useStudioStore.getState().engineEval, null);

  // Clicking a move plays it on the active board.
  const moveButton = Array.from(block.querySelectorAll("button")).find((btn) =>
    btn.textContent?.includes("e4"),
  );
  assert.ok(moveButton);
  fireEvent.click(moveButton);
  const board = useStudioStore.getState().boards[0];
  assert.ok(board);
  assert.equal(board.path.length, 1);
});

test("separate play/pause, separate settings, PlentyChess header eval, and cores bar warning (SIG-1607)", async () => {
  const prevHardware = Object.getOwnPropertyDescriptor(navigator, "hardwareConcurrency");
  Object.defineProperty(navigator, "hardwareConcurrency", { configurable: true, value: 8 });
  const prevSab = Object.getOwnPropertyDescriptor(globalThis, "SharedArrayBuffer");
  Object.defineProperty(globalThis, "SharedArrayBuffer", { configurable: true, value: function SharedArrayBuffer() {} });
  const prevIsolated = Object.getOwnPropertyDescriptor(globalThis, "crossOriginIsolated");
  Object.defineProperty(globalThis, "crossOriginIsolated", { configurable: true, value: true });

  try {
    const fen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
    plentychessResult = {
      fen,
      depth: 18,
      running: true,
      ready: true,
      failed: false,
      nps: 250000,
      nodes: 50000,
      threaded: true,
      lines: [
        {
          multipv: 1,
          depth: 18,
          scoreCp: 19,
          mate: null,
          bound: null,
          pvUci: ["e2e4"],
          pvSan: ["e4"],
        },
      ],
    };

    useStudioStore.setState((state) => ({
      settings: {
        ...state.settings,
        plentychessEnabled: true,
        engineDepth: 24,
        multiPv: 3,
        engineThreads: 4,
        plentychessDepth: 20,
        plentychessLines: 1,
        plentychessThreads: 2,
      },
    }));

    const view = render(<><PlentyChessRunner /><EnginePanel /></>);
    const block = view.container.querySelector("[data-plentychess-lines]");
    assert.ok(block);

    // Initially both engines are paused.
    assert.equal(lastPlentyChessOptions?.enabled, false);

    // Starting Stockfish does not start PlentyChess.
    fireEvent.click(view.getByRole("button", { name: "Start engine" }));
    assert.equal(stockfishCalls.at(-1), "analyze");
    assert.equal(lastPlentyChessOptions?.enabled, false);

    // Starting PlentyChess runs it with its own depth/lines/threads.
    fireEvent.click(view.getByRole("button", { name: "Start PlentyChess" }));
    assert.equal(lastPlentyChessOptions?.enabled, true);
    assert.equal(lastPlentyChessOptions?.depth, 20);
    assert.equal(lastPlentyChessOptions?.multiPv, 1);
    assert.equal(lastPlentyChessOptions?.threads, 2);

    // PlentyChess header shows bold name, eval (+0.19), status, and core count.
    const pcName = Array.from(block.querySelectorAll("span")).find((el) => el.textContent === "PlentyChess");
    assert.ok(pcName);
    assert.match(pcName.className, /font-semibold/);
    assert.match(block.textContent ?? "", /\+0\.19/);
    assert.match(block.textContent ?? "", /· 2 cores/);

    // Pausing Stockfish does not pause PlentyChess.
    await act(async () => {
      stockfishListener?.({
        fen, depth: 10, running: true, ready: true, failed: false,
        nps: 1000, nodes: 1000, threaded: true, lines: [],
      });
      await new Promise((resolve) => setTimeout(resolve, 200));
    });
    fireEvent.click(view.getByRole("button", { name: "Pause engine" }));
    assert.equal(stockfishCalls.at(-1), "stop");
    assert.equal(lastPlentyChessOptions?.enabled, true);

    // Pausing PlentyChess stops only PlentyChess.
    fireEvent.click(view.getByRole("button", { name: "Pause PlentyChess" }));
    assert.equal(lastPlentyChessOptions?.enabled, false);

    // PlentyChess settings gear opens its own dialog and updates only PlentyChess settings.
    fireEvent.click(view.getByRole("button", { name: "PlentyChess settings" }));
    const pcDialog = view.getByRole("dialog", { name: "PlentyChess settings" });
    assert.ok(pcDialog.textContent?.includes("Stockfish 4 · PlentyChess 2 · 2 of 8 free"));
    assert.equal(pcDialog.querySelector("[data-cores-warning]"), null);

    fireEvent.click(view.getByRole("button", { name: "Increase depth" }));
    fireEvent.click(view.getByRole("button", { name: "Show more lines" }));
    assert.equal(useStudioStore.getState().settings.plentychessDepth, 21);
    assert.equal(useStudioStore.getState().settings.plentychessLines, 2);
    assert.equal(useStudioStore.getState().settings.engineDepth, 24);
    assert.equal(useStudioStore.getState().settings.multiPv, 3);

    // Exceeding total hardware cores shows a warning instead of blocking.
    const slider = pcDialog.querySelector('input[type="range"]');
    assert.ok(slider);
    assert.equal(slider.getAttribute("max"), "8");
    fireEvent.change(slider, { target: { value: "6" } });
    assert.equal(useStudioStore.getState().settings.plentychessThreads, 6);
    assert.ok(pcDialog.querySelector("[data-cores-warning]"));
    assert.ok(pcDialog.textContent?.includes("Stockfish 4 · PlentyChess 6 · 10 of 8 cores (over limit)"));
  } finally {
    if (prevHardware) Object.defineProperty(navigator, "hardwareConcurrency", prevHardware);
    else Reflect.deleteProperty(navigator, "hardwareConcurrency");
    if (prevSab) Object.defineProperty(globalThis, "SharedArrayBuffer", prevSab);
    else Reflect.deleteProperty(globalThis, "SharedArrayBuffer");
    if (prevIsolated) Object.defineProperty(globalThis, "crossOriginIsolated", prevIsolated);
    else Reflect.deleteProperty(globalThis, "crossOriginIsolated");
  }
});
