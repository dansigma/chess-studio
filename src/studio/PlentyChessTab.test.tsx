import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, mock, test } from "node:test";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { createDockview, type DockviewApi } from "dockview-core";
import { setupDom, teardownDom } from "../test-utils/dom.ts";
import type { EngineInfo, StockfishEngine } from "@/src/engine/stockfish-client";

let isolated = true;
let createEngineCalls = 0;
let disposeCalls = 0;
let analyzeCalls = 0;
let stopCalls = 0;
let listener: ((info: EngineInfo) => void) | null = null;

mock.module("@/src/engine/plentychess", {
  namedExports: {
    PLENTYCHESS_INFO: { label: "PlentyChess", size: "71 MB" },
    PLENTYCHESS_MAX_THREADS: 16,
    supportsPlentyChess: () => isolated,
    plentychessThreads: (engineThreads: number, cores: number) =>
      Math.min(16, Math.max(1, Math.min(engineThreads, cores - engineThreads))),
    createPlentyChessEngine: (): StockfishEngine => {
      createEngineCalls += 1;
      return {
        analyze: (fen: string) => {
          analyzeCalls += 1;
          listener?.({
            fen,
            depth: 16,
            running: true,
            ready: true,
            failed: false,
            nps: 150000,
            nodes: 30000,
            threaded: true,
            lines: [
              {
                multipv: 1,
                depth: 16,
                scoreCp: 28,
                mate: null,
                bound: null,
                pvUci: ["e2e4", "e7e5"],
                pvSan: ["e4", "e5"],
              },
            ],
          });
        },
        stopSearch: () => {
          stopCalls += 1;
        },
        subscribe: (next: (info: EngineInfo) => void) => {
          listener = next;
          return () => {
            if (listener === next) listener = null;
          };
        },
        dispose: () => {
          disposeCalls += 1;
        },
        restart: () => {},
      } as unknown as StockfishEngine;
    },
  },
});

mock.module("@/src/engine/shared-engine", {
  namedExports: {
    acquire: () => ({
      analyze: () => {},
      stop: () => {},
      subscribe: () => () => {},
      release: () => {},
    }),
  },
});

const { EnginePanel } = await import("./EnginePanel.tsx");
const { PlentyChessPanel } = await import("./PlentyChessPanel.tsx");
const { PlentyChessRunner } = await import("./PlentyChessRunner.tsx");
const { ViewMenuItems } = await import("./MenuBarViewMenu.tsx");
const { usePlentyChessStore } = await import("./plentychess-store.ts");
const { useStudioStore } = await import("@/src/store/studio-store.ts");
const { DEFAULT_SETTINGS, SETTINGS_KEY, loadLocalSettings } = await import("@/src/store/slices/settings.ts");
const { importPgn } = await import("@/src/chess/pgn.ts");
const {
  DOCK_PRESET_SEEDS,
  isProgrammaticPlentyChessClose,
  movePlentyChessToEngineTab,
  openPlentyChessTab,
  reconcilePlentyChessPanel,
  registerStudioDock,
} = await import("./dock-api.ts");
const { DOCK_LAYOUT_VERSION, sanitizeDockLayout } = await import("./dock-layout.ts");

const dockElements: HTMLElement[] = [];

function makeApi(): DockviewApi {
  const element = document.createElement("div");
  document.body.appendChild(element);
  dockElements.push(element);
  const api = createDockview(element, {
    createComponent: () => ({
      element: document.createElement("div"),
      init: () => {},
      dispose: () => {},
    }),
  });
  api.layout(1200, 800);
  return api;
}

before(() => {
  setupDom();
  const win = document.defaultView as unknown as Record<string, unknown>;
  for (const key of ["Node", "Element", "DocumentFragment", "Event", "MouseEvent", "KeyboardEvent", "DragEvent", "getComputedStyle"]) {
    if (!(key in globalThis) && key in win) {
      (globalThis as Record<string, unknown>)[key] = win[key];
    }
  }
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

beforeEach(() => {
  isolated = true;
  createEngineCalls = 0;
  disposeCalls = 0;
  analyzeCalls = 0;
  stopCalls = 0;
  listener = null;
  usePlentyChessStore.getState().reset();
  const { title, tree, path, headers } = importPgn('[Event "SIG-1608"]\n\n*');
  useStudioStore.setState({
    boards: [{
      id: "b1",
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
    activeBoardId: "b1",
    settings: {
      ...DEFAULT_SETTINGS,
      locale: "en",
      plentychessEnabled: true,
      plentychessView: "inline",
      engineSparkline: false,
    },
    workspaceView: "studio",
    setupMode: false,
    retry: { active: false },
    engineEval: null,
  });
});

afterEach(() => {
  registerStudioDock(null);
  cleanup();
  while (dockElements.length > 0) {
    dockElements.pop()?.remove();
  }
});

after(() => {
  delete (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
  teardownDom();
});

test("dock layout accepts plentychess and restore drops it when PlentyChess is off or inline", () => {
  const api = makeApi();
  registerStudioDock(api);
  DOCK_PRESET_SEEDS.essential(api, "Board", "b1");

  openPlentyChessTab(api);
  assert.ok(api.getPanel("plentychess"));
  assert.equal(useStudioStore.getState().settings.plentychessView, "tab");

  const snapshot = sanitizeDockLayout({ version: DOCK_LAYOUT_VERSION, dock: api.toJSON() });
  assert.ok(snapshot);
  assert.ok("plentychess" in snapshot.dock.panels);

  // Restore into a fresh dock with PlentyChess disabled: reconcile drops it.
  useStudioStore.setState((state) => ({
    settings: { ...state.settings, plentychessEnabled: false },
  }));
  const apiOff = makeApi();
  apiOff.fromJSON(snapshot.dock as never);
  assert.ok(apiOff.getPanel("plentychess"));
  reconcilePlentyChessPanel(apiOff);
  assert.equal(apiOff.getPanel("plentychess"), undefined);
  // Programmatic close on disable preserves plentychessView === "tab".
  assert.equal(useStudioStore.getState().settings.plentychessView, "tab");

  // Restore with PlentyChess enabled and view === "inline": reconcile drops it.
  useStudioStore.setState((state) => ({
    settings: { ...state.settings, plentychessEnabled: true, plentychessView: "inline" },
  }));
  const apiInline = makeApi();
  apiInline.fromJSON(snapshot.dock as never);
  reconcilePlentyChessPanel(apiInline);
  assert.equal(apiInline.getPanel("plentychess"), undefined);

  // Restore without the panel when view === "tab": reconcile adds it next to engine.
  useStudioStore.setState((state) => ({
    settings: { ...state.settings, plentychessEnabled: true, plentychessView: "tab" },
  }));
  const apiTab = makeApi();
  DOCK_PRESET_SEEDS.essential(apiTab, "Board", "b1");
  reconcilePlentyChessPanel(apiTab);
  const pcPanel = apiTab.getPanel("plentychess");
  const enginePanel = apiTab.getPanel("engine");
  assert.ok(pcPanel);
  assert.ok(enginePanel);
  assert.equal(pcPanel.group.id, enginePanel.group.id);
});

test("open and move-back actions toggle plentychessView and add/remove the panel", () => {
  const api = makeApi();
  registerStudioDock(api);
  DOCK_PRESET_SEEDS.essential(api, "Board", "b1");
  api.onDidRemovePanel((panel) => {
    if (panel.id === "plentychess" && !isProgrammaticPlentyChessClose()) {
      useStudioStore.getState().setPlentychessView("inline");
    }
  });

  openPlentyChessTab(api);
  assert.equal(useStudioStore.getState().settings.plentychessView, "tab");
  assert.ok(api.getPanel("plentychess"));

  movePlentyChessToEngineTab(api);
  assert.equal(useStudioStore.getState().settings.plentychessView, "inline");
  assert.equal(api.getPanel("plentychess"), undefined);

  // Closing the tab directly (simulating user X click) also switches back to inline.
  openPlentyChessTab(api);
  assert.equal(useStudioStore.getState().settings.plentychessView, "tab");
  api.getPanel("plentychess")?.api.close();
  assert.equal(useStudioStore.getState().settings.plentychessView, "inline");
  assert.equal(api.getPanel("plentychess"), undefined);
});

test("switching between inline and tab views keeps the same engine instance and running search", () => {
  const api = makeApi();
  registerStudioDock(api);
  DOCK_PRESET_SEEDS.essential(api, "Board", "b1");

  const view = render(
    <>
      <PlentyChessRunner />
      <EnginePanel />
      <PlentyChessPanel />
    </>,
  );

  // Inline view shows PlentyChess inside EnginePanel.
  assert.equal(view.container.querySelectorAll("[data-plentychess-lines]").length, 1);
  assert.equal(createEngineCalls, 0);

  // Start PlentyChess search.
  fireEvent.click(view.getByRole("button", { name: "Start PlentyChess" }));
  assert.equal(createEngineCalls, 1);
  assert.equal(analyzeCalls, 1);
  assert.equal(disposeCalls, 0);
  assert.match(view.container.textContent ?? "", /\+0\.28/);

  // Click "Open in its own tab" from the PlentyChess header.
  fireEvent.click(view.getByRole("button", { name: "Open in its own tab" }));
  assert.equal(useStudioStore.getState().settings.plentychessView, "tab");
  assert.ok(api.getPanel("plentychess"));

  // Engine was NOT recreated or disposed; search & lines stay visible in the tab.
  assert.equal(createEngineCalls, 1);
  assert.equal(disposeCalls, 0);
  assert.equal(stopCalls, 0);
  assert.equal(view.container.querySelectorAll("[data-plentychess-lines]").length, 1);
  assert.match(view.container.textContent ?? "", /\+0\.28/);

  // Click "Move back to the Engine tab" in the tab header.
  fireEvent.click(view.getByRole("button", { name: "Move back to the Engine tab" }));
  assert.equal(useStudioStore.getState().settings.plentychessView, "inline");
  assert.equal(api.getPanel("plentychess"), undefined);
  assert.equal(createEngineCalls, 1);
  assert.equal(disposeCalls, 0);
  assert.equal(stopCalls, 0);
});

test("View > Open panel hides PlentyChess when off and shows it when on", () => {
  useStudioStore.setState((state) => ({
    settings: { ...state.settings, plentychessEnabled: false },
  }));
  const view = render(
    <ViewMenuItems
      viewSub="panel"
      setViewSub={() => {}}
      leaveSubmenu={() => {}}
      onOpenSettings={() => {}}
      run={(fn) => fn}
    />,
  );
  assert.equal(view.queryByRole("menuitem", { name: "PlentyChess" }), null);

  act(() => {
    useStudioStore.setState((state) => ({
      settings: { ...state.settings, plentychessEnabled: true },
    }));
  });
  assert.ok(view.getByRole("menuitem", { name: "PlentyChess" }));
});

test("plentychessView setting defaults to inline, parses tab, and rejects unknown values", () => {
  window.localStorage.setItem(SETTINGS_KEY, JSON.stringify({ plentychessView: "tab" }));
  assert.equal(loadLocalSettings().plentychessView, "tab");

  window.localStorage.setItem(SETTINGS_KEY, JSON.stringify({ plentychessView: "bogus" }));
  assert.equal(loadLocalSettings().plentychessView, "inline");

  window.localStorage.removeItem(SETTINGS_KEY);
  assert.equal(loadLocalSettings().plentychessView, "inline");
});

