import assert from "node:assert/strict";
import { after, before, beforeEach, mock, test } from "node:test";
import { setupDom, teardownDom } from "../test-utils/dom.ts";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Chess } from "chess.js";
import { usePreferencesStore } from "@/src/store/preferences-store";
import type { ChessDiagramAttrs } from "./ChessDiagramNode";

let latestOptions: {
  position?: string;
  canDragPiece?: (args: { piece: { pieceType: string } }) => boolean;
  onPieceDrop?: (args: { sourceSquare: string; targetSquare: string | null }) => boolean;
} = {};

const realChessboard = await import("react-chessboard");
mock.module("react-chessboard", {
  namedExports: {
    ...realChessboard,
    Chessboard: ({ options }: { options: typeof latestOptions }) => {
      latestOptions = options;
      return <div data-testid="mock-chessboard" data-position={options.position} />;
    },
  },
});

const { DiagramDialog, playDiagramMove } = await import("./DescriptionDialogs.tsx");

function fenAfter(...sans: string[]): string {
  const board = new Chess();
  for (const san of sans) {
    board.move(san);
  }
  return board.fen();
}

const START = fenAfter();
const AFTER_E4 = fenAfter("e4");
const AFTER_E4_C5 = fenAfter("e4", "c5");

before(() => setupDom());
after(async () => {
  await teardownDom();
});
beforeEach(() => {
  cleanup();
  latestOptions = {};
  usePreferencesStore.setState({ locale: "pt-br" });
});

function drop(from: string, to: string): boolean {
  let accepted = false;
  act(() => {
    accepted = latestOptions.onPieceDrop?.({ sourceSquare: from, targetSquare: to }) ?? false;
  });
  return accepted;
}

function fenInput(): HTMLInputElement {
  return screen.getByLabelText("Posição (FEN)") as HTMLInputElement;
}

test("playDiagramMove plays legal moves, promotes to a queen and rejects illegal ones", () => {
  assert.equal(playDiagramMove(START, "e2", "e4"), AFTER_E4);
  assert.equal(playDiagramMove(START, "e2", "e5"), null);
  assert.equal(playDiagramMove("8/4P3/8/8/8/8/8/k6K w - - 0 1", "e7", "e8"), "4Q3/8/8/8/8/8/8/k6K b - - 0 1");
});

test("moves played on the board update the FEN, undo steps back and the start position resets", () => {
  let inserted: ChessDiagramAttrs | null = null;
  render(<DiagramDialog onInsert={(attrs) => (inserted = attrs)} onClose={() => {}} />);

  assert.equal(latestOptions.canDragPiece?.({ piece: { pieceType: "wP" } }), true);
  assert.equal(drop("e2", "e4"), true);
  assert.equal(drop("c7", "c5"), true);
  assert.equal(fenInput().value, AFTER_E4_C5);
  assert.equal(screen.getByTestId("mock-chessboard").getAttribute("data-position"), AFTER_E4_C5);

  assert.equal(drop("e4", "e6"), false, "illegal moves are rejected");
  assert.equal(fenInput().value, AFTER_E4_C5);

  fireEvent.click(screen.getByRole("button", { name: "Desfazer lance" }));
  assert.equal(fenInput().value, AFTER_E4);

  fireEvent.click(screen.getByRole("button", { name: "Posição inicial" }));
  assert.equal(fenInput().value, START);
  assert.equal((screen.getByRole("button", { name: "Desfazer lance" }) as HTMLButtonElement).disabled, true);

  drop("d2", "d4");
  fireEvent.click(screen.getByRole("button", { name: "Inserir" }));
  assert.deepEqual(inserted, {
    fen: fenAfter("d4"),
    orientation: "white",
    caption: "",
  });
});

test("moves continue from a typed FEN, and typing clears the undo history", () => {
  render(<DiagramDialog onInsert={() => {}} onClose={() => {}} />);
  drop("e2", "e4");
  fireEvent.change(fenInput(), { target: { value: AFTER_E4_C5 } });
  const undo = screen.getByRole("button", { name: "Desfazer lance" }) as HTMLButtonElement;
  assert.equal(undo.disabled, true);

  assert.equal(drop("g1", "f3"), true);
  assert.equal(fenInput().value, fenAfter("e4", "c5", "Nf3"));
  fireEvent.click(undo);
  assert.equal(fenInput().value, AFTER_E4_C5);
});
