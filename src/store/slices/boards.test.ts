import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { exportPgn, importPgn } from "../../chess/pgn.ts";
import { createEmptyTree, getNodeAt, playMove } from "../../chess/tree.ts";
import { useStudioStore } from "../studio-store.ts";
import { withBoardMarkedDirty } from "./boards.ts";
import { emptyBoard } from "./board-helpers.ts";
import type { BoardSession } from "./types.ts";

const MOVE_E4 = { san: "e4", uci: "e2e4", fen: "fen-e4", from: "e2", to: "e4" };
const MOVE_D4 = { san: "d4", uci: "d2d4", fen: "fen-d4", from: "d2", to: "d4" };
const MOVE_E5 = { san: "e5", uci: "e7e5", fen: "fen-e5", from: "e7", to: "e5" };

describe("engine line evaluation comments", () => {
  function seed(pgn: string) {
    const { tree, headers } = importPgn(pgn);
    const board = { ...emptyBoard("Engine", "engine-board"), tree, headers, dirty: false };
    useStudioStore.setState({ boards: [board], activeBoardId: board.id, training: false });
    return useStudioStore.getState();
  }

  it("comments the last legal move of a variation and round-trips it through PGN", () => {
    const state = seed("1. d4 *");
    state.insertEngineLines(state.fen(), [{ pvUci: ["e2e4", "e7e5", "e2e3"], evalLabel: "-0.05" }]);

    const { tree, headers } = state.active();
    assert.equal(getNodeAt(tree, [1])?.comment, undefined);
    assert.equal(getNodeAt(tree, [1, 0])?.comment, "-0.05");
    const pgn = exportPgn(tree, headers);
    assert.match(pgn, /\(1\. e4 e5 \{-0\.05\}\)/u);
    assert.equal(getNodeAt(importPgn(pgn).tree, [1, 0])?.comment, "-0.05");
  });

  it("adds a comment to an existing line and marks the board dirty", () => {
    const state = seed("1. e4 e5 *");
    state.insertEngineLines(state.fen(), [{ pvUci: ["e2e4", "e7e5"], evalLabel: "+1.20" }]);

    assert.equal(getNodeAt(state.active().tree, [0, 0])?.comment, "+1.20");
    assert.equal(state.active().dirty, true);
    assert.equal(useStudioStore.getState().statusMessage, "Inserted 1 line.");
  });

  it("keeps an existing tip comment and reports that the line is already in notation", () => {
    const state = seed("1. e4 e5 {Existing comment} *");
    const tree = state.active().tree;
    state.insertEngineLines(state.fen(), [{ pvUci: ["e2e4", "e7e5"], evalLabel: "-0.05" }]);

    assert.equal(getNodeAt(state.active().tree, [0, 0])?.comment, "Existing comment");
    assert.equal(state.active().tree, tree);
    assert.equal(state.active().dirty, false);
    assert.equal(useStudioStore.getState().statusMessage, "Already in notation.");
  });

  it("accepts unlabeled lines from Game Review and Retry without adding comments", () => {
    const state = seed("*");
    state.insertEngineLines(state.fen(), [["e2e4", "e7e5"]]);

    const tip = getNodeAt(state.active().tree, [0, 0]);
    assert.equal(tip?.uci, "e7e5");
    assert.equal(tip.comment, undefined);
  });

  it("comments each line's tip with its own evaluation", () => {
    const state = seed("*");
    state.insertEngineLines(state.fen(), [
      { pvUci: ["e2e4", "e7e5"], evalLabel: "M3" },
      { pvUci: ["e2e4", "c7c5"], evalLabel: "-M2" },
    ]);

    assert.equal(getNodeAt(state.active().tree, [0, 0])?.comment, "M3");
    assert.equal(getNodeAt(state.active().tree, [0, 1])?.comment, "-M2");
    assert.equal(useStudioStore.getState().statusMessage, "Inserted 2 lines.");
  });
});

// Regression coverage for SIG-916: the debounced auto-save in StudioShell
// persists every board with dirty: true, not just the active board. These
// tests pin the store-level semantics the fixed handler relies on — the dirty
// selection never depends on active(), and markSaved resolves boards
// independently by id. node --test runs each file in its own process, so no
// store stub can leak into other suites.
function seedBoards(options: { aDirty: boolean; bDirty: boolean; activeId: string }): void {
  const a = { ...emptyBoard("A", "board-a"), dirty: options.aDirty };
  const b = { ...emptyBoard("B", "board-b"), dirty: options.bDirty };
  useStudioStore.setState({ boards: [a, b], activeBoardId: options.activeId });
}

describe("SIG-1186 cursor navigation marks dirty", () => {
  it("marks the board dirty on back/forward/goPath/start/end/skip", () => {
    const clean = { ...emptyBoard("Nav", "board-nav"), dirty: false };
    useStudioStore.setState({ boards: [clean], activeBoardId: "board-nav" });
    const state = useStudioStore.getState();
    state.makeUciMove("e2", "e4");
    state.makeUciMove("e7", "e5");
    useStudioStore.getState().markSaved("board-nav", "remote-nav");

    useStudioStore.getState().back();
    assert.equal(useStudioStore.getState().active().dirty, true, "back() marks dirty");
    useStudioStore.getState().markSaved("board-nav", "remote-nav");

    useStudioStore.getState().forward();
    assert.equal(useStudioStore.getState().active().dirty, true, "forward() marks dirty");
    useStudioStore.getState().markSaved("board-nav", "remote-nav");

    const endPath = useStudioStore.getState().active().path;
    useStudioStore.getState().toStart();
    assert.equal(useStudioStore.getState().active().dirty, true, "toStart() marks dirty");
    useStudioStore.getState().markSaved("board-nav", "remote-nav");

    useStudioStore.getState().toEnd();
    assert.equal(useStudioStore.getState().active().dirty, true, "toEnd() marks dirty");
    useStudioStore.getState().markSaved("board-nav", "remote-nav");

    useStudioStore.getState().goPath(endPath.slice(0, 1));
    assert.equal(useStudioStore.getState().active().dirty, true, "goPath() marks dirty");
    useStudioStore.getState().markSaved("board-nav", "remote-nav");

    useStudioStore.getState().skipForward();
    assert.equal(useStudioStore.getState().active().dirty, true, "skipForward() marks dirty");
  });
});

describe("SIG-916 multi-dirty auto-save", () => {
  it("resolves every dirty board independently of the active board", () => {
    seedBoards({ aDirty: true, bDirty: true, activeId: "board-b" });

    const state = useStudioStore.getState();
    assert.deepEqual(
      state.boards.filter((b) => b.dirty).map((b) => b.id),
      ["board-a", "board-b"],
    );

    state.markSaved("board-a", "remote-a");
    state.markSaved("board-b", "remote-b");

    const next = useStudioStore.getState();
    assert.deepEqual(
      next.boards.map((b) => ({ id: b.id, dirty: b.dirty, remoteId: b.remoteId })),
      [
        { id: "board-a", dirty: false, remoteId: "remote-a" },
        { id: "board-b", dirty: false, remoteId: "remote-b" },
      ],
    );
  });

  it("keeps the non-active dirty board visible after a tab switch (the exact bug)", () => {
    // Edit Board A, switch to Board B before the debounce fires: the old
    // active()-only handler saved B (clean, a no-op) and stranded A dirty.
    seedBoards({ aDirty: true, bDirty: false, activeId: "board-a" });
    useStudioStore.getState().setActiveBoard("board-b");

    const state = useStudioStore.getState();
    assert.equal(state.active().id, "board-b");
    assert.deepEqual(
      state.boards.filter((b) => b.dirty).map((b) => b.id),
      ["board-a"],
      "switching tabs must not hide the still-dirty board from the auto-save selection",
    );
  });

  it("markSaved on one board leaves the other board dirty", () => {
    seedBoards({ aDirty: true, bDirty: true, activeId: "board-b" });

    useStudioStore.getState().markSaved("board-b", "remote-b");

    const state = useStudioStore.getState();
    const a = state.boards.find((b) => b.id === "board-a");
    const b = state.boards.find((b) => b.id === "board-b");
    assert.equal(a?.dirty, true, "saving B must not clear A");
    assert.equal(b?.dirty, false);
    assert.equal(b?.remoteId, "remote-b");
  });

  it("surfaces per-board save failures through the status message", () => {
    // Covers the error path the auto-save loop uses; the Supabase failure
    // itself cannot be triggered without credentials.
    useStudioStore.getState().setStatus("Could not save board.");
    assert.equal(useStudioStore.getState().statusMessage, "Could not save board.");
    useStudioStore.getState().setStatus(null);
    assert.equal(useStudioStore.getState().statusMessage, null);
  });
});

// SIG-1187: Forward opens a continuation chooser at branching positions.
function seedBranchBoard(id = "board-branch"): BoardSession {
  let tree = createEmptyTree();
  let path: number[] = [];
  ({ tree, path } = playMove(tree, path, MOVE_E4));
  ({ tree } = playMove(tree, [], MOVE_D4));
  const board: BoardSession = {
    ...emptyBoard("Branch", id),
    tree,
    path: [],
  };
  void path;
  useStudioStore.setState({
    boards: [board],
    activeBoardId: board.id,
    variationChoice: null,
  });
  return board;
}

describe("SIG-1187 forward continuation chooser", () => {
  it("opens the choice without moving at 2+ children; a second forward() is a no-op", () => {
    seedBranchBoard();

    useStudioStore.getState().forward();

    let state = useStudioStore.getState();
    assert.deepEqual(state.active().path, []);
    assert.deepEqual(state.variationChoice, {
      boardId: "board-branch",
      path: [],
    });

    state.forward();
    state = useStudioStore.getState();
    assert.deepEqual(state.active().path, []);
    assert.deepEqual(state.variationChoice, {
      boardId: "board-branch",
      path: [],
    });
  });

  it("advances automatically with one child and no-ops with none", () => {
    // Linear board: e4 then e5 only, cursor at the root.
    let tree = createEmptyTree();
    let path: number[] = [];
    ({ tree, path } = playMove(tree, path, MOVE_E4));
    ({ tree } = playMove(tree, path, MOVE_E5));
    useStudioStore.setState({
      boards: [
        {
          ...emptyBoard("Linear", "board-linear"),
          tree,
          path: [],
        },
      ],
      activeBoardId: "board-linear",
      variationChoice: null,
    });

    useStudioStore.getState().forward();
    let state = useStudioStore.getState();
    assert.deepEqual(state.active().path, [0], "one child advances with no chooser");
    assert.equal(state.variationChoice, null);

    // Cursor at the leaf: forward is a no-op.
    useStudioStore.getState().forward();
    useStudioStore.getState().forward();
    state = useStudioStore.getState();
    assert.deepEqual(state.active().path, [0, 0]);
    assert.equal(state.variationChoice, null);
    state.forward();
    state = useStudioStore.getState();
    assert.deepEqual(state.active().path, [0, 0], "leaf forward is a no-op");
    assert.equal(state.variationChoice, null);
  });

  it("chooseVariation moves to the chosen child and clears the choice", () => {
    seedBranchBoard();
    useStudioStore.getState().forward();

    useStudioStore.getState().chooseVariation(1);

    const state = useStudioStore.getState();
    assert.deepEqual(state.active().path, [1]);
    assert.equal(state.variationChoice, null);
  });

  it("cancel leaves the path and clears the choice", () => {
    seedBranchBoard();
    useStudioStore.getState().forward();

    useStudioStore.getState().cancelVariationChoice();

    const state = useStudioStore.getState();
    assert.deepEqual(state.active().path, []);
    assert.equal(state.variationChoice, null);
  });

  it("clears a stale choice without moving on board/path mismatch or bad index", () => {
    seedBranchBoard();
    useStudioStore.getState().forward();

    // Simulate a mid-flight swap: cursor moved elsewhere, choice still set.
    useStudioStore.setState({
      boards: useStudioStore
        .getState()
        .boards.map((board) =>
          board.id === "board-branch" ? { ...board, path: [0] } : board,
        ),
    });
    useStudioStore.getState().chooseVariation(1);
    let state = useStudioStore.getState();
    assert.deepEqual(state.active().path, [0], "stale choice must not move");
    assert.equal(state.variationChoice, null);

    // Bad index clears without moving.
    useStudioStore.setState({ variationChoice: { boardId: "board-branch", path: [] } });
    useStudioStore.getState().chooseVariation(9);
    state = useStudioStore.getState();
    assert.deepEqual(state.active().path, [0]);
    assert.equal(state.variationChoice, null);
  });

  it("clears the choice on board switch, new/clone/close board, and goPath", () => {
    seedBranchBoard();
    const other = { ...emptyBoard("Other", "board-other"), dirty: false };
    useStudioStore.setState({
      boards: [useStudioStore.getState().active(), other],
      activeBoardId: "board-branch",
      variationChoice: { boardId: "board-branch", path: [] as number[] },
    });

    useStudioStore.getState().setActiveBoard("board-other");
    assert.equal(useStudioStore.getState().variationChoice, null);

    useStudioStore.setState({ variationChoice: { boardId: "board-other", path: [] } });
    useStudioStore.getState().goPath([]);
    assert.equal(useStudioStore.getState().variationChoice, null);

    useStudioStore.setState({ variationChoice: { boardId: "board-other", path: [] } });
    useStudioStore.getState().newBoard();
    assert.equal(useStudioStore.getState().variationChoice, null);

    useStudioStore.setState({ variationChoice: { boardId: "board-other", path: [] } });
    useStudioStore.getState().cloneBoard();
    assert.equal(useStudioStore.getState().variationChoice, null);

    useStudioStore.setState({ variationChoice: { boardId: "board-other", path: [] } });
    useStudioStore.getState().closeBoard();
    assert.equal(useStudioStore.getState().variationChoice, null);
  });

  it("clears a pending choice on any cursor move so Forward re-evaluates", () => {
    seedBranchBoard();
    // Root [ ] has two children (e4/d4); path [0] is the branch point's child.
    useStudioStore.setState({
      boards: useStudioStore
        .getState()
        .boards.map((board) =>
          board.id === "board-branch" ? { ...board, path: [0] } : board,
        ),
      variationChoice: { boardId: "board-branch", path: [0] },
    });

    useStudioStore.getState().back();
    const state = useStudioStore.getState();
    assert.deepEqual(state.active().path, []);
    assert.equal(state.variationChoice, null, "back() must drop the pending chooser");

    // Re-open at the root branch (two children), then step away again.
    state.forward();
    assert.notEqual(useStudioStore.getState().variationChoice, null);
    useStudioStore.getState().back();
    assert.equal(useStudioStore.getState().variationChoice, null);

    for (const action of ["toStart", "toEnd", "skipForward"] as const) {
      useStudioStore.setState({
        boards: useStudioStore
          .getState()
          .boards.map((board) =>
            board.id === "board-branch" ? { ...board, path: [] } : board,
          ),
        variationChoice: { boardId: "board-branch", path: [] },
      });
      useStudioStore.getState()[action]();
      assert.equal(
        useStudioStore.getState().variationChoice,
        null,
        `${action}() must drop the pending chooser`,
      );
    }

    // Forward must work again after the cursor moves away: from the root it
    // re-opens the chooser instead of no-op'ing on the stale choice.
    useStudioStore.setState({
      boards: useStudioStore
        .getState()
        .boards.map((board) =>
          board.id === "board-branch" ? { ...board, path: [] } : board,
        ),
      variationChoice: null,
    });
    useStudioStore.getState().forward();
    assert.notEqual(
      useStudioStore.getState().variationChoice,
      null,
      "forward() must re-open the chooser once the stale choice is gone",
    );
  });
});

// SIG-1751: closing a board with moves or comments offers an undo that
// restores the session exactly (tree, path, headers, remote id, dirty flag,
// list position, active board); empty boards close without one.
describe("SIG-1751 close-board undo", () => {
  function boardWithMoves(title: string, id: string, remoteId: string | null = null): BoardSession {
    let tree = createEmptyTree();
    let path: number[] = [];
    ({ tree, path } = playMove(tree, path, MOVE_E4));
    ({ tree } = playMove(tree, path, MOVE_E5));
    return {
      ...emptyBoard(title, id),
      remoteId,
      tree,
      path: [0, 0],
      headers: { White: "Alice", Black: "Bob", Result: "*" },
      dirty: false,
    };
  }

  function seed(boards: BoardSession[], activeBoardId: string): void {
    useStudioStore.setState({
      boards,
      activeBoardId,
      user: null,
      training: false,
      pendingCloseUndo: null,
      pendingCutUndo: null,
    });
  }

  it("undo restores an active board with moves exactly, at its index", () => {
    const first = emptyBoard("First", "b1");
    const target = boardWithMoves("Target", "b2", "remote-b2");
    const third = emptyBoard("Third", "b3");
    seed([first, target, third], "b2");

    useStudioStore.getState().closeBoard("b2");
    let state = useStudioStore.getState();
    assert.deepEqual(state.boards.map((b) => b.id), ["b1", "b3"]);
    assert.equal(state.activeBoardId, "b1", "neighbor focus as before");
    assert.equal(state.pendingCloseUndo?.board.id, "b2");
    assert.equal(state.pendingCloseUndo?.index, 1);
    assert.equal(state.pendingCloseUndo?.wasActive, true);

    state.undoCloseBoard();
    state = useStudioStore.getState();
    assert.deepEqual(state.boards.map((b) => b.id), ["b1", "b2", "b3"], "list position restored");
    assert.equal(state.activeBoardId, "b2", "the closed active board is active again");
    assert.equal(state.pendingCloseUndo, null);
    const restored = state.boards[1];
    assert.equal(restored.tree, target.tree, "tree restored");
    assert.deepEqual(restored.path, [0, 0], "cursor path restored");
    assert.deepEqual(restored.headers, target.headers, "headers restored");
    assert.equal(restored.remoteId, "remote-b2", "remote id / sync identity restored");
    assert.equal(restored.dirty, false, "dirty flag restored");
  });

  it("undo of a background close restores the board without stealing the active id", () => {
    const active = emptyBoard("Active", "b1");
    const target = boardWithMoves("Target", "b2");
    seed([active, target], "b1");

    useStudioStore.getState().closeBoard("b2");
    assert.equal(useStudioStore.getState().pendingCloseUndo?.wasActive, false);

    useStudioStore.getState().undoCloseBoard();
    const state = useStudioStore.getState();
    assert.deepEqual(state.boards.map((b) => b.id), ["b1", "b2"]);
    assert.equal(state.activeBoardId, "b1", "active board is untouched");
  });

  it("undoing the last board's close drops the reseeded replacement", () => {
    const target = boardWithMoves("Only", "b1");
    seed([target], "b1");

    useStudioStore.getState().closeBoard("b1");
    let state = useStudioStore.getState();
    assert.equal(state.boards.length, 1);
    assert.notEqual(state.boards[0].id, "b1", "close reseeds a fresh empty board");
    assert.equal(state.pendingCloseUndo?.reseededBoardId, state.boards[0].id);

    state.undoCloseBoard();
    state = useStudioStore.getState();
    assert.deepEqual(state.boards.map((b) => b.id), ["b1"], "replacement removed, original back");
    assert.equal(state.activeBoardId, "b1");
    assert.equal(state.boards[0].tree, target.tree);
  });

  it("an empty board closes without an undo and undo is a no-op", () => {
    const empty = emptyBoard("Empty", "b1");
    const other = emptyBoard("Other", "b2");
    seed([empty, other], "b1");

    useStudioStore.getState().closeBoard("b1");
    const state = useStudioStore.getState();
    assert.deepEqual(state.boards.map((b) => b.id), ["b2"]);
    assert.equal(state.pendingCloseUndo, null, "no toast for an empty board");

    state.undoCloseBoard();
    assert.deepEqual(useStudioStore.getState().boards.map((b) => b.id), ["b2"]);
  });

  it("a comment-only board (root comment, no moves) still offers undo", () => {
    const commented = { ...emptyBoard("Commented", "b1"), tree: { ...createEmptyTree(), startComment: "note" } };
    const other = emptyBoard("Other", "b2");
    seed([commented, other], "b1");

    useStudioStore.getState().closeBoard("b1");
    assert.ok(useStudioStore.getState().pendingCloseUndo, "root comment counts as content");

    useStudioStore.getState().undoCloseBoard();
    const restored = useStudioStore.getState().boards.find((b) => b.id === "b1");
    assert.equal(restored?.tree.startComment, "note");
  });

  it("dismissing finalizes the close: the board stays closed and undo does nothing", () => {
    const target = boardWithMoves("Target", "b1");
    const other = emptyBoard("Other", "b2");
    seed([target, other], "b1");

    useStudioStore.getState().closeBoard("b1");
    useStudioStore.getState().dismissCloseUndo();
    const state = useStudioStore.getState();
    assert.equal(state.pendingCloseUndo, null);
    assert.deepEqual(state.boards.map((b) => b.id), ["b2"]);

    state.undoCloseBoard();
    assert.deepEqual(useStudioStore.getState().boards.map((b) => b.id), ["b2"]);
  });

  it("a newer close supersedes the previous pending undo", () => {
    const first = boardWithMoves("First", "b1");
    const second = boardWithMoves("Second", "b2");
    const third = emptyBoard("Third", "b3");
    seed([first, second, third], "b3");

    useStudioStore.getState().closeBoard("b1");
    assert.equal(useStudioStore.getState().pendingCloseUndo?.board.id, "b1");

    useStudioStore.getState().closeBoard("b2");
    assert.equal(useStudioStore.getState().pendingCloseUndo?.board.id, "b2", "latest close wins");

    useStudioStore.getState().closeBoard("b3");
    assert.equal(useStudioStore.getState().pendingCloseUndo, null, "an empty close clears the offer");
    assert.equal(useStudioStore.getState().boards.length, 1, "only the reseeded board remains");
  });

  it("withBoardMarkedDirty re-dirties only the restored board (reopen fallback)", () => {
    const restored = { ...emptyBoard("Restored", "b1"), dirty: false };
    const other = { ...emptyBoard("Other", "b2"), dirty: false };
    const boards = [restored, other];

    const marked = withBoardMarkedDirty(boards, "b1");
    assert.equal(marked[0].dirty, true, "the restored board is re-dirtied for the next autosave");
    assert.equal(marked[0].id, "b1");
    assert.equal(marked[1], other, "other boards keep their identity");
    assert.equal(restored.dirty, false, "the input board is not mutated");

    const alreadyDirty = [{ ...restored, dirty: true }, other];
    assert.equal(withBoardMarkedDirty(alreadyDirty, "b1")[0], alreadyDirty[0], "already dirty stays put");
    assert.deepEqual(withBoardMarkedDirty(boards, "missing"), boards, "unknown id is a no-op");
  });
});
