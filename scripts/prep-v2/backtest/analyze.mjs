#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  brierScore,
  calibrationDeciles,
  fitOutOfFoldLogistic,
  logLoss,
  logit,
  mean,
  playerClusteredBootstrap,
} from "./metrics.mjs";

const { values: args } = parseArgs({
  options: {
    in: { type: "string", default: "scripts/prep-v2/backtest/results.jsonl" },
    out: { type: "string", default: "scripts/prep-v2/backtest/summary.json" },
    boot: { type: "string", default: "1000" },
  },
});

const N_BOOT = Number(args.boot);
const rows = readFileSync(resolve(args.in), "utf8")
  .trim()
  .split("\n")
  .filter(Boolean)
  .map(JSON.parse);

if (rows.length === 0) {
  throw new Error("No rows in results.jsonl");
}

// Compute out-of-fold logistic predictors (player-clustered 5-fold CV)
const clusterKey = (r) => r.concedingFideId;
const outcomeFn = (r) => r.outcome;

const oofSfOnly = fitOutOfFoldLogistic(
  rows,
  (r) => [1, logit(r.sfExpectedScore)],
  outcomeFn,
  clusterKey,
);
const oofSfFindPath = fitOutOfFoldLogistic(
  rows,
  (r) => [1, logit(r.sfExpectedScore), r.findPathChance],
  outcomeFn,
  clusterKey,
);
const oofSfExpErr = fitOutOfFoldLogistic(
  rows,
  (r) => [1, logit(r.sfExpectedScore), r.expectedOpponentError],
  outcomeFn,
  clusterKey,
);
const oofSfBoth = fitOutOfFoldLogistic(
  rows,
  (r) => [1, logit(r.sfExpectedScore), r.findPathChance, r.expectedOpponentError],
  outcomeFn,
  clusterKey,
);

for (let i = 0; i < rows.length; i += 1) {
  rows[i].oofSfOnly = oofSfOnly[i];
  rows[i].oofSfFindPath = oofSfFindPath[i];
  rows[i].oofSfExpErr = oofSfExpErr[i];
  rows[i].oofSfBoth = oofSfBoth[i];
  if (rows[i].weaponSearchScore == null) {
    rows[i].weaponSearchScore = rows[i].sfExpectedScore;
  }
}

const PREDICTORS = [
  { key: "sfExpectedScore", label: "SF Expected Score" },
  { key: "practicalValue", label: "Practical Value" },
  { key: "mainLineSfExpectedScore", label: "Engine Main Line (SF)" },
  { key: "weaponSearchScore", label: "Surpresas Weapon Search" },
  { key: "oofSfOnly", label: "OOF Logistic (SF only)" },
  { key: "oofSfFindPath", label: "OOF Logistic (SF + findPath)" },
  { key: "oofSfExpErr", label: "OOF Logistic (SF + expErr)" },
  { key: "oofSfBoth", label: "OOF Logistic (SF + both)" },
];

function evaluateSubset(subset) {
  const outcomes = subset.map((r) => r.outcome);
  const clusters = new Set(subset.map((r) => r.concedingFideId)).size;
  const obsMean = mean(outcomes);
  const sfMean = mean(subset.map((r) => r.sfExpectedScore));
  const mainMean = mean(subset.map((r) => r.mainLineSfExpectedScore));
  const pvMean = mean(subset.map((r) => r.practicalValue));

  const obsMinusSf = playerClusteredBootstrap(
    subset,
    clusterKey,
    (s) => mean(s.map((r) => r.outcome - r.sfExpectedScore)),
    N_BOOT,
  );
  const obsMinusMain = playerClusteredBootstrap(
    subset,
    clusterKey,
    (s) => mean(s.map((r) => r.outcome - r.mainLineSfExpectedScore)),
    N_BOOT,
  );

  const metricsByPred = {};
  for (const p of PREDICTORS) {
    const ll = playerClusteredBootstrap(
      subset,
      clusterKey,
      (s) => logLoss(s.map((r) => r[p.key]), s.map((r) => r.outcome)),
      N_BOOT,
    );
    const bs = playerClusteredBootstrap(
      subset,
      clusterKey,
      (s) => brierScore(s.map((r) => r[p.key]), s.map((r) => r.outcome)),
      N_BOOT,
    );
    const deltaLl = playerClusteredBootstrap(
      subset,
      clusterKey,
      (s) =>
        logLoss(s.map((r) => r[p.key]), s.map((r) => r.outcome)) -
        logLoss(s.map((r) => r.sfExpectedScore), s.map((r) => r.outcome)),
      N_BOOT,
    );
    const deltaBs = playerClusteredBootstrap(
      subset,
      clusterKey,
      (s) =>
        brierScore(s.map((r) => r[p.key]), s.map((r) => r.outcome)) -
        brierScore(s.map((r) => r.sfExpectedScore), s.map((r) => r.outcome)),
      N_BOOT,
    );
    metricsByPred[p.key] = {
      label: p.label,
      logLoss: ll,
      brier: bs,
      deltaLogLossVsSf: deltaLl,
      deltaBrierVsSf: deltaBs,
    };
  }

  return {
    n: subset.length,
    clusters,
    obsMean,
    sfMean,
    mainMean,
    pvMean,
    obsMinusSf,
    obsMinusMain,
    predictors: metricsByPred,
  };
}

const RATING_BANDS = ["2000-2200", "2200-2400", "2400+"];
const CONCESSION_BUCKETS = ["15-30", "30-60", "60-100", "100-150", "60-150"];

const overall = evaluateSubset(rows);
const byBand = {};
for (const b of RATING_BANDS) {
  const sub = rows.filter((r) => r.ratingBand === b);
  if (sub.length > 0) byBand[b] = evaluateSubset(sub);
}
const byBucket = {};
for (const c of CONCESSION_BUCKETS) {
  const sub =
    c === "60-150"
      ? rows.filter((r) => r.concessionBucket === "60-100" || r.concessionBucket === "100-150")
      : rows.filter((r) => r.concessionBucket === c);
  if (sub.length > 0) byBucket[c] = evaluateSubset(sub);
}
const byCell = {};
for (const b of RATING_BANDS) {
  for (const c of CONCESSION_BUCKETS) {
    const sub =
      c === "60-150"
        ? rows.filter(
            (r) =>
              r.ratingBand === b &&
              (r.concessionBucket === "60-100" || r.concessionBucket === "100-150"),
          )
        : rows.filter((r) => r.ratingBand === b && r.concessionBucket === c);
    if (sub.length > 0) {
      byCell[`${b}:${c}`] = {
        n: sub.length,
        obsMean: mean(sub.map((r) => r.outcome)),
        sfMean: mean(sub.map((r) => r.sfExpectedScore)),
        pvMean: mean(sub.map((r) => r.practicalValue)),
        mainMean: mean(sub.map((r) => r.mainLineSfExpectedScore)),
        obsMinusSf: playerClusteredBootstrap(
          sub,
          clusterKey,
          (s) => mean(s.map((r) => r.outcome - r.sfExpectedScore)),
          N_BOOT,
        ),
        obsMinusMain: playerClusteredBootstrap(
          sub,
          clusterKey,
          (s) => mean(s.map((r) => r.outcome - r.mainLineSfExpectedScore)),
          N_BOOT,
        ),
      };
    }
  }
}

const calibration = {};
for (const key of ["sfExpectedScore", "practicalValue", "weaponSearchScore", "oofSfBoth"]) {
  calibration[key] = calibrationDeciles(
    rows.map((r) => r[key]),
    rows.map((r) => r.outcome),
    10,
  );
}

// Fine-grained concession bins & cap sweep
const FINE_BINS = [
  [15, 30],
  [30, 50],
  [50, 60],
  [60, 70],
  [70, 100],
  [100, 151],
];
const fineBins = FINE_BINS.map(([lo, hi]) => {
  const sub = rows.filter((r) => r.concessionCp >= lo && r.concessionCp < hi);
  const recSub = sub.filter((r) => r.practicalGainVsMainLine >= 0.015);
  return {
    range: `${lo}-${hi === 151 ? 150 : hi}`,
    n: sub.length,
    obsMean: sub.length ? mean(sub.map((r) => r.outcome)) : null,
    sfMean: sub.length ? mean(sub.map((r) => r.sfExpectedScore)) : null,
    mainMean: sub.length ? mean(sub.map((r) => r.mainLineSfExpectedScore)) : null,
    obsMinusSf: sub.length
      ? playerClusteredBootstrap(sub, clusterKey, (s) => mean(s.map((r) => r.outcome - r.sfExpectedScore)), N_BOOT)
      : null,
    obsMinusMain: sub.length
      ? playerClusteredBootstrap(
          sub,
          clusterKey,
          (s) => mean(s.map((r) => r.outcome - r.mainLineSfExpectedScore)),
          N_BOOT,
        )
      : null,
    recN: recSub.length,
    recObsMinusMain: recSub.length
      ? playerClusteredBootstrap(
          recSub,
          clusterKey,
          (s) => mean(s.map((r) => r.outcome - r.mainLineSfExpectedScore)),
          N_BOOT,
        )
      : null,
  };
});

const CAP_SWEEP = [30, 40, 50, 55, 60, 65, 70, 80, 100, 150];
const capSweep = CAP_SWEEP.map((cap) => {
  const sub = rows.filter((r) => r.concessionCp <= cap);
  const rec = sub.filter((r) => r.practicalGainVsMainLine >= 0.015);
  const lossRate = rec.length ? rec.filter((r) => r.outcome === 0).length / rec.length : null;
  return {
    cap,
    n: sub.length,
    recN: rec.length,
    recShare: sub.length ? rec.length / sub.length : 0,
    recLossRate: lossRate,
    recObsMinusMain: rec.length
      ? playerClusteredBootstrap(
          rec,
          clusterKey,
          (s) => mean(s.map((r) => r.outcome - r.mainLineSfExpectedScore)),
          N_BOOT,
        )
      : null,
    recObsMinusSf: rec.length
      ? playerClusteredBootstrap(
          rec,
          clusterKey,
          (s) => mean(s.map((r) => r.outcome - r.sfExpectedScore)),
          N_BOOT,
        )
      : null,
  };
});

const summary = {
  totalEvents: rows.length,
  uniqueConcedingPlayers: new Set(rows.map((r) => r.concedingFideId)).size,
  uniqueOpponents: new Set(rows.map((r) => r.opponentFideId)).size,
  meanEvalCallsPerTree: mean(rows.map((r) => r.evalCallsUsed)),
  overall,
  byBand,
  byBucket,
  byCell,
  calibration,
  fineBins,
  capSweep,
};

const outPath = resolve(args.out);
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify(summary, null, 2) + "\n");
console.error(`Wrote ${outPath} (${rows.length} events)`);
