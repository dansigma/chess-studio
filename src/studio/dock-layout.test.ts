import assert from "node:assert/strict";
import test from "node:test";
import { DOCK_LAYOUT_VERSION, remapBoardPanels, sanitizeDockLayout } from "./dock-layout.ts";

const notation = { id: "notation", contentComponent: "notation", title: "Notation" };
const explorer = { id: "explorer", contentComponent: "explorer", title: "Opening Explorer" };
const explorerA = { id: "explorer:a1", contentComponent: "explorer", title: "Opening Explorer" };
const explorerB = { id: "explorer:b2", contentComponent: "explorer", title: "Online Database" };
const board = { id: "board:b1", contentComponent: "board", title: "Board" };
const boardTwo = { id: "board:b2", contentComponent: "board", title: "Second" };

test("player panels are removed and a player-only group is dropped", () => {
  const snapshot = sanitizeDockLayout({
    version: DOCK_LAYOUT_VERSION,
    dock: {
      grid: {
        root: {
          type: "branch",
          size: 600,
          data: [
            {
              type: "leaf",
              size: 400,
              data: {
                id: "g1",
                views: ["notation", "player-explorer", "player-games"],
                activeView: "player-games",
                tabGroups: [{ id: "tg", collapsed: false, panelIds: ["player-explorer", "notation"] }],
              },
            },
            {
              type: "leaf",
              size: 200,
              data: { id: "g2", views: ["player-explorer"], activeView: "player-explorer" },
            },
          ],
        },
        width: 800,
        height: 600,
        orientation: "HORIZONTAL",
      },
      panels: {
        notation,
        "player-explorer": { id: "player-explorer", contentComponent: "playerExplorer" },
        "player-games": { id: "player-games", contentComponent: "playerGames" },
      },
      activeGroup: "g2",
      floatingGroups: [
        {
          data: { id: "float-player", views: ["player-games"], activeView: "player-games" },
          position: { x: 0, y: 0, width: 100, height: 100 },
        },
      ],
    },
  });

  assert.ok(snapshot);
  const root = snapshot.dock.grid as {
    root: { type: string; data: Array<{ data: { id: string; views: string[]; activeView: string; tabGroups: Array<{ panelIds: string[] }> } }> };
  };
  assert.equal(root.root.type, "branch");
  assert.equal(root.root.data.length, 1);
  assert.deepEqual(root.root.data[0]?.data.views, ["notation"]);
  assert.equal(root.root.data[0]?.data.activeView, "notation");
  assert.deepEqual(root.root.data[0]?.data.tabGroups[0]?.panelIds, ["notation"]);
  assert.deepEqual(snapshot.dock.panels, { notation });
  assert.equal(snapshot.dock.activeGroup, "g1");
  assert.equal("floatingGroups" in snapshot.dock, false);
});

test("a serialized maximize marker is discarded without changing panel sizes", () => {
  const snapshot = sanitizeDockLayout({
    version: DOCK_LAYOUT_VERSION,
    dock: {
      grid: {
        root: {
          type: "branch",
          data: [
            { type: "leaf", size: 520, data: { id: "g-board", views: [board.id] } },
            { type: "leaf", size: 280, data: { id: "g-note", views: [notation.id] } },
          ],
        },
        maximizedNode: { location: [1] },
      },
      panels: { [board.id]: board, [notation.id]: notation },
    },
  });

  assert.ok(snapshot);
  const grid = snapshot.dock.grid as { root: { data: Array<{ size: number }> } };
  assert.equal("maximizedNode" in grid, false);
  assert.deepEqual(grid.root.data.map((leaf) => leaf.size), [520, 280]);
});

test("a closed studio panel stays closed", () => {
  const snapshot = sanitizeDockLayout({
    version: DOCK_LAYOUT_VERSION,
    dock: {
      grid: {
        root: {
          type: "branch",
          data: [
            { type: "leaf", data: { id: "g-board", views: ["board:b1"], activeView: "board:b1" } },
            { type: "leaf", data: { id: "g-note", views: ["notation"], activeView: "notation" } },
          ],
        },
        width: 100,
        height: 100,
        orientation: "HORIZONTAL",
      },
      panels: { "board:b1": board, notation },
      activeGroup: "g-note",
    },
  });

  assert.ok(snapshot);
  assert.deepEqual(Object.keys(snapshot.dock.panels), ["board:b1", "notation"]);
  assert.equal(snapshot.dock.activeGroup, "g-note");
});

test("two board panels survive side by side", () => {
  const snapshot = sanitizeDockLayout({
    version: DOCK_LAYOUT_VERSION,
    dock: {
      grid: {
        root: {
          type: "branch",
          data: [
            { type: "leaf", data: { id: "g-one", views: ["board:b1"], activeView: "board:b1" } },
            { type: "leaf", data: { id: "g-two", views: ["board:b2"], activeView: "board:b2" } },
          ],
        },
        width: 100,
        height: 100,
        orientation: "HORIZONTAL",
      },
      panels: { "board:b1": board, "board:b2": boardTwo, notation },
      activeGroup: "g-two",
    },
  });

  assert.ok(snapshot);
  assert.deepEqual(Object.keys(snapshot.dock.panels).sort(), ["board:b1", "board:b2"]);
  assert.equal(snapshot.dock.activeGroup, "g-two");
});

test("a single remaining group is wrapped so the root stays a branch", () => {
  const snapshot = sanitizeDockLayout({
    version: DOCK_LAYOUT_VERSION,
    dock: {
      grid: {
        root: { type: "leaf", size: 100, data: { id: "only", views: ["board:b1"], activeView: "board:b1" } },
        width: 100,
        height: 100,
        orientation: "HORIZONTAL",
      },
      panels: { "board:b1": board },
      activeGroup: "only",
    },
  });

  assert.ok(snapshot);
  const root = snapshot.dock.grid as { root: { type: string; data: unknown[] } };
  assert.equal(root.root.type, "branch");
  assert.equal(root.root.data.length, 1);
});

test("the retired bare board id is dropped", () => {
  const snapshot = sanitizeDockLayout({
    version: DOCK_LAYOUT_VERSION,
    dock: {
      grid: {
        root: {
          type: "branch",
          data: [
            { type: "leaf", data: { id: "g-board", views: ["board", "board:b1"], activeView: "board" } },
            { type: "leaf", data: { id: "g-note", views: ["notation"], activeView: "notation" } },
          ],
        },
        width: 100,
        height: 100,
        orientation: "HORIZONTAL",
      },
      panels: {
        "board:b1": board,
        board: { id: "board", contentComponent: "board", title: "Board" },
        notation,
      },
      activeGroup: "g-note",
    },
  });

  assert.ok(snapshot);
  const root = snapshot.dock.grid as {
    root: { type: string; data: Array<{ data: { id: string; views: string[]; activeView: string } }> };
  };
  assert.deepEqual(root.root.data[0]?.data.views, ["board:b1"]);
  assert.equal(root.root.data[0]?.data.activeView, "board:b1");
  assert.deepEqual(Object.keys(snapshot.dock.panels).sort(), ["board:b1", "notation"]);
});

test("an orphan board panel whose session is gone is dropped", () => {
  const snapshot = sanitizeDockLayout(
    {
      version: DOCK_LAYOUT_VERSION,
      dock: {
        grid: {
          root: {
            type: "branch",
            data: [
              { type: "leaf", data: { id: "g-one", views: ["board:b1"], activeView: "board:b1" } },
              { type: "leaf", data: { id: "g-two", views: ["board:gone"], activeView: "board:gone" } },
              { type: "leaf", data: { id: "g-note", views: ["notation"], activeView: "notation" } },
            ],
          },
          width: 100,
          height: 100,
          orientation: "HORIZONTAL",
        },
        panels: {
          "board:b1": board,
          "board:gone": { id: "board:gone", contentComponent: "board", title: "Gone" },
          notation,
        },
        activeGroup: "g-two",
      },
    },
    new Set(["b1"]),
  );

  assert.ok(snapshot);
  const root = snapshot.dock.grid as {
    root: { type: string; data: Array<{ data: { id: string; views: string[]; activeView: string } }> };
  };
  const views = root.root.data.flatMap((group) => group.data.views);
  assert.deepEqual(views.sort(), ["board:b1", "notation"]);
  assert.deepEqual(Object.keys(snapshot.dock.panels).sort(), ["board:b1", "notation"]);
  // Active group pointed at the dropped orphan group; it must be repaired.
  assert.notEqual(snapshot.dock.activeGroup, "g-two");
});

test("two explorer panels survive side by side with the bare default", () => {
  const snapshot = sanitizeDockLayout({
    version: DOCK_LAYOUT_VERSION,
    dock: {
      grid: {
        root: {
          type: "branch",
          data: [
            { type: "leaf", data: { id: "g-one", views: ["explorer:a1"], activeView: "explorer:a1" } },
            { type: "leaf", data: { id: "g-two", views: ["explorer:b2"], activeView: "explorer:b2" } },
            { type: "leaf", data: { id: "g-note", views: ["explorer"], activeView: "explorer" } },
          ],
        },
        width: 100,
        height: 100,
        orientation: "HORIZONTAL",
      },
      panels: { "explorer:a1": explorerA, "explorer:b2": explorerB, explorer, notation },
      activeGroup: "g-two",
    },
  });

  assert.ok(snapshot);
  assert.deepEqual(Object.keys(snapshot.dock.panels).sort(), ["explorer", "explorer:a1", "explorer:b2"]);
  assert.equal(snapshot.dock.activeGroup, "g-two");
});

test("malformed explorer ids and a mismatched component are dropped", () => {
  const snapshot = sanitizeDockLayout({
    version: DOCK_LAYOUT_VERSION,
    dock: {
      grid: {
        root: {
          type: "branch",
          data: [
            {
              type: "leaf",
              data: {
                id: "g",
                views: ["explorer:a1", "explorer:", "explorer:a b", "explorer:bad", "explorer"],
                activeView: "explorer:",
              },
            },
          ],
        },
        width: 100,
        height: 100,
        orientation: "HORIZONTAL",
      },
      panels: {
        "explorer:a1": explorerA,
        "explorer:": { id: "explorer:", contentComponent: "explorer", title: "Bad" },
        "explorer:a b": { id: "explorer:a b", contentComponent: "explorer", title: "Bad" },
        "explorer:bad": { id: "explorer:bad", contentComponent: "notation", title: "Bad" },
        explorer,
      },
      activeGroup: "g",
    },
  });

  assert.ok(snapshot);
  const root = snapshot.dock.grid as {
    root: { type: string; data: Array<{ data: { id: string; views: string[]; activeView: string } }> };
  };
  assert.deepEqual(root.root.data[0]?.data.views, ["explorer:a1", "explorer"]);
  assert.equal(root.root.data[0]?.data.activeView, "explorer:a1");
  assert.deepEqual(Object.keys(snapshot.dock.panels).sort(), ["explorer", "explorer:a1"]);
});

test("the position search panel survives sanitize", () => {
  const positionSearch = { id: "positionSearch", contentComponent: "positionSearch", title: "Position Search" };
  const snapshot = sanitizeDockLayout({
    version: DOCK_LAYOUT_VERSION,
    dock: {
      grid: {
        root: {
          type: "branch",
          data: [{ type: "leaf", data: { id: "g", views: ["positionSearch", "notation"], activeView: "positionSearch" } }],
        },
        width: 100,
        height: 100,
        orientation: "HORIZONTAL",
      },
      panels: { positionSearch, notation },
      activeGroup: "g",
    },
  });

  assert.ok(snapshot);
  assert.deepEqual(Object.keys(snapshot.dock.panels).sort(), ["notation", "positionSearch"]);
  assert.equal(snapshot.dock.activeGroup, "g");
});

test("the my stats panel survives sanitize", () => {
  const myStats = { id: "myStats", contentComponent: "myStats", title: "My Stats" };
  const snapshot = sanitizeDockLayout({
    version: DOCK_LAYOUT_VERSION,
    dock: {
      grid: {
        root: {
          type: "branch",
          data: [{ type: "leaf", data: { id: "g", views: ["myStats", "notation"], activeView: "myStats" } }],
        },
        width: 100,
        height: 100,
        orientation: "HORIZONTAL",
      },
      panels: { myStats, notation },
      activeGroup: "g",
    },
  });

  assert.ok(snapshot);
  assert.deepEqual(Object.keys(snapshot.dock.panels).sort(), ["myStats", "notation"]);
  assert.equal(snapshot.dock.activeGroup, "g");
});

test("SIG-1746: a board-tabs-1 layout migrates to the current version and still loads", () => {
  const snapshot = sanitizeDockLayout({
    version: "board-tabs-1",
    dock: {
      grid: {
        root: {
          type: "branch",
          data: [
            { type: "leaf", data: { id: "g-board", views: ["board:b1"], activeView: "board:b1" } },
            { type: "leaf", data: { id: "g-note", views: ["notation"], activeView: "notation" } },
          ],
        },
        width: 100,
        height: 100,
        orientation: "HORIZONTAL",
      },
      panels: { "board:b1": board, notation },
      activeGroup: "g-note",
    },
  });

  assert.ok(snapshot);
  assert.equal(snapshot.version, DOCK_LAYOUT_VERSION);
  assert.notEqual(DOCK_LAYOUT_VERSION, "board-tabs-1");
  // OCR: the marker ties the one-time Explorer upgrade to this restore.
  assert.equal(snapshot.migratedFrom, "board-tabs-1");
  assert.deepEqual(Object.keys(snapshot.dock.panels).sort(), ["board:b1", "notation"]);
  assert.equal(snapshot.dock.activeGroup, "g-note");

  // A native current-version snapshot carries no marker…
  const native = sanitizeDockLayout({ ...snapshot, migratedFrom: undefined });
  assert.ok(native);
  assert.equal(native.migratedFrom, undefined);

  // …and remapping boards (applying a saved layout) preserves the marker.
  const remapped = remapBoardPanels(snapshot, ["x9"]);
  assert.ok(remapped);
  assert.equal(remapped.migratedFrom, "board-tabs-1");
  assert.ok("board:x9" in remapped.dock.panels);
});

test("a mismatched component or a stale version is rejected", () => {
  assert.equal(
    sanitizeDockLayout({
      version: DOCK_LAYOUT_VERSION,
      dock: {
        grid: {
          root: {
            type: "branch",
            data: [{ type: "leaf", data: { id: "g", views: ["board:b1"], activeView: "board:b1" } }],
          },
          width: 1,
          height: 1,
          orientation: "HORIZONTAL",
        },
        panels: { "board:b1": { id: "board:b1", contentComponent: "notation" } },
      },
    }),
    null,
  );
  assert.equal(sanitizeDockLayout({ version: "old", dock: { panels: { explorer } } }), null);
  assert.equal(
    sanitizeDockLayout({ version: "board-engine-eval-graph", dock: { panels: { explorer } } }),
    null,
  );
  assert.equal(sanitizeDockLayout(null), null);
});

test("a saved layout keeps the retired opponentPrep panel so it can redirect", () => {
  const opponentPrep = { id: "opponentPrep", contentComponent: "opponentPrep", title: "Opponent prep" };
  const snapshot = sanitizeDockLayout({
    version: DOCK_LAYOUT_VERSION,
    dock: {
      grid: {
        root: {
          type: "branch",
          data: [
            { type: "leaf", data: { id: "g-main", views: ["board:b1", "opponentPrep"], activeView: "opponentPrep" } },
          ],
        },
        width: 100,
        height: 100,
        orientation: "HORIZONTAL",
      },
      panels: { "board:b1": board, opponentPrep },
      activeGroup: "g-main",
    },
  });

  assert.ok(snapshot);
  const root = snapshot.dock.grid as {
    root: { data: Array<{ data: { views: string[]; activeView: string } }> };
  };
  assert.deepEqual(root.root.data[0]?.data.views, ["board:b1", "opponentPrep"]);
  assert.equal(root.root.data[0]?.data.activeView, "opponentPrep");
  assert.deepEqual(Object.keys(snapshot.dock.panels).sort(), ["board:b1", "opponentPrep"]);
});

test("player panels restore independent selections and normalize invalid params", () => {
  const player = { id: "lichess:one", source: "lichess", username: "one", displayName: "One", subtitle: "Lichess" };
  const other = { ...player, id: "chesscom:two", source: "chesscom", username: "two", displayName: "Two" };
  const panel = (id: string, params: unknown, contentComponent = "player") => ({ id, contentComponent, params });
  const panels = {
    "player:a": panel("player:a", { player, color: "white", result: "win" }),
    "player:b": panel("player:b", { player: other, color: "black", result: "draw" }),
    "player:c": panel("player:c", { player: { ...player, source: "unknown" }, color: false, result: "invalid" }),
    "player:bad": panel("player:bad", {}, "explorer"),
    "player:": panel("player:", {}),
    "player-explorer": panel("player-explorer", { player }, "playerExplorer"),
    "player-games": panel("player-games", { player }, "playerGames"),
    "player-games:a": panel("player-games:a", { player: other, color: "black", result: "draw" }, "playerGames"),
    "player-games:empty": panel("player-games:empty", { player: null }, "playerGames"),
    "player-games:bad": panel("player-games:bad", { player }, "player"),
  };
  const snapshot = sanitizeDockLayout({
    version: DOCK_LAYOUT_VERSION,
    dock: {
      grid: { root: { type: "leaf", data: { id: "g1", views: Object.keys(panels) } } },
      panels,
    },
  });
  assert.deepEqual(snapshot?.dock.panels, {
    "player:a": panels["player:a"],
    "player:b": panels["player:b"],
    "player:c": panel("player:c", { player: null, color: "all", result: "all" }),
    "player-explorer": panel("player-explorer", { player, color: "all", result: "all" }, "playerExplorer"),
    "player-games": panel("player-games", { player, color: "all", result: "all" }, "playerGames"),
    "player-games:a": panel("player-games:a", { player: other, color: "black", result: "draw" }, "playerGames"),
  });
});
