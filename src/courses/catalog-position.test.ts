import assert from "node:assert/strict";
import { test } from "node:test";
import { Chess } from "chess.js";
import { importPgn } from "../chess/pgn.ts";
import { fenKey, START_FEN } from "../chess/tree.ts";
import { addCoursePositionKeys, catalogPositionKey } from "./catalog-position.ts";

test("position keys include the start, every branch and custom FEN positions", () => {
  const keys = new Set<string>();
  const standard = importPgn("1. e4 (1. d4 d5) e5 *").tree;
  addCoursePositionKeys(keys, standard);
  addCoursePositionKeys(keys, standard);
  const custom = importPgn('[FEN "4k3/8/8/8/8/8/8/4K3 b - - 0 1"]\n\n1... Kf7 *').tree;
  addCoursePositionKeys(keys, custom);
  const branch = new Chess();
  branch.move("d4");
  branch.move("d5");
  assert.ok(keys.has(fenKey(START_FEN)));
  assert.ok(keys.has(fenKey(branch.fen())));
  assert.ok(keys.has(fenKey(custom.startFen)));
  assert.ok(keys.has(fenKey(custom.children[0].fen)));
  assert.equal(keys.size, 7);
});

test("normalization ignores move counters and keeps turn, castling and legal en passant", () => {
  const ep = "4k3/8/8/3pP3/8/8/8/4K3 w - d6";
  assert.equal(catalogPositionKey(`  ${ep}  9 10  `), ep);
  assert.notEqual(catalogPositionKey(ep.replace("d6", "-")), ep);
  assert.notEqual(catalogPositionKey(ep.replace(" w - d6", " b - -")), ep);
  assert.notEqual(catalogPositionKey(START_FEN.replace("KQkq", "KQ")), fenKey(START_FEN));
  assert.equal(catalogPositionKey("invalid FEN"), null);
});
