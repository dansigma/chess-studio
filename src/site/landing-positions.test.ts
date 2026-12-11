import assert from "node:assert/strict";
import test from "node:test";
import { Chess } from "chess.js";
import { formatSanForLocale } from "@/src/chess/move-notation";
import { MATE_IN_ONE, SICILIAN } from "./landing-positions.ts";

test("the Sicilian line reaches the rendered knight fork with White to move", () => {
  const game = new Chess();
  game.loadPgn(SICILIAN.line);
  assert.equal(game.turn(), "w");
  assert.equal(game.moveNumber(), SICILIAN.moveNumber);
  const move = game.move(SICILIAN.san);
  assert.equal(move.lan, "d4e6");
  assert.equal(formatSanForLocale(move.san, "pt-br"), "Cxe6");
  assert.equal(formatSanForLocale(move.san, "en"), "Nxe6");
  for (const square of ["d8", "f8"] as const) {
    assert.ok(game.attackers(square, "w").includes("e6"));
  }
});

test("the landing puzzle has one back-rank mate", () => {
  const game = new Chess(MATE_IN_ONE);
  assert.deepEqual(game.moves().filter((san) => san.endsWith("#")), ["Re8#"]);
});
