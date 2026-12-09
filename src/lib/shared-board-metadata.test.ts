import assert from "node:assert/strict";
import test from "node:test";
import { sharedBoardPageMetadata } from "./shared-board-metadata.ts";

const TOKEN = "a".repeat(64);

test("live link: title names the players, full OG block, still noindex", () => {
  const metadata = sharedBoardPageMetadata(TOKEN, {
    status: "ok",
    snapshot: {
      title: "Opening prep",
      pgn: '[White "Alice Silva"]\n[Black "Bob Reis"]\n\n1. e4 e5 *\n',
      orientation: "black",
    },
  });
  assert.equal(metadata.title, "Alice Silva vs Bob Reis");
  assert.deepEqual(metadata.robots, { index: false, follow: false });
  assert.equal(metadata.referrer, "no-referrer");
  assert.equal(metadata.openGraph?.title, "Alice Silva vs Bob Reis");
  assert.equal(metadata.alternates?.canonical, `https://xadrez.digital/shared/${TOKEN}`);
  assert.ok(!("images" in (metadata.openGraph ?? {})), "default OG image must apply");
});

test("live link without player names falls back to the snapshot title", () => {
  const metadata = sharedBoardPageMetadata(TOKEN, {
    status: "ok",
    snapshot: { title: "Opening prep", pgn: "1. e4 e5 *", orientation: "white" },
  });
  assert.equal(metadata.title, "Opening prep");
});

test("live link with a corrupt PGN keeps the snapshot title (metadata never throws)", () => {
  const metadata = sharedBoardPageMetadata(TOKEN, {
    status: "ok",
    snapshot: { title: "Opening prep", pgn: '[FEN "garbage-fen"]\n\n1. e4 *', orientation: "white" },
  });
  assert.equal(metadata.title, "Opening prep");
});

test("missing link: noindex fallback title and no social block", () => {
  for (const loaded of [{ status: "not_found" }, { status: "unavailable" }] as const) {
    const metadata = sharedBoardPageMetadata(TOKEN, loaded);
    assert.equal(metadata.title, "Tabuleiro compartilhado indisponível");
    assert.deepEqual(metadata.robots, { index: false, follow: false });
    assert.equal(metadata.openGraph, undefined);
    assert.equal(metadata.alternates, undefined);
  }
});
