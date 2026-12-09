import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { createEmptyTree, playMove } from "../chess/tree.ts";
import { useStudioStore } from "../store/studio-store.ts";
import { emptyBoard } from "../store/slices/board-helpers.ts";
import type { BoardSession } from "../store/slices/types.ts";
import { persistBoardClose, persistBoardRestore } from "./close-board-persistence.ts";
import { loadGuestBoards, saveGuestBoards } from "./guest-boards.ts";
import { loadSessionBoards } from "./session-boards.ts";

// SIG-1199: closing a board persists immediately (no debounce window in which
// a reload restores the closed board). Window stub installed after imports.
const storage = new Map<string, string>();

(globalThis as { window?: unknown }).window = {
  localStorage: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => {
      storage.set(key, String(value));
    },
    removeItem: (key: string) => {
      storage.delete(key);
    },
  },
};

function seedBoard(id: string, overrides: Partial<BoardSession> = {}): BoardSession {
  return { ...emptyBoard(`Board ${id}`, id), ...overrides };
}

/** A board holding one move, so closing it offers the SIG-1751 undo. */
function boardWithMove(id: string, overrides: Partial<BoardSession> = {}): BoardSession {
  const { tree, path } = playMove(createEmptyTree(), [], {
    san: "e4",
    uci: "e2e4",
    fen: "fen-e4",
    from: "e2",
    to: "e4",
  });
  return { ...seedBoard(id), tree, path, ...overrides };
}

beforeEach(() => {
  storage.clear();
  useStudioStore.setState({
    boards: [seedBoard("a"), seedBoard("b"), seedBoard("c")],
    activeBoardId: "b",
    user: null,
  });
});

describe("SIG-1199 guest close", () => {
  it("closeBoard rewrites the guest snapshot synchronously", () => {
    saveGuestBoards(useStudioStore.getState().boards, "b");
    useStudioStore.getState().closeBoard("a");
    const loaded = loadGuestBoards();
    assert.ok(loaded);
    assert.deepEqual(loaded.boards.map((board) => board.id), ["b", "c"]);
    assert.equal(loaded.activeBoardId, "b", "the active board is kept");
  });

  it("closing the active board persists the neighbor as active", () => {
    useStudioStore.getState().closeBoard("b");
    const loaded = loadGuestBoards();
    assert.ok(loaded);
    assert.deepEqual(loaded.boards.map((board) => board.id), ["a", "c"]);
    assert.equal(loaded.activeBoardId, "a");
  });
});

describe("SIG-1199 signed-in close", () => {
  it("rewrites the user snapshot and marks the remote row closed, never deleting it", async () => {
    const calls: Array<[string | null, string | null]> = [];
    const boards = [seedBoard("a", { remoteId: "r-a" }), seedBoard("c", { remoteId: "r-c" })];
    persistBoardClose(
      { user: { id: "u1" }, boards, activeBoardId: "c" },
      seedBoard("b", { remoteId: "r-b" }),
      async (remoteId, userId) => {
        calls.push([remoteId, userId]);
      },
    );
    assert.deepEqual(calls, [["r-b", "u1"]]);
    const loaded = loadSessionBoards("u1");
    assert.ok(loaded);
    assert.deepEqual(loaded.boards.map((board) => board.id), ["a", "c"]);
    assert.equal(loaded.activeBoardId, "c");
    assert.equal(loadGuestBoards(), null, "accounts never touch the guest key");
  });

  it("does not call the remote for a session-only board and swallows remote failures", () => {
    const calls: string[] = [];
    persistBoardClose(
      { user: { id: "u1" }, boards: [seedBoard("a")], activeBoardId: "a" },
      seedBoard("b"),
      async (remoteId) => {
        calls.push(String(remoteId));
      },
    );
    assert.deepEqual(calls, []);
    assert.doesNotThrow(() =>
      persistBoardClose(
        { user: { id: "u1" }, boards: [seedBoard("a")], activeBoardId: "a" },
        seedBoard("b", { remoteId: "r-b" }),
        async () => {
          throw new Error("offline");
        },
      ),
    );
  });
});

// SIG-1751: undoing a close re-persists immediately, mirroring the close —
// the guest/session snapshot gets the board back synchronously and the
// remote row is reopened (closing only stamps it closed; it never deletes).
describe("SIG-1751 close undo persistence", () => {
  it("guest close then undo rewrites the snapshot both ways", () => {
    useStudioStore.setState({
      boards: [seedBoard("a"), boardWithMove("b"), seedBoard("c")],
      activeBoardId: "b",
      user: null,
      pendingCloseUndo: null,
    });
    useStudioStore.getState().closeBoard("b");
    let loaded = loadGuestBoards();
    assert.ok(loaded);
    assert.deepEqual(loaded.boards.map((board) => board.id), ["a", "c"], "close persists now");

    useStudioStore.getState().undoCloseBoard();
    loaded = loadGuestBoards();
    assert.ok(loaded);
    assert.deepEqual(loaded.boards.map((board) => board.id), ["a", "b", "c"], "undo persists now");
    assert.equal(loaded.activeBoardId, "b", "the restored active board is the snapshot active");
    assert.equal(
      loaded.boards.find((board) => board.id === "b")?.tree.children.length,
      1,
      "the move survives the round-trip",
    );
  });

  it("signed-in restore rewrites the user snapshot and reopens the remote row with its mark", async () => {
    const calls: Array<[string | null, string | null, string | null]> = [];
    const boards = [seedBoard("a", { remoteId: "r-a" }), seedBoard("b", { remoteId: "r-b" }), seedBoard("c", { remoteId: "r-c" })];
    const colorRestored = await persistBoardRestore(
      { user: { id: "u1" }, boards, activeBoardId: "b" },
      seedBoard("b", { remoteId: "r-b", repertoireColor: "white" }),
      async (remoteId, userId, repertoireColor) => {
        calls.push([remoteId, userId, repertoireColor]);
        return true;
      },
    );
    assert.equal(colorRestored, true, "the row reopened with its mark");
    assert.deepEqual(calls, [["r-b", "u1", "white"]]);
    const loaded = loadSessionBoards("u1");
    assert.ok(loaded);
    assert.deepEqual(loaded.boards.map((board) => board.id), ["a", "b", "c"]);
    assert.equal(loaded.activeBoardId, "b");
    assert.equal(loadGuestBoards(), null, "accounts never touch the guest key");
  });

  it("guest restore never calls the remote and reports reopen failures", async () => {
    const calls: string[] = [];
    const guestResult = await persistBoardRestore(
      { user: null, boards: [seedBoard("a"), seedBoard("b")], activeBoardId: "b" },
      seedBoard("b", { remoteId: "r-b" }),
      async (remoteId) => {
        calls.push(String(remoteId));
        return true;
      },
    );
    assert.equal(guestResult, true, "guests have no remote color to lose");
    assert.deepEqual(calls, []);
    assert.ok(loadGuestBoards(), "guest snapshot rewritten");

    await assert.doesNotReject(
      persistBoardRestore(
        { user: { id: "u1" }, boards: [seedBoard("a")], activeBoardId: "a" },
        seedBoard("b", { remoteId: "r-b" }),
        async () => {
          throw new Error("offline");
        },
      ),
    );
  });

  it("restore resolves false when the reopen dropped the color or failed, so the caller re-dirties the board", async () => {
    const restored = seedBoard("b", { remoteId: "r-b", repertoireColor: "white" });
    const state = { user: { id: "u1" }, boards: [seedBoard("a"), restored], activeBoardId: "b" };

    assert.equal(
      await persistBoardRestore(state, restored, async () => false),
      false,
      "fallback without the color is reported",
    );
    assert.equal(
      await persistBoardRestore(state, restored, async () => {
        throw new Error("offline");
      }),
      false,
      "a failed reopen is reported, not thrown",
    );
    assert.equal(
      await persistBoardRestore(
        { user: { id: "u1" }, boards: [seedBoard("a")], activeBoardId: "a" },
        seedBoard("session-only"),
        async () => false,
      ),
      true,
      "a session-only board has no remote color to lose",
    );
  });

  it("a failing local write resolves false with a warning, never an unhandled rejection", async () => {
    const warnings: unknown[][] = [];
    const originalWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      warnings.push(args);
    };
    // A circular header value makes the snapshot serialization throw inside
    // saveGuestBoards — the local write failure the caller must survive.
    const circularHeaders: Record<string, unknown> = { White: "Alice" };
    circularHeaders.Self = circularHeaders;
    const broken = {
      ...seedBoard("a"),
      headers: circularHeaders as BoardSession["headers"],
    };
    try {
      const result = await persistBoardRestore(
        { user: null, boards: [broken], activeBoardId: "a" },
        seedBoard("b"),
      );
      assert.equal(result, false, "treated as not restored so the caller re-dirties the board");
    } finally {
      console.warn = originalWarn;
    }
    assert.equal(warnings.length, 1, "the failure is logged, not swallowed");
    assert.match(String(warnings[0][0]), /SIG-1751/);
  });
});
