#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const summaryPath = resolve(process.argv[2] ?? "scripts/prep-v2/backtest/summary.json");
const s = JSON.parse(readFileSync(summaryPath, "utf8"));

const fmt = (v, d = 4) => (v == null || Number.isNaN(v) ? "—" : v.toFixed(d));
const fmtPct = (v, d = 1) => (v == null || Number.isNaN(v) ? "—" : `${(v * 100).toFixed(d)}%`);
const fmtCi = (b, d = 4) =>
  !b || !Number.isFinite(b.estimate)
    ? "—"
    : `${b.estimate.toFixed(d)} [${b.ciLow.toFixed(d)}, ${b.ciHigh.toFixed(d)}]`;
const fmtSignedCi = (b, d = 4) => {
  if (!b || !Number.isFinite(b.estimate)) return "—";
  const sign = b.estimate >= 0 ? "+" : "";
  return `${sign}${b.estimate.toFixed(d)} [${b.ciLow.toFixed(d)}, ${b.ciHigh.toFixed(d)}]`;
};

console.log("=== OVERALL ===");
console.log(
  `N=${s.totalEvents}, concedingPlayers=${s.uniqueConcedingPlayers}, opponents=${s.uniqueOpponents}, meanEvalCallsPerTree=${fmt(s.meanEvalCallsPerTree, 1)}`,
);
console.log(
  `obs=${fmt(s.overall.obsMean)}, sf=${fmt(s.overall.sfMean)}, main=${fmt(s.overall.mainMean)}, pv=${fmt(s.overall.pvMean)}`,
);
console.log(`obs-sf=${fmtSignedCi(s.overall.obsMinusSf)} | obs-main=${fmtSignedCi(s.overall.obsMinusMain)}`);

console.log("\n=== PREDICTORS OVERALL ===");
console.log("| Predictor | Log Loss (95% CI) | Δ Log Loss vs SF (95% CI) | Brier (95% CI) | Δ Brier vs SF (95% CI) |");
console.log("| --- | ---: | ---: | ---: | ---: |");
for (const p of Object.values(s.overall.predictors)) {
  console.log(
    `| ${p.label} | ${fmtCi(p.logLoss)} | ${fmtSignedCi(p.deltaLogLossVsSf)} | ${fmtCi(p.brier)} | ${fmtSignedCi(p.deltaBrierVsSf)} |`,
  );
}

console.log("\n=== BY RATING BAND ===");
console.log("| Band | N | Obs | SF | PV | Obs - SF (95% CI) | SF LL | PV LL | Δ LL (PV - SF) | OOF Both Δ LL | SF Brier | PV Brier |");
console.log("| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
for (const [band, d] of Object.entries(s.byBand)) {
  console.log(
    `| ${band} | ${d.n} | ${fmt(d.obsMean, 3)} | ${fmt(d.sfMean, 3)} | ${fmt(d.pvMean, 3)} | ${fmtSignedCi(d.obsMinusSf, 3)} | ${fmt(d.predictors.sfExpectedScore.logLoss.estimate)} | ${fmt(d.predictors.practicalValue.logLoss.estimate)} | ${fmtSignedCi(d.predictors.practicalValue.deltaLogLossVsSf)} | ${fmtSignedCi(d.predictors.oofSfBoth.deltaLogLossVsSf)} | ${fmt(d.predictors.sfExpectedScore.brier.estimate)} | ${fmt(d.predictors.practicalValue.brier.estimate)} |`,
  );
}

console.log("\n=== BY CONCESSION BUCKET ===");
console.log("| Bucket (cp) | N | Obs | SF | Main | PV | Obs - SF (95% CI) | Obs - Main (95% CI) | SF LL | PV LL | Δ LL (PV - SF) |");
console.log("| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
for (const [bucket, d] of Object.entries(s.byBucket)) {
  console.log(
    `| ${bucket} | ${d.n} | ${fmt(d.obsMean, 3)} | ${fmt(d.sfMean, 3)} | ${fmt(d.mainMean, 3)} | ${fmt(d.pvMean, 3)} | ${fmtSignedCi(d.obsMinusSf, 3)} | ${fmtSignedCi(d.obsMinusMain, 3)} | ${fmt(d.predictors.sfExpectedScore.logLoss.estimate)} | ${fmt(d.predictors.practicalValue.logLoss.estimate)} | ${fmtSignedCi(d.predictors.practicalValue.deltaLogLossVsSf)} |`,
  );
}

console.log("\n=== OBS - SF BY BAND x BUCKET ===");
console.log("| Band | Bucket | N | Obs | SF | Obs - SF (95% CI) | Obs - Main (95% CI) |");
console.log("| --- | --- | ---: | ---: | ---: | ---: | ---: |");
for (const [cell, d] of Object.entries(s.byCell)) {
  const [band, bucket] = cell.split(":");
  console.log(
    `| ${band} | ${bucket} | ${d.n} | ${fmt(d.obsMean, 3)} | ${fmt(d.sfMean, 3)} | ${fmtSignedCi(d.obsMinusSf, 3)} | ${fmtSignedCi(d.obsMinusMain, 3)} |`,
  );
}

console.log("\n=== CALIBRATION DECILES (SF vs PV) ===");
for (const key of ["sfExpectedScore", "practicalValue", "weaponSearchScore", "oofSfBoth"]) {
  console.log(`\n-- ${key} --`);
  console.log("| Decile | N | Range | Pred | Obs | Obs - Pred |");
  console.log("| ---: | ---: | --- | ---: | ---: | ---: |");
  for (const b of s.calibration[key]) {
    console.log(
      `| ${b.decile} | ${b.n} | ${fmt(b.minPred, 3)}–${fmt(b.maxPred, 3)} | ${fmt(b.predMean, 3)} | ${fmt(b.obsMean, 3)} | ${b.diff >= 0 ? "+" : ""}${fmt(b.diff, 3)} |`,
    );
  }
}

console.log("\n=== FINE CONCESSION BINS ===");
console.log("| Range (cp) | N | Obs - SF (95% CI) | Obs - Main (95% CI) | Rec N (gain>=0.015) | Rec Obs - Main (95% CI) |");
console.log("| --- | ---: | ---: | ---: | ---: | ---: |");
for (const b of s.fineBins) {
  console.log(
    `| ${b.range} | ${b.n} | ${fmtSignedCi(b.obsMinusSf, 3)} | ${fmtSignedCi(b.obsMinusMain, 3)} | ${b.recN} | ${fmtSignedCi(b.recObsMinusMain, 3)} |`,
  );
}

console.log("\n=== CONCESSION CAP SWEEP ===");
console.log("| Cap (cp) | N | Rec N | Rec Share | Rec Loss Rate (0.0) | Rec Obs - Main (95% CI) | Rec Obs - SF (95% CI) |");
console.log("| ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
for (const c of s.capSweep) {
  console.log(
    `| ${c.cap} | ${c.n} | ${c.recN} | ${fmtPct(c.recShare)} | ${fmtPct(c.recLossRate)} | ${fmtSignedCi(c.recObsMinusMain, 3)} | ${fmtSignedCi(c.recObsMinusSf, 3)} |`,
  );
}
