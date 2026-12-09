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

// SIG-1745 review round 2: the sr-only name applies only on board
// squares. Non-board uses (captured-piece strips render without a
// square prop; spare-tray pieces pass their piece code as square) must
// render the piece untouched — their own labels carry the meaning and
// stray sr-only text would leak into their text content.
test("no sr-only name without a real board square", () => {
  try {
    const Pawn = piecesForSet("classic", "en").wP;
    const noSquare = render(<Pawn svgStyle={{ width: "100%" }} />);
    assert.equal(noSquare.container.querySelector(".sr-only"), null);
    assert.ok(noSquare.container.querySelector("svg"));
    cleanup();
    const spare = render(<Pawn square="wP" svgStyle={{ width: "100%" }} />);
    assert.equal(spare.container.querySelector(".sr-only"), null);
    assert.ok(spare.container.querySelector("svg"));
  } finally {
    cleanup();
  }
});

// SIG-1745 review: the default locale is the site default (pt-BR), not en.
test("default locale is DEFAULT_SITE_LOCALE (pt-br)", () => {
  assert.equal(pieceAccessibleName("wP", undefined, "e2"), "peão branco em e2");
  assert.equal(piecesForSet("classic"), piecesForSet("classic", "pt-br"));
  assert.equal(piecesForSet("cburnett"), piecesForSet("cburnett", "pt-br"));
});

// SIG-1745 review: the wrapper forwards the complete render props, so a
// `fill` customization reaches the original react-chessboard renderer
// (its king paths paint with props.fill) instead of being dropped.
test("fill reaches the original classic renderer", () => {
  try {
    const King = piecesForSet("classic", "en").bK;
    const { container } = render(<King fill="#abcdef" square="e8" />);
    assert.ok(
      container.innerHTML.includes("#abcdef"),
      `expected the custom fill in the rendered piece: ${container.innerHTML.slice(0, 200)}`,
    );
    assert.equal(container.querySelector(".sr-only")?.textContent, "black king on e8");
  } finally {
    cleanup();
  }
});
