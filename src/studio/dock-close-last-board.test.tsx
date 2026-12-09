import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { setupDom, teardownDom } from "../test-utils/dom.ts";
import { createDockview, type DockviewApi } from "dockview-core";
import {
  boardIdFromPanelId,
  boardPanelId,
  boardTitle,
  closeBoardAndPanel,
  consumeProgrammaticBoardClose,
  dedupedBoardTitles,
  DOCK_PRESET_SEEDS,
  openBoardPanel,
  registerStudioDock,
  undoCloseBoardAndPanel,
} from "./dock-api.ts";
import { createEmptyTree, playMove } from "../chess/tree.ts";
import { DOCK_PRESET_IDS } from "./dock-layout.ts";
import { emptyBoard, selectActiveBoard, useStudioStore } from "../store/studio-store.ts";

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

// Mirrors StudioDock's onDidRemovePanel handler so tests exercise both the
// programmatic-close guard (last board) and the SIG-915 neighbor focus path.
function wireRemoveHandler(api: DockviewApi) {
  return api.onDidRemovePanel((panel) => {
    const boardId = boardIdFromPanelId(panel.id);
    if (!boardId) {
      return;
    }
    if (consumeProgrammaticBoardClose(boardId)) {
      return;
    }
    const state = useStudioStore.getState();
    if (!state.boards.some((board) => board.id === boardId)) {
      return;
    }
    state.closeBoard(boardId);
    const next = useStudioStore.getState();
    const active = selectActiveBoard(next);
    openBoardPanel(active.id, boardTitle(next.settings.locale, active.title));
  });
}

function normalizedGridShape(node: unknown): unknown {
  const n = node as { type: string; size?: number; data: unknown };
  if (n.type === "leaf") {
    const leaf = n.data as { id: string; views: string[]; activeView: string };
    return {
      size: n.size,
      id: leaf.id,
      views: leaf.views.map((v) => (v.startsWith("board:") ? "<board>" : v)),
      activeView: leaf.activeView.startsWith("board:") ? "<board>" : leaf.activeView,
    };
  }
  return {
    size: n.size,
    children: (n.data as unknown[]).map(normalizedGridShape),
  };
}

test("SIG-1542: closing the last board tab keeps the same group and layout in every preset", () => {
  const previous = useStudioStore.getState();
  for (const preset of DOCK_PRESET_IDS) {
    const api = makeApi();
    registerStudioDock(api);
    const sub = wireRemoveHandler(api);
    try {
      useStudioStore.setState({
        boards: [emptyBoard("Board", "b1")],
        activeBoardId: "b1",
        boardsHydrated: true,
      });
      DOCK_PRESET_SEEDS[preset](api, "Board", "b1");

      const oldBoardGroupId = api.getPanel("board:b1")?.group.id;
      assert.ok(oldBoardGroupId, `${preset}: board:b1 has a group`);

      const otherGroupsBefore = new Map<string, string>();
      for (const panel of api.panels) {
        if (!panel.id.startsWith("board:")) {
          otherGroupsBefore.set(panel.id, panel.group.id);
        }
      }
      const gridBefore = normalizedGridShape(api.toJSON().grid.root);

      closeBoardAndPanel("b1", api);

      const afterState = useStudioStore.getState();
      assert.equal(afterState.boards.length, 1, `${preset}: store still has 1 board`);
      const nextBoardId = afterState.boards[0].id;
      assert.notEqual(nextBoardId, "b1", `${preset}: replacement board has a fresh id`);
      assert.equal(afterState.activeBoardId, nextBoardId, `${preset}: replacement board is active`);

      assert.equal(api.getPanel("board:b1"), undefined, `${preset}: old board panel is removed`);
      const nextPanel = api.getPanel(boardPanelId(nextBoardId));
      assert.ok(nextPanel, `${preset}: replacement board panel exists`);
      assert.equal(nextPanel.group.id, oldBoardGroupId, `${preset}: replacement board stays in the same group`);
      assert.equal(api.activePanel?.id, nextPanel.id, `${preset}: replacement board panel is active`);

      for (const [panelId, groupId] of otherGroupsBefore) {
        assert.equal(api.getPanel(panelId)?.group.id, groupId, `${preset}: ${panelId} stays in its group`);
      }
      const gridAfter = normalizedGridShape(api.toJSON().grid.root);
      assert.deepEqual(gridAfter, gridBefore, `${preset}: grid shape and sizes are unchanged`);
    } finally {
      sub.dispose();
      registerStudioDock(null);
      api.dispose();
    }
  }
  useStudioStore.setState(previous);
});

test("SIG-1542: closing the last board tab in a custom layout keeps its group and layout", () => {
  const previous = useStudioStore.getState();
  const api = makeApi();
  registerStudioDock(api);
  const sub = wireRemoveHandler(api);
  try {
    useStudioStore.setState({
      boards: [emptyBoard("Board", "b1")],
      activeBoardId: "b1",
      boardsHydrated: true,
    });
    // Custom layout: engine on the left, board on the right, notation below board.
    api.addPanel({ id: "engine", component: "engine", title: "Engine" });
    api.addPanel({
      id: "board:b1",
      component: "board",
      title: "Board",
      params: { boardId: "b1" },
      position: { referencePanel: "engine", direction: "right" },
    });
    api.addPanel({
      id: "notation",
      component: "notation",
      title: "Notation",
      position: { referencePanel: "board:b1", direction: "below" },
    });

    const oldGroupId = api.getPanel("board:b1")?.group.id;
    assert.ok(oldGroupId);
    const gridBefore = normalizedGridShape(api.toJSON().grid.root);

    closeBoardAndPanel("b1", api);

    const nextBoardId = useStudioStore.getState().boards[0].id;
    assert.notEqual(nextBoardId, "b1");
    assert.equal(api.getPanel(boardPanelId(nextBoardId))?.group.id, oldGroupId);
    assert.deepEqual(normalizedGridShape(api.toJSON().grid.root), gridBefore);
  } finally {
    sub.dispose();
    registerStudioDock(null);
    useStudioStore.setState(previous);
    api.dispose();
  }
});

/** A board holding e4, so closing it offers the SIG-1751 undo. */
function boardWithMove(title: string, id: string) {
  const { tree, path } = playMove(createEmptyTree(), [], {
    san: "e4",
    uci: "e2e4",
    fen: "fen-e4",
    from: "e2",
    to: "e4",
  });
  return { ...emptyBoard(title, id), tree, path, dirty: false };
}

test("SIG-1751: undoing the last board's close brings its panel back in the same group and grid", () => {
  const previous = useStudioStore.getState();
  const api = makeApi();
  registerStudioDock(api);
  const sub = wireRemoveHandler(api);
  try {
    useStudioStore.setState({
      boards: [boardWithMove("Board", "b1")],
      activeBoardId: "b1",
      boardsHydrated: true,
      pendingCloseUndo: null,
    });
    DOCK_PRESET_SEEDS.essential(api, "Board", "b1");
    const groupId = api.getPanel("board:b1")?.group.id;
    const gridBefore = normalizedGridShape(api.toJSON().grid.root);

    closeBoardAndPanel("b1", api);
    assert.equal(api.getPanel("board:b1"), undefined, "closed panel is gone");
    assert.ok(useStudioStore.getState().pendingCloseUndo, "the close offered an undo");

    undoCloseBoardAndPanel(api);

    const state = useStudioStore.getState();
    assert.deepEqual(state.boards.map((b) => b.id), ["b1"], "original board restored, reseeded dropped");
    assert.equal(state.activeBoardId, "b1");
    assert.equal(state.pendingCloseUndo, null);
    const panel = api.getPanel("board:b1");
    assert.ok(panel, "restored board panel exists");
    assert.equal(panel.group.id, groupId, "restored panel stays in the original group");
    assert.equal(api.activePanel?.id, "board:b1", "restored active board takes focus");
    assert.deepEqual(normalizedGridShape(api.toJSON().grid.root), gridBefore, "grid shape unchanged");
  } finally {
    sub.dispose();
    registerStudioDock(null);
    useStudioStore.setState(previous);
    api.dispose();
  }
});

test("SIG-1751: undoing a background close restores its panel inactive and keeps the active board", () => {
  const previous = useStudioStore.getState();
  const api = makeApi();
  registerStudioDock(api);
  const sub = wireRemoveHandler(api);
  try {
    useStudioStore.setState({
      boards: [emptyBoard("First", "b1"), boardWithMove("Second", "b2")],
      activeBoardId: "b1",
      boardsHydrated: true,
      pendingCloseUndo: null,
    });
    DOCK_PRESET_SEEDS.essential(api, "First", "b1");
    openBoardPanel("b2", "Second");
    const groupId = api.getPanel("board:b1")?.group.id;

    closeBoardAndPanel("b2", api);
    assert.equal(api.getPanel("board:b2"), undefined);

    undoCloseBoardAndPanel(api);

    const state = useStudioStore.getState();
    assert.deepEqual(state.boards.map((b) => b.id), ["b1", "b2"], "list order restored");
    assert.equal(state.activeBoardId, "b1", "background close did not move the active board");
    const panel = api.getPanel("board:b2");
    assert.ok(panel, "restored background panel exists");
    assert.equal(panel.group.id, groupId, "restored panel rejoins the board group");
    assert.equal(api.activePanel?.id, "board:b1", "the active board panel keeps focus");
  } finally {
    sub.dispose();
    registerStudioDock(null);
    useStudioStore.setState(previous);
    api.dispose();
  }
});

test("SIG-1751: undo without a dock leaves the store untouched", () => {
  const previous = useStudioStore.getState();
  try {
    useStudioStore.setState({
      boards: [boardWithMove("Board", "b1")],
      activeBoardId: "b1",
      pendingCloseUndo: null,
    });
    useStudioStore.getState().closeBoard("b1");
    assert.equal(useStudioStore.getState().pendingCloseUndo?.board.id, "b1");

    undoCloseBoardAndPanel(null);

    const state = useStudioStore.getState();
    assert.equal(state.pendingCloseUndo?.board.id, "b1", "the undo offer survives for a later dock-aware undo");
    assert.ok(!state.boards.some((b) => b.id === "b1"), "the store was not mutated without a dock");
  } finally {
    useStudioStore.setState(previous);
  }
});

test("SIG-1751: undo restores the deduped tab title", () => {
  const previous = useStudioStore.getState();
  const api = makeApi();
  registerStudioDock(api);
  const sub = wireRemoveHandler(api);
  try {
    useStudioStore.setState({
      boards: [boardWithMove("Board", "b1"), boardWithMove("Board", "b2")],
      activeBoardId: "b1",
      boardsHydrated: true,
      pendingCloseUndo: null,
    });
    DOCK_PRESET_SEEDS.essential(api, "Board", "b1");
    openBoardPanel("b2", "Board");

    closeBoardAndPanel("b2", api);
    undoCloseBoardAndPanel(api);

    const state = useStudioStore.getState();
    const expected = dedupedBoardTitles(state.settings.locale, state.boards).get("b2");
    assert.ok(expected?.includes("· 2"), "seed really exercises the dedupe suffix");
    assert.equal(api.getPanel("board:b2")?.title, expected, "restored panel carries the deduped label");
    assert.equal(api.activePanel?.id, "board:b1", "background restore keeps the active panel");
  } finally {
    sub.dispose();
    registerStudioDock(null);
    useStudioStore.setState(previous);
    api.dispose();
  }
});

test("SIG-1751: a rejected panel re-add falls back to openBoardPanel", () => {
  const previous = useStudioStore.getState();
  const api = makeApi();
  registerStudioDock(api);
  const sub = wireRemoveHandler(api);
  try {
    useStudioStore.setState({
      boards: [boardWithMove("Board", "b1")],
      activeBoardId: "b1",
      boardsHydrated: true,
      pendingCloseUndo: null,
    });
    DOCK_PRESET_SEEDS.essential(api, "Board", "b1");
    const groupId = api.getPanel("board:b1")?.group.id;

    closeBoardAndPanel("b1", api);
    assert.equal(api.getPanel("board:b1"), undefined, "closed panel is gone before the undo");

    const originalAddPanel = api.addPanel.bind(api) as (...args: unknown[]) => unknown;
    let exploded = false;
    (api as unknown as { addPanel: unknown }).addPanel = (...args: unknown[]) => {
      if (!exploded) {
        exploded = true;
        throw new Error("dock exploded");
      }
      return originalAddPanel(...args);
    };

    undoCloseBoardAndPanel(api);

    assert.equal(exploded, true, "seed: the manual re-add really was rejected");
    const state = useStudioStore.getState();
    assert.deepEqual(state.boards.map((b) => b.id), ["b1"], "the restored board is back in the store");
    const panel = api.getPanel("board:b1");
    assert.ok(panel, "the fallback still gave the restored board a panel");
    assert.equal(panel.group.id, groupId, "the fallback panel stays in the board group");
    assert.equal(api.activePanel?.id, "board:b1", "the was-active board takes focus");
    assert.deepEqual(
      api.panels.filter((p) => p.id.startsWith("board:")).map((p) => p.id),
      ["board:b1"],
      "the reseeded replacement panel is gone",
    );
  } finally {
    sub.dispose();
    registerStudioDock(null);
    useStudioStore.setState(previous);
    api.dispose();
  }
});

test("SIG-1542: closing one of two boards keeps existing SIG-915 neighbor focus behavior", () => {
  const previous = useStudioStore.getState();
  const api = makeApi();
  registerStudioDock(api);
  const sub = wireRemoveHandler(api);
  try {
    useStudioStore.setState({
      boards: [emptyBoard("First", "b1"), emptyBoard("Second", "b2")],
      activeBoardId: "b2",
      boardsHydrated: true,
    });
    DOCK_PRESET_SEEDS.essential(api, "First", "b1");
    openBoardPanel("b2", "Second");
    const boardGroupId = api.getPanel("board:b1")?.group.id;
    assert.equal(api.getPanel("board:b2")?.group.id, boardGroupId);

    closeBoardAndPanel("b2", api);

    const after = useStudioStore.getState();
    assert.deepEqual(after.boards.map((b) => b.id), ["b1"]);
    assert.equal(after.activeBoardId, "b1");
    assert.equal(api.getPanel("board:b2"), undefined);
    assert.equal(api.getPanel("board:b1")?.group.id, boardGroupId);
    assert.equal(api.activePanel?.id, "board:b1");
  } finally {
    sub.dispose();
    registerStudioDock(null);
    useStudioStore.setState(previous);
    api.dispose();
  }
});

test("SIG-1542: a lone board panel whose store still has another board hands its group to that board", () => {
  const previous = useStudioStore.getState();
  const api = makeApi();
  registerStudioDock(api);
  const sub = wireRemoveHandler(api);
  try {
    // Store and dock out of sync: two boards in the store, only b2 has a panel.
    useStudioStore.setState({
      boards: [emptyBoard("First", "b1"), emptyBoard("Second", "b2")],
      activeBoardId: "b1",
      boardsHydrated: true,
    });
    DOCK_PRESET_SEEDS.essential(api, "Second", "b2");
    const groupId = api.getPanel("board:b2")?.group.id;
    const gridBefore = normalizedGridShape(api.toJSON().grid.root);

    closeBoardAndPanel("b2", api);

    assert.deepEqual(useStudioStore.getState().boards.map((b) => b.id), ["b1"]);
    assert.equal(api.getPanel("board:b2"), undefined);
    assert.equal(api.getPanel("board:b1")?.group.id, groupId);
    assert.equal(api.activePanel?.id, "board:b1");
    assert.deepEqual(normalizedGridShape(api.toJSON().grid.root), gridBefore);
  } finally {
    sub.dispose();
    registerStudioDock(null);
    useStudioStore.setState(previous);
    api.dispose();
  }
});
