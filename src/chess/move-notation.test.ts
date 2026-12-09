import assert from "node:assert/strict";
import test from "node:test";
import {
  MOVE_NOTATION_IDS,
  formatSan,
  formatSanAtPly,
  formatSanForLocale,
  isMoveNotation,
  sideFromFen,
} from "./move-notation.ts";

const START_W =
  "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const START_B =
  "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR b KQkq - 0 1";

test("isMoveNotation accepts the six known ids", () => {
  for (const id of MOVE_NOTATION_IDS) {
    assert.equal(isMoveNotation(id), true);
  }
  assert.equal(MOVE_NOTATION_IDS.length, 6);
});

test("isMoveNotation rejects unknown, empty and non-string values", () => {
  assert.equal(isMoveNotation("klingon"), false);
  assert.equal(isMoveNotation(""), false);
  assert.equal(isMoveNotation(null), false);
  assert.equal(isMoveNotation(undefined), false);
  assert.equal(isMoveNotation(42), false);
});

test("sideFromFen reads the side to move, defaulting to white", () => {
  assert.equal(sideFromFen(START_W), "w");
  assert.equal(sideFromFen(START_B), "b");
  assert.equal(sideFromFen("garbage"), "w");
});

test("formatSan is identity in english", () => {
  assert.equal(formatSan("Nf3", "english"), "Nf3");
  assert.equal(formatSan("e8=Q", "english", "b"), "e8=Q");
});

test("formatSan maps piece letters per language", () => {
  assert.equal(formatSan("Nf3", "german"), "Sf3");
  assert.equal(formatSan("Qh5", "spanish"), "Dh5");
  assert.equal(formatSan("Bb5", "portuguese"), "Bb5");
  assert.equal(formatSan("Ra1", "portuguese"), "Ta1");
  assert.equal(formatSan("Nf3", "russian"), "Кf3");
  // pawn moves are untouched
  assert.equal(formatSan("e4", "german"), "e4");
});

test("formatSan maps promotion suffixes", () => {
  assert.equal(formatSan("e8=Q", "german"), "e8=D");
  assert.equal(formatSan("e8=N", "spanish"), "e8=C");
});

test("formatSan passes castling and null-move tokens through", () => {
  assert.equal(formatSan("O-O", "german"), "O-O");
  assert.equal(formatSan("O-O-O", "russian"), "O-O-O");
  assert.equal(formatSan("--", "german"), "--");
  assert.equal(formatSan("Z0", "german"), "Z0");
});

test("formatSan uses white or black unicode glyphs by color", () => {
  assert.equal(formatSan("Nf3", "unicode", "w"), "♘f3");
  assert.equal(formatSan("Nf3", "unicode", "b"), "♞f3");
});

// SIG-1758: public lesson/puzzle pages localize by site locale, not the
// Studio setting. English is identity; pt-BR maps K→R Q→D R→T B→B N→C.
test("formatSanForLocale keeps English SAN and maps pt-BR piece letters", () => {
  for (const san of ["Nf3", "Bb5", "Ra1", "Qh5", "Kxh7", "e4", "O-O", "Rf8+"]) {
    assert.equal(formatSanForLocale(san, "en"), san);
  }
  assert.equal(formatSanForLocale("Nf3", "pt-br"), "Cf3");
  assert.equal(formatSanForLocale("Nc6", "pt-br"), "Cc6");
  assert.equal(formatSanForLocale("Bb5", "pt-br"), "Bb5");
  assert.equal(formatSanForLocale("Ra1", "pt-br"), "Ta1");
  assert.equal(formatSanForLocale("Qh5", "pt-br"), "Dh5");
  assert.equal(formatSanForLocale("Kxh7", "pt-br"), "Rxh7");
  assert.equal(formatSanForLocale("e4", "pt-br"), "e4");
});

test("formatSanForLocale maps pt-BR promotions, captures and checks; castling is unchanged", () => {
  assert.equal(formatSanForLocale("e8=Q", "pt-br"), "e8=D");
  assert.equal(formatSanForLocale("e8=N", "pt-br"), "e8=C");
  assert.equal(formatSanForLocale("exd8=Q+", "pt-br"), "exd8=D+");
  assert.equal(formatSanForLocale("Qxf7#", "pt-br"), "Dxf7#");
  assert.equal(formatSanForLocale("Rf8+", "pt-br"), "Tf8+");
  assert.equal(formatSanForLocale("Nxf3+", "pt-br"), "Cxf3+");
  assert.equal(formatSanForLocale("O-O", "pt-br"), "O-O");
  assert.equal(formatSanForLocale("O-O-O", "pt-br"), "O-O-O");
  assert.equal(formatSanForLocale("O-O", "en"), "O-O");
  assert.equal(formatSanForLocale("e8=Q", "en"), "e8=Q");
});

test("formatSanAtPly alternates color from the start side", () => {
  assert.equal(formatSanAtPly("Nf3", "unicode", "w", 0), "♘f3");
  assert.equal(formatSanAtPly("Nf3", "unicode", "w", 1), "♞f3");
  assert.equal(formatSanAtPly("Nf3", "unicode", "b", 0), "♞f3");
  assert.equal(formatSanAtPly("Nf3", "unicode", "b", 1), "♘f3");
  // non-unicode styles ignore color
  assert.equal(formatSanAtPly("Nf3", "german", "w", 0), "Sf3");
  assert.equal(formatSanAtPly("Nf3", "german", "w", 1), "Sf3");
});
