import assert from "node:assert/strict";
import test from "node:test";
import { assessPracticalTrap, resolveTrapConfig } from "./traps";

const thresholds = resolveTrapConfig("pratica", "intermediate");

test("assessPracticalTrap accepts a likely move that loses enough, in MultiPV or after the move", () => {
  const multiPv = assessPracticalTrap(
    0.25, thresholds, { whitePawns: 0, wdl: [250, 500, 250] }, "w", { whitePawns: -2.5, wdl: [50, 150, 800] }, "w",
  );
  assert.equal(multiPv?.source, "wdl");
  assert.ok(multiPv!.loss >= thresholds.minExpectedScoreLoss);

  const afterMove = assessPracticalTrap(
    0.18, thresholds, { whitePawns: 0.1, wdl: null }, "w", { whitePawns: -2.5, wdl: null }, "b",
  );
  assert.equal(afterMove?.source, "cp_fallback");
});

test("assessPracticalTrap rejects rare blunders and likely sound moves", () => {
  assert.equal(assessPracticalTrap(
    0.02, thresholds, { whitePawns: 0, wdl: null }, "w", { whitePawns: -4, wdl: null }, "b",
  ), undefined);
  assert.equal(assessPracticalTrap(
    0.45, thresholds, { whitePawns: 0.2, wdl: null }, "w", { whitePawns: 0.1, wdl: null }, "b",
  ), undefined);
});
