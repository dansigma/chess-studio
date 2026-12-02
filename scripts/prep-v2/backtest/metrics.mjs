export function clipProb(p, eps = 1e-6) {
  return Math.max(eps, Math.min(1 - eps, p));
}

export function logLoss(preds, outcomes) {
  if (preds.length === 0 || preds.length !== outcomes.length) {
    throw new Error("logLoss requires non-empty equal-length arrays");
  }
  let sum = 0;
  for (let i = 0; i < preds.length; i += 1) {
    const p = clipProb(preds[i]);
    const y = outcomes[i];
    sum += -(y * Math.log(p) + (1 - y) * Math.log(1 - p));
  }
  return sum / preds.length;
}

export function brierScore(preds, outcomes) {
  if (preds.length === 0 || preds.length !== outcomes.length) {
    throw new Error("brierScore requires non-empty equal-length arrays");
  }
  let sum = 0;
  for (let i = 0; i < preds.length; i += 1) {
    const d = preds[i] - outcomes[i];
    sum += d * d;
  }
  return sum / preds.length;
}

export function mean(values) {
  if (values.length === 0) return NaN;
  let sum = 0;
  for (const v of values) sum += v;
  return sum / values.length;
}

export function calibrationDeciles(preds, outcomes, nBins = 10) {
  if (preds.length === 0 || preds.length !== outcomes.length) {
    throw new Error("calibrationDeciles requires non-empty equal-length arrays");
  }
  const paired = preds.map((p, i) => ({ p, y: outcomes[i] })).sort((a, b) => a.p - b.p);
  const bins = [];
  for (let b = 0; b < nBins; b += 1) {
    const start = Math.floor((b * paired.length) / nBins);
    const end = Math.floor(((b + 1) * paired.length) / nBins);
    if (end <= start) continue;
    const slice = paired.slice(start, end);
    const predMean = mean(slice.map((x) => x.p));
    const obsMean = mean(slice.map((x) => x.y));
    bins.push({
      decile: b + 1,
      n: slice.length,
      minPred: slice[0].p,
      maxPred: slice[slice.length - 1].p,
      predMean,
      obsMean,
      diff: obsMean - predMean,
    });
  }
  return bins;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function playerClusteredBootstrap(rows, clusterKeyFn, statFn, nBoot = 1000, seed = 1628) {
  const estimate = statFn(rows);
  const clusterMap = new Map();
  for (const row of rows) {
    const k = String(clusterKeyFn(row));
    let arr = clusterMap.get(k);
    if (!arr) {
      arr = [];
      clusterMap.set(k, arr);
    }
    arr.push(row);
  }
  const clusters = [...clusterMap.values()];
  if (clusters.length === 0) {
    return { estimate, ciLow: NaN, ciHigh: NaN, replicates: 0 };
  }
  const rng = mulberry32(seed);
  const stats = [];
  for (let b = 0; b < nBoot; b += 1) {
    const sample = [];
    for (let c = 0; c < clusters.length; c += 1) {
      const idx = Math.floor(rng() * clusters.length);
      for (const r of clusters[idx]) sample.push(r);
    }
    const val = statFn(sample);
    if (Number.isFinite(val)) stats.push(val);
  }
  stats.sort((a, b) => a - b);
  if (stats.length === 0) {
    return { estimate, ciLow: NaN, ciHigh: NaN, replicates: 0 };
  }
  const loIdx = Math.max(0, Math.min(stats.length - 1, Math.round(0.025 * (stats.length - 1))));
  const hiIdx = Math.max(0, Math.min(stats.length - 1, Math.round(0.975 * (stats.length - 1))));
  return {
    estimate,
    ciLow: stats[loIdx],
    ciHigh: stats[hiIdx],
    replicates: stats.length,
  };
}

export function sigmoid(z) {
  if (z >= 0) {
    const e = Math.exp(-z);
    return 1 / (1 + e);
  }
  const e = Math.exp(z);
  return e / (1 + e);
}

export function logit(p) {
  const c = clipProb(p, 1e-6);
  return Math.log(c / (1 - c));
}

function solveLinearSystem(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    for (let r = col + 1; r < n; r += 1) {
      if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) pivot = r;
    }
    [M[col], M[pivot]] = [M[pivot], M[col]];
    const diag = M[col][col];
    if (Math.abs(diag) < 1e-12) continue;
    for (let j = col; j <= n; j += 1) M[col][j] /= diag;
    for (let r = 0; r < n; r += 1) {
      if (r === col) continue;
      const factor = M[r][col];
      for (let j = col; j <= n; j += 1) {
        M[r][j] -= factor * M[col][j];
      }
    }
  }
  return M.map((row) => row[n]);
}

export function fitLogistic(X, y, l2 = 1e-3, maxIter = 30) {
  const n = X.length;
  const d = X[0].length;
  let w = new Array(d).fill(0);
  for (let iter = 0; iter < maxIter; iter += 1) {
    const g = new Array(d).fill(0);
    const H = Array.from({ length: d }, () => new Array(d).fill(0));
    for (let i = 0; i < n; i += 1) {
      const xi = X[i];
      let z = 0;
      for (let j = 0; j < d; j += 1) z += w[j] * xi[j];
      const p = sigmoid(z);
      const err = p - y[i];
      const wt = Math.max(1e-6, p * (1 - p));
      for (let j = 0; j < d; j += 1) {
        g[j] += err * xi[j];
        for (let k = j; k < d; k += 1) {
          H[j][k] += wt * xi[j] * xi[k];
        }
      }
    }
    for (let j = 0; j < d; j += 1) {
      g[j] += l2 * w[j];
      H[j][j] += l2;
      for (let k = 0; k < j; k += 1) H[j][k] = H[k][j];
    }
    const step = solveLinearSystem(H, g);
    let maxStep = 0;
    for (let j = 0; j < d; j += 1) {
      w[j] -= step[j];
      maxStep = Math.max(maxStep, Math.abs(step[j]));
    }
    if (maxStep < 1e-7) break;
  }
  return w;
}

export function fitOutOfFoldLogistic(rows, featureFn, outcomeFn, clusterKeyFn, nFolds = 5, l2 = 1e-3) {
  const clusters = [...new Set(rows.map((r) => String(clusterKeyFn(r))))].sort();
  const foldOfCluster = new Map();
  clusters.forEach((c, idx) => foldOfCluster.set(c, idx % nFolds));

  const preds = new Array(rows.length);
  for (let fold = 0; fold < nFolds; fold += 1) {
    const trainX = [];
    const trainY = [];
    const testIdx = [];
    for (let i = 0; i < rows.length; i += 1) {
      const f = foldOfCluster.get(String(clusterKeyFn(rows[i])));
      if (f === fold) {
        testIdx.push(i);
      } else {
        trainX.push(featureFn(rows[i]));
        trainY.push(outcomeFn(rows[i]));
      }
    }
    const w = fitLogistic(trainX, trainY, l2);
    for (const i of testIdx) {
      const x = featureFn(rows[i]);
      let z = 0;
      for (let j = 0; j < w.length; j += 1) z += w[j] * x[j];
      preds[i] = sigmoid(z);
    }
  }
  return preds;
}
