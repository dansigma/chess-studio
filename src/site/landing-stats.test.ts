// SIG-1773: anti-staleness guard for the landing trust-strip counts
// (src/site/landing-stats.ts). The constants must stay supported by the
// checked-in production data docs: if a documented count is revised
// down, this test fails and the landing claim must be re-rounded.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { LANDING_EXPLORER_GAME_COUNT, LANDING_PUZZLE_COUNT, landingTrustVars } from "./landing-stats.ts";

const read = (relative: string) => readFileSync(new URL(relative, import.meta.url), "utf8");

test("puzzle count constant matches the documented production subset", () => {
  const puzzlesDoc = read("../../docs/puzzles.md");
  // docs/puzzles.md: "a ~60,000 puzzle subset of the Lichess puzzle
  // database (CC0)" loaded into public.puzzles.
  assert.match(puzzlesDoc, /~60,000 puzzle subset/u);
  const buildScript = read("../../scripts/lichess-puzzles/build-subset.mjs");
  const size = buildScript.match(/const DEFAULT_SIZE = (\d+);/u);
  assert.ok(size, "build-subset DEFAULT_SIZE present");
  assert.equal(Number(size[1]), LANDING_PUZZLE_COUNT);
});

test("explorer game count constant matches the documented Base Xadrez Digital release", () => {
  const xdDoc = read("../../docs/xd-database.md");
  // Measured v3 build kept 11,420,052 games (table row), and the active
  // release keeps them: "v5 keeps v4 game IDs, games".
  assert.match(xdDoc, /\| 13,450,696 \| 11,420,052 \|/u);
  assert.match(xdDoc, /v5 keeps v4 game IDs, games/u);
  assert.equal(LANDING_EXPLORER_GAME_COUNT, 11_420_052);
});

test("trust vars round the counts down for display", () => {
  assert.deepEqual(landingTrustVars("pt-br"), { value: "50.000", millions: 11 });
  assert.deepEqual(landingTrustVars("en"), { value: "50,000", millions: 11 });
});
