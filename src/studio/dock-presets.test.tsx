import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { setupDom, teardownDom } from "../test-utils/dom.ts";
import { createDockview, type DockviewApi } from "dockview-core";
import { DOCK_PRESET_SEEDS, ensureExplorerTab, ensureMigratedExplorerTab, ensurePlayerPanels, openExplorerPanel, openExplorerTab, openPlayerPanel, openStudioPanel, updatePlayerPanel, reconcileBoardPanels, registerStudioDock, seedEssentialLayout } from "./dock-api.ts";
import { applyGroupMinimums } from "./dock-constraints.ts";
import { getNodeAt } from "@/src/chess/tree";
import { openPreparationLayout } from "./open-preparation-layout";
import { emptyBoard, selectActiveBoard, useStudioStore } from "../store/studio-store.ts";
import {
  DOCK_LAYOUT_VERSION,
  DOCK_PRESET_IDS,
  remapBoardPanels,
  sanitizeDockLayout,
  type DockLayoutSnapshot,
} from "./dock-layout.ts";

before(() => {
  setupDom();
  // dockview-core reads these DOM globals directly.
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
after(() => {
  delete (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
  teardownDom();
});

function makeApi(): DockviewApi {
  const element = document.createElement("div");
  document.body.appendChild(element);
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

// Reads the grid back as nested arrays: branches become arrays, leaves become
// "tab,tab" strings with the active tab first marked by "*".
function shape(node: unknown): unknown {
  const n = node as { type: string; data: unknown };
  if (n.type === "leaf") {
    const leaf = n.data as { views: string[]; activeView: string };
    return leaf.views.map((v) => (v === leaf.activeView ? `${v}*` : v)).join(",");
  }
  return (n.data as unknown[]).map(shape);
}

function seeded(preset: (typeof DOCK_PRESET_IDS)[number]): { api: DockviewApi; snapshot: DockLayoutSnapshot } {
  const api = makeApi();
  DOCK_PRESET_SEEDS[preset](api, "Board", "b1");
  const snapshot = sanitizeDockLayout({ version: DOCK_LAYOUT_VERSION, dock: api.toJSON() });
  assert.ok(snapshot, `${preset} survives sanitizeDockLayout`);
  return { api, snapshot };
}

test("essential seed: board over engine, notation right with the explorer as an inactive tab (SIG-1746)", () => {
  const { snapshot } = seeded("essential");
  assert.deepEqual(Object.keys(snapshot.dock.panels).sort(), ["board:b1", "engine", "explorer", "notation"]);
  assert.deepEqual(shape((snapshot.dock.grid as { root: unknown }).root), [
    ["board:b1*", "engine*"],
    "notation*,explorer",
  ] as unknown);
});

test("default seed: board over analysis tabs, reading tabs over explorer + games", () => {
  const { snapshot } = seeded("full");
  const root = (snapshot.dock.grid as { root: unknown }).root;
  assert.deepEqual(shape(root), [
    ["board:b1*", "engine*,evalGraph,insights"],
    ["notation*,repertoire,review,myStats", ["explorer*", "games*"]],
  ] as unknown);
});

test("every preset seeds a layout that survives sanitize and keeps the board", () => {
  for (const id of DOCK_PRESET_IDS) {
    const { snapshot } = seeded(id);
    assert.ok("board:b1" in snapshot.dock.panels, id);
    assert.ok("engine" in snapshot.dock.panels, id);
  }
  const minimal = seeded("minimal").snapshot;
  assert.deepEqual(Object.keys(minimal.dock.panels).sort(), ["board:b1", "engine", "evalGraph"]);
  const study = seeded("study").snapshot;
  assert.deepEqual(shape((study.dock.grid as { root: unknown }).root), [
    ["board:b1*", "explorer*,games"],
    ["repertoire*,notation,review,myStats", "engine*,evalGraph,insights"],
  ] as unknown);
});

test("remapBoardPanels maps saved board ids onto the open boards, never inventing one", () => {
  const { snapshot } = seeded("full");
  const remapped = remapBoardPanels(snapshot, ["x9"]);
  assert.ok(remapped);
  assert.ok("board:x9" in remapped.dock.panels);
  assert.ok(!("board:b1" in remapped.dock.panels));
  const text = JSON.stringify(remapped);
  assert.ok(!text.includes("b1\""), "no stale board id left behind");
  assert.ok(text.includes('"boardId":"x9"'));
  // More saved boards than open ones: the surplus panel is dropped.
  const api = makeApi();
  DOCK_PRESET_SEEDS.full(api, "A", "b1");
  api.addPanel({ id: "board:b2", component: "board", title: "B", params: { boardId: "b2" }, position: { referencePanel: "board:b1" } });
  const two = sanitizeDockLayout({ version: DOCK_LAYOUT_VERSION, dock: api.toJSON() });
  assert.ok(two);
  const one = remapBoardPanels(two, ["z1"]);
  assert.ok(one);
  assert.deepEqual(
    Object.keys(one.dock.panels).filter((id) => id.startsWith("board:")),
    ["board:z1"],
  );
});

test("SIG-1444: a restored dock reconciles its board tabs with hydrated sessions", () => {
  const { api: saved } = seeded("essential");
  saved.addPanel({
    id: "board:second",
    component: "board",
    title: "Old title",
    position: { referencePanel: "board:b1" },
  });
  const boardGroup = saved.getPanel("board:second")?.group.id;
  assert.ok(boardGroup);
  const api = makeApi();
  api.fromJSON(saved.toJSON());
  const previous = useStudioStore.getState();
  registerStudioDock(api);

  try {
    useStudioStore.setState({
      boards: [emptyBoard("Game", "first"), emptyBoard("Game", "second")],
      activeBoardId: "first",
      boardsHydrated: false,
    });
    reconcileBoardPanels();
    assert.ok(api.getPanel("board:b1"), "keep the restored tab while boards are loading");

    // A later remote restore can reintroduce stale tabs after hydration.
    useStudioStore.setState({ boardsHydrated: true });
    api.fromJSON(saved.toJSON());
    reconcileBoardPanels();

    assert.equal(api.getPanel("board:b1"), undefined);
    assert.equal(api.getPanel("board:first")?.title, "Game");
    assert.equal(api.getPanel("board:second")?.title, "Game · 2");
    assert.equal(api.getPanel("board:first")?.group.id, boardGroup);
    assert.equal(api.getPanel("board:second")?.group.id, boardGroup);
    assert.equal(api.activePanel?.id, "board:first");
  } finally {
    registerStudioDock(null);
    useStudioStore.setState(previous);
    api.dispose();
    saved.dispose();
  }
});

test("preparation opens a fresh oriented board and reuses the four tool panels", (t) => {
  const api = makeApi();
  t.after(() => {
    registerStudioDock(null);
    api.dispose();
  });
  registerStudioDock(api);
  const initial = selectActiveBoard(useStudioStore.getState());
  seedEssentialLayout(api, initial.title, initial.id);
  const params = {
    accounts: [{ id: "lichess:ana", source: "lichess", username: "ana", displayName: "Ana", subtitle: "Lichess" }],
    displayName: "Ana",
    opponentColor: "white",
    filters: { color: "white", preset: "m6", timeClass: "rapid" },
    gameLimit: 500,
  } as const;

  useStudioStore.getState().openPlayerView(params.accounts[0]);
  ensurePlayerPanels(api, params.displayName);
  openExplorerPanel("masters", "existing");
  const existing = ["player-explorer", "player-games", "explorer:existing"].map(id => api.getPanel(id));

  openPreparationLayout({ ...params, path: ["e4"] });
  const first = selectActiveBoard(useStudioStore.getState());
  assert.notEqual(first.id, initial.id);
  assert.equal(first.orientation, "black");
  assert.equal(getNodeAt(first.tree, first.path)?.san, "e4");
  assert.equal(useStudioStore.getState().workspaceView, "studio");

  const ids = ["player-explorer", "player-games", "prepWeapons"];
  const panels = ids.map(id => api.getPanel(id));
  assert.ok(panels.every(Boolean));
  const explorer = api.getPanel("explorer:existing");
  assert.deepEqual([panels[0], panels[1], explorer], existing);
  assert.notEqual(panels[0]?.group.id, panels[1]?.group.id);
  // The user's Masters Explorer is left alone; Base XD opens beside it, once.
  assert.equal(api.panels.filter(panel => panel.id.startsWith("explorer:")).length, 2);
  assert.equal(api.getPanel("player-explorer")?.api.getParameters().colorLocked, true);

  const previousCount = api.panels.length;
  openPreparationLayout({
    ...params, opponentColor: "black", filters: { ...params.filters, color: "black" }, path: [],
  });
  const second = selectActiveBoard(useStudioStore.getState());
  assert.notEqual(second.id, first.id);
  assert.equal(second.orientation, "white");
  assert.deepEqual(second.path, []);
  assert.equal(api.panels.length, previousCount + 1);
  ids.forEach((id, index) => assert.equal(api.getPanel(id), panels[index]));
  assert.equal(api.getPanel(explorer!.id), explorer);
  assert.equal(api.getPanel("player-explorer")?.api.getParameters().color, "black");
  assert.equal(api.getPanel("player-games")?.api.getParameters().color, "black");
  assert.equal(api.getPanel("prepWeapons")?.api.getParameters().opponentColor, "black");
  const snapshot = sanitizeDockLayout({ version: DOCK_LAYOUT_VERSION, dock: api.toJSON() });
  assert.ok(snapshot);
  ids.forEach(id => assert.ok(Object.hasOwn(snapshot.dock.panels as object, id)));
});

test("player pairs use distinct groups and reuse panels, including a comparison with an orphaned games tab", () => {
  const { api } = seeded("essential");
  const initial = useStudioStore.getState();
  const player = { id: "lichess:one", source: "lichess", username: "one", displayName: "One", subtitle: "Lichess" } as const;
  const other = { ...player, id: "lichess:two", username: "two", displayName: "Two" };
  registerStudioDock(api);
  try {
    initial.openPlayerView(player);
    ensurePlayerPanels(api, player.displayName);
    const tree = api.getPanel("player-explorer");
    const games = api.getPanel("player-games");
    assert.ok(tree && games);
    assert.notEqual(tree.group.id, games.group.id);
    const count = api.panels.length;
    ensurePlayerPanels(api, player.displayName);
    assert.equal(api.panels.length, count);
    assert.equal(api.getPanel(tree.id), tree);
    assert.equal(api.getPanel(games.id), games);

    openPlayerPanel(tree.id);
    const comparison = api.panels.find((panel) => panel.id.startsWith("player:"));
    assert.ok(comparison);
    const params = { player: other, color: "black", result: "draw" } as const;
    updatePlayerPanel(comparison.id, params);
    const companionId = comparison.id.replace("player:", "player-games:");
    const companion = api.getPanel(companionId);
    assert.ok(companion);
    assert.notEqual(comparison.group.id, companion.group.id);
    assert.equal(companion.api.getParameters().color, "black");
    assert.equal(companion.api.getParameters().result, "draw");

    const snapshot = sanitizeDockLayout({ version: DOCK_LAYOUT_VERSION, dock: api.toJSON() });
    assert.ok(snapshot);
    assert.deepEqual((snapshot.dock.panels[companionId] as { params: unknown }).params, params);

    comparison.api.close();
    openPlayerPanel(tree.id);
    const search = api.panels.find((panel) => panel.id.startsWith("player:"));
    assert.ok(search);
    updatePlayerPanel(search.id, { ...params, color: "all" });
    assert.equal(api.getPanel(companionId), companion);
    assert.ok(api.getPanel(comparison.id));
    assert.equal(api.panels.length, count + 2);
    assert.equal(companion.api.getParameters().color, "black");
  } finally {
    registerStudioDock(null);
    useStudioStore.setState(initial);
    api.dispose();
  }
});

test("SIG-1746: opening a panel from View adds it as a tab in an existing group, keeping the board group", () => {
  const { api } = seeded("essential");
  const initial = useStudioStore.getState();
  registerStudioDock(api);
  try {
    const boardGroup = api.getPanel("board:b1")?.group.id;
    const notationGroup = api.getPanel("notation")?.group.id;
    assert.ok(boardGroup && notationGroup);
    assert.equal(api.groups.length, 3);

    // Explorer closed, then reopened: a tab in Notation's group, no new column.
    api.getPanel("explorer")?.api.close();
    assert.equal(api.getPanel("explorer"), undefined);
    openStudioPanel("explorer");
    const explorer = api.getPanel("explorer");
    assert.ok(explorer);
    assert.equal(explorer.group.id, notationGroup);
    assert.equal(api.getPanel("board:b1")?.group.id, boardGroup);
    assert.equal(api.groups.length, 3);

    // A database panel reopened tabs into the same group too.
    openStudioPanel("games");
    assert.equal(api.getPanel("games")?.group.id, notationGroup);
    assert.equal(api.groups.length, 3);

    // Engine closed (its group goes away), reopened: tabs with Notation
    // instead of splitting below the board and shrinking it.
    api.getPanel("engine")?.api.close();
    assert.equal(api.groups.length, 2);
    openStudioPanel("engine");
    assert.equal(api.getPanel("engine")?.group.id, notationGroup);
    assert.equal(api.getPanel("board:b1")?.group.id, boardGroup);
    assert.equal(api.groups.length, 2);
  } finally {
    registerStudioDock(null);
    useStudioStore.setState(initial);
    api.dispose();
  }
});

test("SIG-1746: the View-menu Explorer reveals a tab instead of splitting a column", () => {
  const { api } = seeded("minimal");
  const initial = useStudioStore.getState();
  registerStudioDock(api);
  try {
    assert.equal(api.getPanel("explorer"), undefined);
    assert.equal(api.groups.length, 2);
    openExplorerTab();
    const explorer = api.getPanel("explorer");
    assert.ok(explorer);
    assert.equal(explorer.group.id, api.getPanel("engine")?.group.id);
    assert.equal(api.groups.length, 2);

    // Revealing again activates the same panel; no duplicate tabs pile up.
    openExplorerTab();
    assert.equal(api.panels.filter((panel) => panel.id === "explorer").length, 1);
    assert.equal(api.panels.filter((panel) => panel.id.startsWith("explorer:")).length, 0);
    assert.equal(api.groups.length, 2);
  } finally {
    registerStudioDock(null);
    useStudioStore.setState(initial);
    api.dispose();
  }
});

test("SIG-1746: ensureExplorerTab upgrades an old layout once, as an inactive tab", () => {
  const { api } = seeded("minimal");
  try {
    ensureExplorerTab(api);
    const explorer = api.getPanel("explorer");
    assert.ok(explorer);
    assert.equal(explorer.group.id, api.getPanel("engine")?.group.id);
    // Inactive: the group's active panel is unchanged and no view is stolen.
    assert.equal(api.activePanel?.id, "engine");
    ensureExplorerTab(api);
    assert.equal(api.panels.filter((panel) => panel.id === "explorer").length, 1);
    assert.equal(api.groups.length, 2);
  } finally {
    api.dispose();
  }
});

test("SIG-1746 (OCR): restoring a migrated legacy snapshot adds the Explorer tab; a native one does not", () => {
  const { api: minimalApi, snapshot: native } = seeded("minimal");
  const migrated = sanitizeDockLayout({ version: "board-tabs-1", dock: minimalApi.toJSON() });
  assert.ok(migrated);
  assert.equal(migrated.migratedFrom, "board-tabs-1");
  assert.equal(native.migratedFrom, undefined);
  minimalApi.dispose();

  // The upgrade is tied to the snapshot marker, so it runs even when the
  // global ensured flag was already set by an unrelated preset apply.
  const upgraded = makeApi();
  DOCK_PRESET_SEEDS.minimal(upgraded, "Board", "b1");
  try {
    assert.equal(upgraded.getPanel("explorer"), undefined);
    ensureMigratedExplorerTab(upgraded, migrated);
    const explorer = upgraded.getPanel("explorer");
    assert.ok(explorer);
    assert.equal(explorer.group.id, upgraded.getPanel("engine")?.group.id);
    assert.equal(upgraded.activePanel?.id, "engine");
  } finally {
    upgraded.dispose();
  }

  const plain = makeApi();
  DOCK_PRESET_SEEDS.minimal(plain, "Board", "b1");
  try {
    ensureMigratedExplorerTab(plain, native);
    assert.equal(plain.getPanel("explorer"), undefined);
  } finally {
    plain.dispose();
  }
});

test("SIG-1746 (OCR): in a board-only layout the Engine splits below the board, other panels right", () => {
  const { api } = seeded("minimal");
  const initial = useStudioStore.getState();
  registerStudioDock(api);
  try {
    // Close every non-board panel, leaving a board-only layout.
    for (const panel of [...api.panels]) {
      if (!panel.id.startsWith("board:")) {
        panel.api.close();
      }
    }
    assert.equal(api.panels.length, 1);

    openStudioPanel("engine");
    const below = sanitizeDockLayout({ version: DOCK_LAYOUT_VERSION, dock: api.toJSON() });
    assert.ok(below);
    // Below the board: a nested (vertical) branch holding board over engine
    // at the old 220px height, instead of a wide right-hand column.
    const belowRoot = (below.dock.grid as { root: { data: Array<{ type: string; data: Array<{ size: number; data: { views: string[] } }> }> } }).root;
    assert.equal(belowRoot.data.length, 1);
    assert.equal(belowRoot.data[0]?.type, "branch");
    assert.deepEqual(belowRoot.data[0]?.data.map((leaf) => leaf.data.views), [["board:b1"], ["engine"]]);
    assert.equal(belowRoot.data[0]?.data[1]?.size, 220);

    for (const panel of [...api.panels]) {
      if (!panel.id.startsWith("board:")) {
        panel.api.close();
      }
    }
    openStudioPanel("notation");
    const right = sanitizeDockLayout({ version: DOCK_LAYOUT_VERSION, dock: api.toJSON() });
    assert.ok(right);
    // Right of the board: direct leaves under the horizontal root branch.
    const rightRoot = (right.dock.grid as { root: { data: Array<{ type: string; size: number; data: { views: string[] } }> } }).root;
    assert.equal(rightRoot.data.length, 2);
    assert.deepEqual(rightRoot.data.map((leaf) => leaf.data.views), [["board:b1"], ["notation"]]);
    assert.equal(rightRoot.data[1]?.size, 460);
  } finally {
    registerStudioDock(null);
    useStudioStore.setState(initial);
    api.dispose();
  }
});

test("SIG-1746 (OCR): group minimums re-scale when the dock is relaid out at a new width", () => {
  const { api } = seeded("essential");
  try {
    const groupApi = api.getPanel("notation")?.group.api as unknown as {
      setConstraints: (constraints: { minimumWidth?: number; minimumHeight?: number }) => void;
    };
    assert.ok(groupApi);
    const calls: Array<{ minimumWidth?: number; minimumHeight?: number }> = [];
    const original = groupApi.setConstraints.bind(groupApi);
    groupApi.setConstraints = (constraints) => {
      calls.push(constraints);
      original.call(groupApi, constraints);
    };

    // 1200px dock: full floors (Notation's group also holds the Explorer,
    // so its floor is the explorer's 300px).
    applyGroupMinimums(api);
    assert.ok(calls.some((call) => call.minimumWidth === 300), JSON.stringify(calls));

    // Pure container resize (no panel changes): relayout + re-apply scales
    // the floors down instead of leaving the 1200px values in place.
    calls.length = 0;
    api.layout(600, 800);
    applyGroupMinimums(api);
    assert.ok(calls.some((call) => call.minimumWidth === 180), JSON.stringify(calls));
  } finally {
    api.dispose();
  }
});

test("SIG-1746: the explicit explorer duplicate still splits side by side", () => {
  const { api } = seeded("essential");
  const initial = useStudioStore.getState();
  registerStudioDock(api);
  try {
    openExplorerPanel("masters", "dup1");
    const duplicate = api.getPanel("explorer:dup1");
    assert.ok(duplicate);
    assert.notEqual(duplicate.group.id, api.getPanel("explorer")?.group.id);
  } finally {
    registerStudioDock(null);
    useStudioStore.setState(initial);
    api.dispose();
  }
});
