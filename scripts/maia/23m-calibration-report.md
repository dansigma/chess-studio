# Maia-3 23M INT8 Calibration & Re-Rank Report (SIG-1538)

Run on 2026-11-29 UTC using `LumbrasGigabase_OTB_Complete.pgn`, `maia3-23m-int8-per-channel.onnx` (25,483,273 bytes), and `stockfish-19`.
Seed 1503, requested 20,000 games per band, keeping the existing `band → modelElo` mapping (`2300, 2500, 2700, 2900, 2900`).

## 1. Classical Draw Calibration (`scripts/maia/calibrate.py`)

Only the material-phase draw factor `exp(drawBias + drawSlope * phase)` was re-fit (keeping `modelElo` fixed via `--model-elos 2300,2500,2700,2900,2900`).
5M baseline used 6,000 games/band (4,800 fit / 1,200 held); 23M INT8 used 20,000 games/band (16,000 fit / 4,000 held).

| Band | `modelElo` | 5M `drawBias` | 5M `drawSlope` | 23M INT8 `drawBias` | 23M INT8 `drawSlope` | 23M Constant factor |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1800 | 2300 | 0.529 | 1.385 | 0.534 | 1.392 | 4.057 |
| 2000 | 2500 | 0.540 | 1.407 | 0.618 | 1.274 | 4.217 |
| 2200 | 2700 | 0.398 | 1.467 | 0.482 | 1.409 | 4.116 |
| 2400 | 2900 | -0.665 | 1.627 | -0.319 | 1.048 | 1.480 |
| 2600 | 2900 | -0.448 | 1.271 | -0.248 | 0.830 | 1.337 |

### Held-out Classical Value Head (23M INT8, 20,000 games/band)

| Band | Positions | Observed draw | Raw draw | Phase draw | Constant draw | Raw loss | Phase loss | Constant loss | Phase within 3 pp? |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 1800 | 26,830 | 27.77% | 9.65% | 26.76% | 26.73% | 1.0564 | 0.8926 | 0.9067 | Yes |
| 2000 | 26,966 | 32.21% | 11.75% | 32.53% | 32.42% | 1.0899 | 0.9122 | 0.9265 | Yes |
| 2200 | 27,849 | 39.46% | 15.38% | 39.11% | 39.05% | 1.1104 | 0.9056 | 0.9209 | Yes |
| 2400 | 27,626 | 46.44% | 39.70% | 47.80% | 47.85% | 0.8828 | 0.8631 | 0.8722 | Yes |
| 2600 | 29,277 | 47.14% | 41.58% | 47.62% | 47.58% | 0.8879 | 0.8727 | 0.8805 | Yes |

## 2. Combined Maia + Stockfish Calibration (`scripts/maia/calibrate_combined.py`)

Both 5M and 23M INT8 were evaluated on the exact same event-clustered held-out split (20,000 games/band, seed 1503, 1,000 event-bootstrap resamples) and Stockfish depth-16 cache (`/home/danilo/data/maia/cache/stockfish_cache.jsonl`). Maia 23M outputs were cached separately in `/home/danilo/data/maia/cache/maia_cache_23m_int8.jsonl`.

### Held-out Log Loss (23M INT8 vs 5M, 95% Event-Bootstrap CI)

| Band | Held Pos | 5M Classical `(b)` | 23M Classical `(b)` | Δ `(b)` | 5M Combined d16 `(d)` | 23M Combined d16 `(d)` | Δ `(d)` |
| --- | ---: | --- | --- | ---: | --- | --- | ---: |
| 1800 | 11,619 | 0.9082 [0.8965, 0.9201] | 0.8956 [0.8840, 0.9080] | -0.0126 | 0.8404 [0.8243, 0.8565] | 0.8370 [0.8212, 0.8536] | -0.0034 |
| 2000 | 11,605 | 0.9295 [0.9199, 0.9399] | 0.9170 [0.9068, 0.9285] | -0.0125 | 0.8488 [0.8335, 0.8639] | 0.8458 [0.8301, 0.8612] | -0.0030 |
| 2200 | 11,556 | 0.9361 [0.9255, 0.9477] | 0.9169 [0.9058, 0.9292] | -0.0192 | 0.8377 [0.8193, 0.8571] | 0.8349 [0.8162, 0.8540] | -0.0028 |
| 2400 | 11,360 | 0.8894 [0.8767, 0.9022] | 0.8642 [0.8501, 0.8792] | -0.0252 | 0.7868 [0.7676, 0.8044] | 0.7858 [0.7668, 0.8040] | -0.0010 |
| 2600 | 11,514 | 0.8988 [0.8831, 0.9161] | 0.8770 [0.8605, 0.8935] | -0.0218 | 0.8000 [0.7784, 0.8236] | 0.7995 [0.7784, 0.8227] | -0.0005 |

### Held-out Draw Rate (23M INT8 vs 5M, 95% Event-Bootstrap CI)

| Band | Observed | 5M Classical `(b)` | 23M Classical `(b)` | 5M Combined d16 `(d)` | 23M Combined d16 `(d)` | 23M `b` / `d` within 3 pp? |
| --- | --- | --- | --- | --- | --- | --- |
| 1800 | 26.84% [25.32%, 28.33%] | 26.40% [26.07%, 26.73%] | 26.73% [26.38%, 27.09%] | 26.97% [26.47%, 27.48%] | 27.01% [26.49%, 27.52%] | Yes / Yes |
| 2000 | 31.18% [29.53%, 32.74%] | 32.32% [32.02%, 32.64%] | 32.77% [32.45%, 33.12%] | 33.22% [32.71%, 33.72%] | 33.24% [32.73%, 33.75%] | Yes / Yes |
| 2200 | 40.01% [38.30%, 41.88%] | 37.63% [37.27%, 37.98%] | 39.41% [39.04%, 39.78%] | 39.63% [39.01%, 40.21%] | 39.64% [39.02%, 40.21%] | Yes / Yes |
| 2400 | 47.11% [45.19%, 48.98%] | 46.03% [45.62%, 46.45%] | 47.60% [47.10%, 48.13%] | 47.49% [46.83%, 48.15%] | 47.62% [46.96%, 48.30%] | Yes / Yes |
| 2600 | 46.41% [43.91%, 48.74%] | 47.02% [46.44%, 47.55%] | 47.39% [46.68%, 48.10%] | 47.38% [46.44%, 48.25%] | 47.37% [46.46%, 48.27%] | Yes / Yes |

### Held-out Per-Class ECE (11 Bins, 23M INT8 vs 5M)

| Band | 5M `(b)` W / D / B | 23M `(b)` W / D / B | 5M `(d)` W / D / B | 23M `(d)` W / D / B |
| --- | --- | --- | --- | --- |
| 1800 | 0.0521 / 0.0234 / 0.0595 | 0.0543 / 0.0287 / 0.0585 | 0.0114 / 0.0141 / 0.0184 | 0.0127 / 0.0121 / 0.0198 |
| 2000 | 0.0456 / 0.0342 / 0.0522 | 0.0450 / 0.0321 / 0.0502 | 0.0266 / 0.0269 / 0.0254 | 0.0234 / 0.0281 / 0.0234 |
| 2200 | 0.0448 / 0.0380 / 0.0531 | 0.0485 / 0.0273 / 0.0585 | 0.0225 / 0.0202 / 0.0278 | 0.0230 / 0.0177 / 0.0243 |
| 2400 | 0.0358 / 0.0212 / 0.0380 | 0.0269 / 0.0197 / 0.0365 | 0.0254 / 0.0244 / 0.0192 | 0.0252 / 0.0245 / 0.0162 |
| 2600 | 0.0276 / 0.0178 / 0.0231 | 0.0303 / 0.0105 / 0.0302 | 0.0207 / 0.0316 / 0.0213 | 0.0179 / 0.0286 / 0.0210 |

## 3. Depth-10 Stockfish Re-Rank: Shared `w` vs Per-Band `w` (23M INT8)

At the shared `tanh` scale `150` (`k = 5`, `depth = 10`), `w` was fit per band on the Lumbra fit half (`/home/danilo/data/maia/23m/rerank/maia_23m_int8_fit.jsonl`) and compared against the shared `w = -2.2549` on the eval half (`/home/danilo/data/maia/23m/rerank/maia_23m_int8_eval.jsonl`, N = 12,502 positions across 2,938 event clusters; 1,000 event-bootstrap resamples, seed 1503).

| Band | `N` (clusters) | Per-band `w` | Shared Top-1 [95% CI] | Per-band Top-1 [95% CI] | Δ Top-1 [95% CI] | Shared Mean LP [95% CI] | Per-band Mean LP [95% CI] | Δ Mean LP [95% CI] |
| --- | ---: | ---: | --- | --- | --- | --- | --- | --- |
| 1800 | 2,501 (653) | -1.4079 | 58.34% [56.45%, 60.12%] | 57.74% [55.89%, 59.49%] | -0.60 pp [-1.29, +0.00] | -1.3323 [-1.3898, -1.2743] | -1.3248 [-1.3807, -1.2683] | +0.0075 [+0.0004, +0.0142] |
| 2000 | 2,500 (667) | -1.9477 | 57.40% [55.41%, 59.31%] | 57.44% [55.49%, 59.46%] | +0.04 pp [-0.34, +0.44] | -1.3051 [-1.3637, -1.2457] | -1.3026 [-1.3612, -1.2443] | +0.0025 [+0.0002, +0.0048] |
| 2200 | 2,500 (679) | -2.3578 | 58.00% [55.92%, 59.76%] | 58.08% [56.02%, 59.87%] | +0.08 pp [-0.12, +0.27] | -1.2665 [-1.3256, -1.2110] | -1.2661 [-1.3253, -1.2101] | +0.0004 [-0.0003, +0.0011] |
| 2400 | 2,500 (631) | -2.9833 | 59.16% [57.22%, 61.07%] | 59.48% [57.50%, 61.43%] | +0.32 pp [-0.16, +0.81] | -1.2441 [-1.2983, -1.1912] | -1.2398 [-1.2970, -1.1861] | +0.0043 [+0.0002, +0.0084] |
| 2600 | 2,501 (380) | -3.0043 | 61.78% [59.72%, 63.98%] | 62.50% [60.54%, 64.65%] | +0.72 pp [+0.16, +1.24] | -1.1639 [-1.2208, -1.1074] | -1.1543 [-1.2119, -1.0972] | +0.0096 [+0.0055, +0.0137] |
| **Overall** | **12,502 (2,938)** | — | **58.93% [58.02%, 59.88%]** | **59.05% [58.12%, 59.96%]** | **+0.11 pp [-0.09, +0.33]** | **-1.2624 [-1.2877, -1.2371]** | **-1.2575 [-1.2829, -1.2320]** | **+0.0048 [+0.0030, +0.0068]** |

Per-band `w` improves overall eval-half top-1 accuracy (+0.11 pp) and mean log-prob (+0.0048, 95% CI `[+0.0030, +0.0068]`), so per-band `w` is shipped in `src/engine/maia/classical-rerank.ts` (`MAIA_CLASSICAL_RERANK_23M_INT8_BY_BAND`) and resolved by rating in `src/studio/MaiaLines.tsx`.

## 4. Runtime & Reproduction

- `scripts/maia/calibrate.py`: total 16,725.2 s (header pass 234.3 s, sample parsing 433.7 s, 8 single-threaded workers, batch size 128).
- `scripts/maia/calibrate_combined.py`: total 4,239.1 s (header pass 229.4 s, sample parsing 313.7 s, Stockfish cache load 1.7 s, Maia 3,692.2 s, fitting & bootstrap 1.9 s).

```sh
/home/danilo/data/maia/venv-calib/bin/python scripts/maia/calibrate.py \
  --pgn /home/danilo/data/xd-database/source/LumbrasGigabase_OTB_Complete.pgn \
  --model /home/danilo/data/maia/23m/maia3-23m-int8-per-channel.onnx \
  --seed 1503 --per-band 20000 \
  --model-elos 2300,2500,2700,2900,2900 \
  --out-ts src/engine/maia/classical-calibration.ts \
  --out-report 23m-classical-report.md

/home/danilo/data/maia/venv-calib/bin/python scripts/maia/calibrate_combined.py \
  --pgn /home/danilo/data/xd-database/source/LumbrasGigabase_OTB_Complete.pgn \
  --model /home/danilo/data/maia/23m/maia3-23m-int8-per-channel.onnx \
  --stockfish /home/danilo/data/stockfish/stockfish-19 \
  --cache-dir /home/danilo/data/maia/cache \
  --maia-cache maia_cache_23m_int8.jsonl \
  --seed 1503 --per-band 20000 \
  --model-elos 2300,2500,2700,2900,2900 \
  --out-ts src/engine/maia/classical-combined.ts \
  --out-report 23m-combined-report.md
```
