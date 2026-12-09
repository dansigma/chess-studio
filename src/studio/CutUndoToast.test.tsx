// SIG-1384: the Desfazer toast for destructive cuts — label per locale, the
// 5s window, Escape dismissal and the undo button restoring the line.
import assert from "node:assert/strict";
import { after, afterEach, before, mock, test } from "node:test";
import { setupDom, teardownDom } from "../test-utils/dom.ts";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { emptyBoard } from "@/src/store/slices/board-helpers";
import { DEFAULT_SETTINGS } from "@/src/store/slices/settings";
import { useStudioStore } from "@/src/store/studio-store";
import type { SiteLocale } from "@/src/i18n/locale.ts";
import { getNodeAt } from "@/src/chess/tree";
import { CLOSE_UNDO_MS, CUT_UNDO_MS, CutUndoToast } from "./CutUndoToast";

before(() => setupDom());
afterEach(() => {
  cleanup();
  mock.timers.reset();
});
after(() => teardownDom());

/** Puts the store on a board whose e4 cut away the e5/Nf3 continuation. */
function seedCut(locale: SiteLocale): void {
  const board = emptyBoard("Cut toast", "board-cut-toast");
  useStudioStore.setState({
    boards: [board],
    activeBoardId: board.id,
    settings: { ...DEFAULT_SETTINGS, locale },
    pendingCutUndo: null,
  });
  const store = () => useStudioStore.getState();
  store().openListedGame({
    title: "Cut toast",
    moves: "e4 e5 Nf3",
    openInNewBoard: true,
  });
  store().goPath([0]);
  store().pruneAfter();
  assert.ok(store().pendingCutUndo, "seed: the cut left an undo entry");
}

test("the toast names Desfazer in PT and Undo in EN, and undoes the cut", () => {
  seedCut("pt-br");
  render(<CutUndoToast />);

  assert.ok(screen.getByText("Lances removidos"));
  assert.ok(screen.getByRole("button", { name: "Desfazer" }));

  fireEvent.click(screen.getByRole("button", { name: "Desfazer" }));

  const board = useStudioStore.getState().active();
  assert.equal(getNodeAt(board.tree, [0])?.children.length, 1, "the cut line is back");
  assert.equal(useStudioStore.getState().pendingCutUndo, null);

  cleanup();
  seedCut("en");
  render(<CutUndoToast />);
  assert.ok(screen.getByRole("button", { name: "Undo" }));
});

test("the toast dismisses itself after five seconds", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  seedCut("pt-br");
  render(<CutUndoToast />);

  act(() => {
    mock.timers.tick(CUT_UNDO_MS - 1);
  });
  assert.ok(screen.getByRole("button", { name: "Desfazer" }), "still offered just before 5s");

  act(() => {
    mock.timers.tick(1);
  });
  assert.equal(screen.queryByRole("button", { name: "Desfazer" }), null, "gone at 5s");
  assert.equal(useStudioStore.getState().pendingCutUndo, null);
});

test("Escape dismisses the toast without restoring anything", () => {
  seedCut("pt-br");
  render(<CutUndoToast />);
  const cutTree = useStudioStore.getState().active().tree;

  act(() => {
    fireEvent.keyDown(window, { key: "Escape" });
  });

  assert.equal(useStudioStore.getState().pendingCutUndo, null);
  assert.equal(useStudioStore.getState().active().tree, cutTree, "dismiss is not undo");
  assert.equal(screen.queryByRole("button", { name: "Desfazer" }), null);
});

/** Puts the store on a board with moves, then closes it (SIG-1751). */
function seedClose(locale: SiteLocale): string {
  const keep = emptyBoard("Keep", "board-keep-toast");
  const seedBoard = emptyBoard("Seed", "board-seed-toast");
  useStudioStore.setState({
    boards: [keep, seedBoard],
    activeBoardId: seedBoard.id,
    settings: { ...DEFAULT_SETTINGS, locale },
    pendingCutUndo: null,
    pendingCloseUndo: null,
  });
  const store = () => useStudioStore.getState();
  store().openListedGame({ title: "Close toast", moves: "e4 e5", openInNewBoard: true });
  const closedId = store().activeBoardId;
  store().closeBoard(closedId);
  assert.ok(store().pendingCloseUndo, "seed: the close left an undo entry");
  return closedId;
}

test("SIG-1751: the close toast names Desfazer in PT and Undo in EN; without a dock the click leaves the store untouched", () => {
  // No dock is registered in this file: undoCloseBoardAndPanel must not
  // mutate the store without one (the dock test file covers the restore).
  const closedId = seedClose("pt-br");
  render(<CutUndoToast />);

  assert.ok(screen.getByText("Tabuleiro fechado"));
  assert.ok(screen.getByRole("button", { name: "Desfazer" }));

  fireEvent.click(screen.getByRole("button", { name: "Desfazer" }));

  const state = useStudioStore.getState();
  assert.equal(state.pendingCloseUndo?.board.id, closedId, "the undo offer survives a dock-less click");
  assert.ok(!state.boards.some((board) => board.id === closedId), "the board stays closed without a dock");

  cleanup();
  seedClose("en");
  render(<CutUndoToast />);
  assert.ok(screen.getByText("Board closed"));
  assert.ok(screen.getByRole("button", { name: "Undo" }));
});

test("SIG-1751: cut and close toasts each announce on their own live region", () => {
  seedClose("pt-br");
  const store = () => useStudioStore.getState();
  store().openListedGame({ title: "Cut too", moves: "e4 e5 Nf3", openInNewBoard: true });
  store().goPath([0]);
  store().pruneAfter();
  assert.ok(store().pendingCutUndo, "seed: the cut left an undo entry");
  assert.ok(store().pendingCloseUndo, "seed: the close undo is still pending");

  render(<CutUndoToast />);

  assert.equal(screen.getAllByRole("status").length, 2, "one live region per toast");
  assert.ok(screen.getByText("Lances removidos"));
  assert.ok(screen.getByText("Tabuleiro fechado"));
});

test("SIG-1751: the close toast dismisses itself after five seconds", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  const closedId = seedClose("pt-br");
  render(<CutUndoToast />);

  act(() => {
    mock.timers.tick(CLOSE_UNDO_MS - 1);
  });
  assert.ok(screen.getByRole("button", { name: "Desfazer" }), "still offered just before 5s");

  act(() => {
    mock.timers.tick(1);
  });
  assert.equal(screen.queryByRole("button", { name: "Desfazer" }), null, "gone at 5s");
  assert.equal(useStudioStore.getState().pendingCloseUndo, null);
  assert.ok(
    !useStudioStore.getState().boards.some((board) => board.id === closedId),
    "expiry finalizes the close",
  );
});

test("SIG-1751: Escape dismisses the close toast without restoring the board", () => {
  const closedId = seedClose("pt-br");
  render(<CutUndoToast />);

  act(() => {
    fireEvent.keyDown(window, { key: "Escape" });
  });

  assert.equal(useStudioStore.getState().pendingCloseUndo, null);
  assert.ok(!useStudioStore.getState().boards.some((board) => board.id === closedId));
  assert.equal(screen.queryByRole("button", { name: "Desfazer" }), null);
});

test("SIG-1751: closing an empty board shows no toast", () => {
  const board = emptyBoard("Empty", "board-empty-toast");
  useStudioStore.setState({
    boards: [board],
    activeBoardId: board.id,
    settings: { ...DEFAULT_SETTINGS, locale: "pt-br" },
    pendingCloseUndo: null,
  });
  useStudioStore.getState().closeBoard(board.id);
  assert.equal(useStudioStore.getState().pendingCloseUndo, null);

  render(<CutUndoToast />);
  assert.equal(screen.queryByText("Tabuleiro fechado"), null);
  assert.equal(screen.queryByRole("button", { name: "Desfazer" }), null);
});

test("a newer edit hides the toast before its timer fires", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  seedCut("pt-br");
  render(<CutUndoToast />);

  act(() => {
    useStudioStore.getState().setMoveComment("later");
  });

  assert.equal(screen.queryByRole("button", { name: "Desfazer" }), null);
  assert.equal(useStudioStore.getState().pendingCutUndo, null);
});
