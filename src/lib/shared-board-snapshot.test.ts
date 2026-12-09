import assert from "node:assert/strict";
import test from "node:test";
import {
  sharedBoardDisplayTitle,
  sharedBoardPlayerNames,
  type SharedBoardSnapshot,
} from "./shared-board-snapshot.ts";

test("player names drop placeholders and trim", () => {
  assert.deepEqual(sharedBoardPlayerNames({ White: "White", Black: "Black" }), []);
  assert.deepEqual(sharedBoardPlayerNames({ White: "?", Black: "Pretas" }), []);
  assert.deepEqual(sharedBoardPlayerNames({}), []);
  assert.deepEqual(sharedBoardPlayerNames({ White: "  Alice Silva ", Black: "Bob Reis" }), [
    "Alice Silva",
    "Bob Reis",
  ]);
});

test("display title is 'White vs Black' when the PGN names both players", () => {
  const snapshot: SharedBoardSnapshot = {
    title: "Opening prep",
    pgn: '[White "Alice Silva"]\n[Black "Bob Reis"]\n\n1. e4 e5 *\n',
    orientation: "white",
  };
  assert.equal(sharedBoardDisplayTitle(snapshot), "Alice Silva vs Bob Reis");
});

test("display title falls back to the snapshot title without two real names", () => {
  const placeholders: SharedBoardSnapshot = {
    title: "Opening prep",
    pgn: '[White "White"]\n[Black "Black"]\n\n1. e4 e5 *\n',
    orientation: "black",
  };
  assert.equal(sharedBoardDisplayTitle(placeholders), "Opening prep");

  const oneName: SharedBoardSnapshot = {
    title: "My line",
    pgn: '[White "Alice Silva"]\n[Black "?"]\n\n1. e4 *\n',
    orientation: "white",
  };
  assert.equal(sharedBoardDisplayTitle(oneName), "My line");
});

// OCR (SIG-1724): corrupt PGN must never throw out of the metadata path —
// the snapshot title is the fallback.
test("display title falls back to the snapshot title for corrupt PGNs, never throws", () => {
  for (const pgn of ["", "not a pgn at all {{{ ]]]", '[FEN "garbage-fen"]\n\n1. e4 *', '[White "Alice\n\n1. e4 *']) {
    const snapshot: SharedBoardSnapshot = { title: "Opening prep", pgn, orientation: "white" };
    assert.equal(sharedBoardDisplayTitle(snapshot), "Opening prep");
  }
});
