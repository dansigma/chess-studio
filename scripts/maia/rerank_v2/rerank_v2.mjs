#!/usr/bin/env node
/**
 * Browser-cheap inference for Maia-3 Stockfish re-ranker v2 (Linear or 2-layer MLP).
 * Run directly with `--bench <weights.json>` to time per-position inference in Node.
 */

const MIN_PROB = 1e-9;

/**
 * Score candidates given exported weights and pre-extracted feature vectors.
 * @param {object} model Parsed JSON from rerank_v2_weights.json
 * @param {number[][]} candFeatures [K][F] array matching model.features order
 * @param {number[]} candLogP [K] array of log(max(p_maia, MIN_PROB))
 * @param {number} otherMass Remaining Maia probability mass outside candidates
 * @returns {{ candProbs: number[], otherProb: number }}
 */
export function rerankV2Probs(model, candFeatures, candLogP, otherMass) {
  const k = candFeatures.length;
  const fDim = model.features.length;
  const { mean, std } = model;

  const logits = new Float64Array(k + 1);
  const normalized = new Float64Array(fDim);
  for (let i = 0; i < k; i++) {
    const row = candFeatures[i];
    for (let j = 0; j < fDim; j++) {
      normalized[j] = (row[j] - mean[j]) / std[j];
    }
    let score = 0;
    if (model.type === "linear") {
      score = model.bias;
      const w = model.weights;
      for (let j = 0; j < fDim; j++) {
        score += normalized[j] * w[j];
      }
    } else {
      const h1Dim = model.b1.length;
      const h2Dim = model.b2.length;
      const h1 = new Float64Array(h1Dim);
      for (let h = 0; h < h1Dim; h++) {
        let acc = model.b1[h];
        for (let j = 0; j < fDim; j++) {
          acc += normalized[j] * model.W1[j][h];
        }
        h1[h] = Math.tanh(acc);
      }
      const h2 = new Float64Array(h2Dim);
      for (let h = 0; h < h2Dim; h++) {
        let acc = model.b2[h];
        for (let u = 0; u < h1Dim; u++) {
          acc += h1[u] * model.W2[u][h];
        }
        h2[h] = Math.tanh(acc);
      }
      score = model.b3;
      for (let u = 0; u < h2Dim; u++) {
        score += h2[u] * model.W3[u];
      }
    }
    logits[i] = candLogP[i] + score;
  }

  logits[k] = Math.log(Math.max(otherMass, MIN_PROB));

  let maxLogit = -Infinity;
  for (let i = 0; i <= k; i++) {
    if (logits[i] > maxLogit) maxLogit = logits[i];
  }
  const exps = new Float64Array(k + 1);
  let sumExps = 0;
  for (let i = 0; i <= k; i++) {
    const e = Math.exp(logits[i] - maxLogit);
    exps[i] = e;
    sumExps += e;
  }

  const candProbs = new Array(k);
  for (let i = 0; i < k; i++) {
    candProbs[i] = exps[i] / sumExps;
  }
  return { candProbs, otherProb: exps[k] / sumExps };
}

async function runBench(weightsPath, nIters = 20000) {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const model = JSON.parse(fs.readFileSync(weightsPath, "utf8"));
  const fDim = model.features.length;
  const k = 6;
  const candFeatures = Array.from({ length: k }, (_, i) =>
    Array.from({ length: fDim }, (__, j) => ((i * 7 + j * 13) % 19) * 0.05)
  );
  const candLogP = [-0.8, -1.5, -2.1, -2.6, -3.1, -4.0];
  const otherMass = 0.08;

  // Warmup
  for (let i = 0; i < 1000; i++) {
    rerankV2Probs(model, candFeatures, candLogP, otherMass);
  }

  const t0 = performance.now();
  let sink = 0;
  for (let i = 0; i < nIters; i++) {
    const res = rerankV2Probs(model, candFeatures, candLogP, otherMass);
    sink += res.candProbs[0];
  }
  const elapsedMs = performance.now() - t0;
  const usPerPos = (elapsedMs * 1000) / nIters;
  console.log(
    JSON.stringify({
      weights_path: path.resolve(weightsPath),
      model_type: model.type,
      n_features: fDim,
      n_iters: nIters,
      total_ms: Number(elapsedMs.toFixed(2)),
      us_per_position: Number(usPerPos.toFixed(3)),
      ms_per_position: Number((usPerPos / 1000).toFixed(6)),
      sink: Number(sink.toFixed(4)),
    })
  );
}

const args = globalThis.process?.argv?.slice(2) ?? [];
if (args[0] === "--bench" && args[1]) {
  const nIters = args[2] ? Number(args[2]) : 20000;
  await runBench(args[1], nIters);
}
