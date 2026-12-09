import { after, afterEach, before, test } from "node:test";
import assert from "node:assert/strict";
import { setupDom, teardownDom } from "../test-utils/dom.ts";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { SetupBoardPanel } from "./SetupBoardPanel";
import { useStudioStore } from "@/src/store/studio-store";
import { emptyBoard } from "@/src/store/slices/board-helpers";
import { DEFAULT_SETTINGS } from "@/src/store/slices/settings";
import { createEmptyTree, START_FEN } from "@/src/chess/tree";
import type { SiteLocale } from "@/src/i18n/locale";

before(() => setupDom());
after(() => teardownDom());
afterEach(() => cleanup());

const EMPTY_FEN = "8/8/8/8/8/8/8/8 w - - 0 1";

/** SIG-1748: mount the real setup panel on a board seeded at `startFen`. */
function seed(locale: SiteLocale, startFen = START_FEN) {
  const board = { ...emptyBoard("Setup test", "setup-test-board"), tree: createEmptyTree(startFen) };
  useStudioStore.setState({
    boards: [board],
    activeBoardId: board.id,
    setupMode: true,
    settings: { ...DEFAULT_SETTINGS, locale },
  });
  render(<SetupBoardPanel />);
}

const fenInput = () => screen.getByLabelText("Paste a FEN") as HTMLInputElement;
const apply = () => screen.getByRole("button", { name: "Apply" }) as HTMLButtonElement;
const typeFen = (fen: string) => {
  fireEvent.change(fenInput(), { target: { value: fen } });
  fireEvent.keyDown(fenInput(), { key: "Enter" });
};
const castling = (label: string) => screen.getByLabelText(label) as HTMLInputElement;

test("SIG-1748: castling checkboxes are shown and update the FEN field", () => {
  seed("en");
  assert.equal(fenInput().value, START_FEN);
  for (const label of ["White O-O", "White O-O-O", "Black O-O", "Black O-O-O"]) {
    assert.equal(castling(label).checked, true, label);
    assert.equal(castling(label).disabled, false, label);
  }
  fireEvent.click(castling("White O-O"));
  assert.equal(fenInput().value.split(" ")[2], "Qkq");
  fireEvent.click(castling("Black O-O-O"));
  assert.equal(fenInput().value.split(" ")[2], "Qk");
  // Toggling back on restores the right in canonical KQkq order.
  fireEvent.click(castling("White O-O"));
  assert.equal(fenInput().value.split(" ")[2], "KQk");
});

test("SIG-1748: typed FEN drives castling availability (rights without rook/king are dropped)", () => {
  seed("en");
  typeFen("4k3/8/8/8/8/8/8/4K3 w KQkq - 0 1");
  assert.equal(fenInput().value, "4k3/8/8/8/8/8/8/4K3 w - - 0 1");
  for (const label of ["White O-O", "White O-O-O", "Black O-O", "Black O-O-O"]) {
    assert.equal(castling(label).checked, false, label);
    assert.equal(castling(label).disabled, true, label);
  }
  typeFen("r3k2r/8/8/8/8/8/8/R3K2R b k - 0 1");
  assert.equal(castling("Black O-O").checked, true);
  assert.equal(castling("White O-O").checked, false);
  assert.equal(castling("White O-O").disabled, false);
  assert.equal(screen.getByRole("button", { name: "Black to play" }).textContent?.includes("Black"), true);
});

test("SIG-1748: en passant selector offers only candidates and syncs with the FEN both ways", () => {
  seed("en");
  typeFen("4k3/8/8/3pP3/8/8/8/4K3 w - - 0 1");
  const select = screen.getByLabelText("En passant") as HTMLSelectElement;
  assert.equal(select.disabled, false);
  assert.deepEqual([...select.options].map((option) => option.value), ["-", "d6"]);
  fireEvent.change(select, { target: { value: "d6" } });
  assert.equal(fenInput().value.split(" ")[3], "d6");

  // FEN -> selector: a pasted target square is selected; an implausible one normalizes away.
  typeFen("4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1");
  assert.equal((screen.getByLabelText("En passant") as HTMLSelectElement).value, "d6");
  typeFen("4k3/8/8/3pP3/8/8/8/4K3 w - e6 0 1");
  assert.equal(fenInput().value.split(" ")[3], "-");
  assert.equal((screen.getByLabelText("En passant") as HTMLSelectElement).value, "-");

  // No candidate pawn pattern: selector disabled with only "None".
  typeFen(START_FEN);
  const startSelect = screen.getByLabelText("En passant") as HTMLSelectElement;
  assert.equal(startSelect.disabled, true);
  assert.deepEqual([...startSelect.options].map((option) => option.value), ["-"]);
});

test("SIG-1748: side-to-move button toggles without editing the FEN by hand", () => {
  seed("en");
  fireEvent.click(screen.getByRole("button", { name: "White to play" }));
  assert.equal(fenInput().value.split(" ")[1], "b");
  fireEvent.click(screen.getByRole("button", { name: "Black to play" }));
  assert.equal(fenInput().value.split(" ")[1], "w");
  assert.equal(fenInput().value, START_FEN);
});

test("SIG-1748: empty board shows existing validation error; start position recovers", () => {
  seed("en");
  fireEvent.click(screen.getByRole("button", { name: "Empty board" }));
  assert.equal(fenInput().value, EMPTY_FEN);
  assert.equal(apply().disabled, true);
  assert.ok(screen.getByRole("alert").textContent?.includes("missing white king"));

  fireEvent.click(screen.getByRole("button", { name: "Starting position" }));
  assert.equal(fenInput().value, START_FEN);
  assert.equal(apply().disabled, false);
  assert.equal(screen.queryByRole("alert"), null);
  assert.equal(castling("White O-O").checked, true);
});

test("SIG-1748: Apply persists control edits (castling) to the board", () => {
  seed("en");
  fireEvent.click(castling("White O-O"));
  fireEvent.click(apply());
  const board = useStudioStore.getState().boards[0];
  assert.equal(board.tree.startFen, "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w Qkq - 0 1");
  assert.equal(useStudioStore.getState().setupMode, false);
});

test("SIG-1748: pt-BR labels for the preset buttons (default locale catalog)", () => {
  seed("pt-br");
  assert.equal(screen.getByLabelText("Cole um FEN"), document.querySelector("input[aria-label='Cole um FEN']"));
  fireEvent.click(screen.getByRole("button", { name: "Tabuleiro vazio" }));
  const fen = screen.getByLabelText("Cole um FEN") as HTMLInputElement;
  assert.equal(fen.value, EMPTY_FEN);
  fireEvent.click(screen.getByRole("button", { name: "Posição inicial" }));
  assert.equal(fen.value, START_FEN);
  assert.equal((screen.getByLabelText("Brancas O-O") as HTMLInputElement).checked, true);
});
