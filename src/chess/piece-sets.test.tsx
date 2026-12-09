// SIG-1745: react-chessboard pieces are dnd-kit draggables with
// role="button"; the wrapped renderers give each one an accessible name
// ("white pawn on e2" / "peão branco em e2") from its colour, piece and
// square — the name a keyboard/screen-reader user hears per piece.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { setupDom, teardownDom } from "../test-utils/dom.ts";
import { cleanup, render } from "@testing-library/react";

before(() => setupDom());
after(async () => {
  await teardownDom();
});

const { pieceAccessibleName, piecesForSet } = await import("./piece-sets.tsx");

test("pieceAccessibleName names colour + piece + square in both locales", () => {
  assert.equal(pieceAccessibleName("wP", "en", "e2"), "white pawn on e2");
  assert.equal(pieceAccessibleName("bK", "en", "e8"), "black king on e8");
  assert.equal(pieceAccessibleName("wN", "en"), "white knight");
  assert.equal(pieceAccessibleName("wP", "pt-br", "e2"), "peão branco em e2");
  assert.equal(pieceAccessibleName("bK", "pt-br", "e8"), "rei preto em e8");
});

test("pt-BR colour agrees with feminine piece names (dama/torre)", () => {
  assert.equal(pieceAccessibleName("wQ", "pt-br", "d1"), "dama branca em d1");
  assert.equal(pieceAccessibleName("bR", "pt-br", "a7"), "torre preta em a7");
  assert.equal(pieceAccessibleName("wR", "pt-br"), "torre branca");
});

test("non-square positions (spare trays, promotion) omit the square", () => {
  assert.equal(pieceAccessibleName("wP", "en", "wP"), "white pawn");
  assert.equal(pieceAccessibleName("bQ", "en", undefined), "black queen");
});

test("classic pieces render their accessible name as visually-hidden text", () => {
  try {
    const Pawn = piecesForSet("classic", "en").wP;
    const { container } = render(<Pawn square="e2" svgStyle={{ width: "100%" }} />);
    const label = container.querySelector(".sr-only");
    assert.equal(label?.textContent, "white pawn on e2");
    assert.ok(container.querySelector("svg"), "the piece artwork still renders");
  } finally {
    cleanup();
  }
});

test("CDN pieces render their accessible name beside the piece image", () => {
  try {
    const Knight = piecesForSet("cburnett", "pt-br").wN;
    const { container } = render(<Knight square="d4" svgStyle={{ width: "100%" }} />);
    assert.equal(container.querySelector(".sr-only")?.textContent, "cavalo branco em d4");
    const img = container.querySelector("img");
    assert.match(img?.getAttribute("src") ?? "", /\/cburnett\/wN\.svg$/);
    assert.equal(img?.getAttribute("alt"), "");
  } finally {
    cleanup();
  }
});

test("pieces are cached per set + locale", () => {
  assert.equal(piecesForSet("classic", "en"), piecesForSet("classic", "en"));
  assert.notEqual(piecesForSet("classic", "en"), piecesForSet("classic", "pt-br"));
  assert.notEqual(piecesForSet("classic", "en"), piecesForSet("cburnett", "en"));
});
