import assert from "node:assert/strict";
import test from "node:test";
import {
  brierScore,
  calibrationDeciles,
  fitOutOfFoldLogistic,
  logLoss,
  logit,
  playerClusteredBootstrap,
} from "./metrics.mjs";

test("logLoss and brierScore handle win, draw, loss outcomes accurately", () => {
  const preds = [0.8, 0.5, 0.2];
  const outcomes = [1.0, 0.5, 0.0];
  const expectedLl = (-Math.log(0.8) - Math.log(0.5) - Math.log(0.8)) / 3;
  const expectedBrier = (0.04 + 0 + 0.04) / 3;
  assert.ok(Math.abs(logLoss(preds, outcomes) - expectedLl) < 1e-12);
  assert.ok(Math.abs(brierScore(preds, outcomes) - expectedBrier) < 1e-12);
});

test("calibrationDeciles groups predictions in ascending order", () => {
  const preds = Array.from({ length: 20 }, (_, i) => (i + 0.5) / 20);
  const outcomes = preds.map((p) => (p >= 0.5 ? 1 : 0));
  const bins = calibrationDeciles(preds, outcomes, 10);
  assert.equal(bins.length, 10);
  assert.equal(bins[0].n, 2);
  assert.equal(bins[0].obsMean, 0);
  assert.equal(bins[9].obsMean, 1);
  assert.ok(bins[0].maxPred <= bins[1].minPred);
});

test("playerClusteredBootstrap produces deterministic CIs containing the estimate", () => {
  const rows = [];
  for (let p = 0; p < 20; p += 1) {
    for (let k = 0; k < 5; k += 1) {
      rows.push({ player: `p${p}`, err: (p % 4) * 0.1 + k * 0.01 });
    }
  }
  const r1 = playerClusteredBootstrap(
    rows,
    (r) => r.player,
    (sample) => sample.reduce((s, r) => s + r.err, 0) / sample.length,
    200,
    42,
  );
  const r2 = playerClusteredBootstrap(
    rows,
    (r) => r.player,
    (sample) => sample.reduce((s, r) => s + r.err, 0) / sample.length,
    200,
    42,
  );
  assert.equal(r1.estimate, r2.estimate);
  assert.equal(r1.ciLow, r2.ciLow);
  assert.equal(r1.ciHigh, r2.ciHigh);
  assert.ok(r1.ciLow <= r1.estimate && r1.estimate <= r1.ciHigh);
});

test("fitOutOfFoldLogistic recovers positive signal without leakage", () => {
  const rows = [];
  for (let i = 0; i < 100; i += 1) {
    const p = i % 2 === 0 ? 0.75 : 0.25;
    const y = i % 2 === 0 ? 1 : 0;
    rows.push({ player: `c${i % 10}`, sf: p, y });
  }
  const oof = fitOutOfFoldLogistic(
    rows,
    (r) => [1, logit(r.sf)],
    (r) => r.y,
    (r) => r.player,
    5,
  );
  assert.ok(logLoss(oof, rows.map((r) => r.y)) < 0.6);
});
