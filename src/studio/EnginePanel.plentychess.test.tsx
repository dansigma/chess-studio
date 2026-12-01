import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, mock, test } from "node:test";
import { cleanup, fireEvent, render } from "@testing-library/react";
import type { EngineInfo } from "@/src/engine/stockfish-client";
import type { UsePlentyChessLinesOptions } from "./use-plentychess-lines";
import { setupDom, teardownDom } from "../test-utils/dom.ts";

let plentychessResult: EngineInfo | null = null;
let lastPlentyChessOptions: UsePlentyChessLinesOptions | null = null;
let isolated = true;

mock.module("@/src/engine/shared-engine", {
  namedExports: {
    acquire: () => ({
      analyze: () => undefined,
      stop: () => undefined,
      subscribe: () => () => undefined,
      release: () => undefined,
    }),
  },
});

mock.module("@/src/engine/plentychess", {
  namedExports: {
    PLENTYCHESS_INFO: { label: "PlentyChess", size: "71 MB" },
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
const { useStudioStore } = await import("@/src/store/studio-store.ts");
const { DEFAULT_SETTINGS } = await import("@/src/store/slices/settings.ts");
const { importPgn } = await import("@/src/chess/pgn.ts");

before(() => setupDom());
beforeEach(() => {
  isolated = true;
  plentychessResult = null;
  lastPlentyChessOptions = null;
  const { title, tree, path, headers } = importPgn('[Event "PlentyChess test"]\n\n*');
  useStudioStore.setState({
    boards: [{
      id: "plentychess-test", remoteId: null, title, tree, path, headers,
      orientation: "white", repertoireColor: null, dirty: false, preview: false,
    }],
    activeBoardId: "plentychess-test",
    settings: { ...DEFAULT_SETTINGS, locale: "en", multiPv: 2, engineDepth: 24, engineSparkline: false },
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
  const view = render(<EnginePanel />);
  fireEvent.click(view.getByRole("button", { name: "Engine settings" }));
  assert.equal(view.queryByRole("switch", { name: "PlentyChess" }), null);
  assert.equal(lastPlentyChessOptions?.enabled, false);
});

test("hides PlentyChess switch on mobile Studio", () => {
  isolated = true;
  const view = render(<EnginePanel mobile />);
  fireEvent.click(view.getByRole("button", { name: "Engine settings" }));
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

  const view = render(<EnginePanel />);
  fireEvent.click(view.getByRole("button", { name: "Engine settings" }));
  const toggle = view.getByRole("switch", { name: "PlentyChess" });
  assert.ok(toggle instanceof window.HTMLInputElement);
  assert.equal(toggle.checked, false);
  assert.ok(view.getByText("Downloads 71 MB on first use."));
  assert.equal(view.container.querySelector("[data-plentychess-lines]"), null);

  fireEvent.click(toggle);
  assert.equal(useStudioStore.getState().settings.plentychessEnabled, true);
  // The block shows right away, but PlentyChess only searches while the panel plays.
  assert.ok(view.container.querySelector("[data-plentychess-lines]"));
  assert.equal(lastPlentyChessOptions?.enabled, false);
  fireEvent.click(view.getByRole("button", { name: "Start engine" }));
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
