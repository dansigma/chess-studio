# SIG-1628: Preparação v2 Practical Value Backtest

## Plain-Language Summary

- **Does practical value help?** **Yes, modestly overall, and most clearly at lower ratings.** Across 762 real classical opening concessions (plies 8–30, 15–150 cp), `practicalValue` (expected score over the mini-repertoire tree) improves over plain band-calibrated Stockfish expected score (`sfExpectedScore`, `combinedChances`) by **-0.0012 log loss** (95% CI `[-0.0043, +0.0018]`) and **-0.0006 Brier score** (`[-0.0020, +0.0007]`).
- **At which ratings?** The gain is largest in **2000–2200** (`Δ log loss = -0.0023`, `Δ Brier = -0.0010`), smaller in **2200–2400** (`Δ log loss = -0.0008`, `Δ Brier = -0.0005`), and near zero at **2400+** (`Δ log loss = -0.0003`, `Δ Brier = 0.0000`). This matches the design hypothesis that opponent human-error trees add the most signal at lower ratings, though 95% CIs cross zero at N = 762.
- **Do "chance he keeps the advantage" metrics add further predictive power?** Out-of-fold logistic models adding `findPathChance` (`Δ LL = +0.0027`) or `expectedOpponentError` (`Δ LL = +0.0003`) to `logit(sfExpectedScore)` do **not** beat `practicalValue` or `sfExpectedScore` alone; `practicalValue` already captures the tree's opponent-error signal without out-of-fold variance.
- **How do the baselines compare?** Both baselines perform worse than `sfExpectedScore` and `practicalValue`: "always engine main line" has `+0.0045` worse log loss (`obs - main = -0.0438`), and the legacy Surpresas 1-ply `weapon-search` scoring (`expectedScore(wdl) + 0.5 * lambda`) has `+0.0567` worse log loss (`95% CI [+0.0320, +0.0881]`) due to uncalibrated Stockfish WDL tails.
- **Recommended Prática concession cap:** **Keep 60 cp** (within the 50–70 cp design range). Concessions of 50–60 cp still show positive practical resilience (`obs - sf = +0.097`, `obs - main = +0.040`), whereas immediately above 60 cp (`60–70 cp` and `70–100 cp`), `obs - main` drops to `-0.064` and `-0.096` and zero `60–70 cp` events cleared the `0.015 E` practical-gain gate.

---

## Methodology & Evaluation Budget

- **Data source:** Base XD v5 (`~/data/xd-database/out/v5/`), classical OTB games from **2024 onward** (`date >= 2024-01-01`), both players rated **≥ 2000**, `|WhiteElo - BlackElo| ≤ 200`, valid decisive/drawn result (`1-0`, `1/2-1/2`, `0-1`), and both players present in the FIDE player index.
- **No future leakage:** For each event, the opponent model (`buildOpponentTree`) uses **only** the opponent's games dated strictly before the event game (`date < event.date`, up to 200 most recent games), with 18-month recency half-life as in SIG-1552.
- **Event sample:** **762 events** across **714 unique conceding players** and **714 unique opponents** (max 4 events per conceding player, plies 8–30). Pre-screening used Stockfish 19 depth 8 (`multipv=5`), and every confirmed event's pre-move (`preFen`) and post-concession (`postFen`) positions were evaluated at full `budget: "search"` (Stockfish 19 depth 20, `multipv=5` + Full Maia3-23M stack).
- **Pooling rule for rare cells:** Because rare high-concession cells had `< 30` events (`2000–2200:100–150` `n=23`, `2200–2400:100–150` `n=17`, `2400+:60–100` `n=25`, `2400+:100–150` `n=10`), we report both the unpooled cells and a pooled **`60–150 cp`** bucket wherever a cell has `n < 30`, with exact `n` shown for every cell.
- **Reduced tree evaluation budget:** To complete 762 trees within ~45 minutes of service throughput, `evaluate-trees.mjs` ran `developMiniRepertoire` with **`skipDeepLeaf: true`** (no depth-30 leaves), **`tree-depth = 14`**, **`maxOurMoves = 3`**, **`minHisMovesBeforeSettle = 3`**, **`policyCoverage = 0.80`**, **`minReachProb = 0.05`**, and **`maxRepliesPerNode = 3`** (while keeping depth-20 `search` evals at `preFen` and `postFen`). Total cost: **10,179 HTTP eval calls** in **2,631 s** (mean **14.4 eval calls per tree**).
- **Confidence intervals:** 1,000-replicate **player-clustered bootstrap** grouped by `concedingFideId`, matching SIG-1552. Out-of-fold logistic models use 5-fold player-grouped cross-validation.

---

## 1. Overall Predictor Performance & Baselines (N = 762)

Outcome is the real game score from the conceding side's POV (`1.0` win, `0.5` draw, `0.0` loss). Mean observed score is **0.4751** vs mean `sfExpectedScore` **0.4750** (`obs - sf = +0.0001`, 95% CI `[-0.0279, +0.0288]`).

| Predictor | Log Loss (95% CI) | Δ Log Loss vs SF (95% CI) | Brier (95% CI) | Δ Brier vs SF (95% CI) |
| --- | ---: | ---: | ---: | ---: |
| SF Expected Score (`combinedChances`) | 0.6655 [0.6534, 0.6768] | +0.0000 [0.0000, 0.0000] | 0.1462 [0.1370, 0.1560] | +0.0000 [0.0000, 0.0000] |
| **Practical Value** (mini-repertoire tree) | **0.6643** [0.6526, 0.6753] | **-0.0012** [-0.0043, 0.0018] | **0.1456** [0.1365, 0.1547] | **-0.0006** [-0.0020, 0.0007] |
| Engine Main Line (SF pre-move best) | 0.6700 [0.6584, 0.6810] | +0.0045 [-0.0026, 0.0113] | 0.1483 [0.1393, 0.1580] | +0.0021 [-0.0012, 0.0053] |
| Surpresas `weapon-search` (1-ply WDL + 0.5λ) | 0.7222 [0.6891, 0.7589] | +0.0567 [0.0320, 0.0881] | 0.1591 [0.1478, 0.1717] | +0.0129 [0.0075, 0.0179] |
| OOF Logistic (`logit(SF)`) | 0.6668 [0.6529, 0.6803] | +0.0013 [-0.0007, 0.0034] | 0.1467 [0.1374, 0.1567] | +0.0005 [-0.0003, 0.0014] |
| OOF Logistic (`logit(SF) + findPathChance`) | 0.6682 [0.6540, 0.6815] | +0.0027 [0.0003, 0.0051] | 0.1474 [0.1379, 0.1574] | +0.0012 [0.0002, 0.0023] |
| OOF Logistic (`logit(SF) + expOppError`) | 0.6658 [0.6520, 0.6790] | +0.0003 [-0.0028, 0.0034] | 0.1462 [0.1368, 0.1560] | +0.0001 [-0.0013, 0.0015] |
| OOF Logistic (`logit(SF) + both`) | 0.6674 [0.6538, 0.6809] | +0.0019 [-0.0014, 0.0050] | 0.1470 [0.1375, 0.1571] | +0.0008 [-0.0006, 0.0022] |

*Note on Surpresas `weapon-search` baseline:* Evaluated using the exact 1-ply `difficulty()` + `expectedScore(wdl, "balanced")` + `REGRET_CALIBRATION_FACTOR = 0.5` formula from `src/lib/prep/opponent-model.ts` on the post-concession `search` evaluation (rather than running the legacy multi-ply rollout against the legacy opening-prep table).

---

## 2. Performance by Rating Band & Concession Bucket

### By Rating Band

| Band | N | Obs | SF | PV | Obs - SF (95% CI) | SF LL | PV LL | Δ LL (PV - SF) (95% CI) | SF Brier | PV Brier |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 2000–2200 | 277 | 0.489 | 0.494 | 0.503 | -0.005 [-0.054, 0.041] | 0.6644 | **0.6621** | **-0.0023** [-0.0077, 0.0028] | 0.1670 | **0.1660** |
| 2200–2400 | 258 | 0.517 | 0.473 | 0.480 | +0.045 [0.001, 0.088] | 0.6623 | **0.6616** | **-0.0008** [-0.0054, 0.0041] | 0.1378 | **0.1373** |
| 2400+ | 227 | 0.410 | 0.454 | 0.459 | -0.044 [-0.091, 0.002] | 0.6704 | 0.6701 | -0.0003 [-0.0045, 0.0044] | 0.1302 | 0.1302 |

### By Concession Bucket

| Bucket (cp) | N | Obs | SF | Main | PV | Obs - SF (95% CI) | Obs - Main (95% CI) | SF LL | PV LL | Δ LL (PV - SF) (95% CI) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 15–30 | 300 | 0.480 | 0.495 | 0.517 | 0.501 | -0.015 [-0.058, 0.026] | -0.037 [-0.080, 0.004] | 0.6764 | 0.6762 | -0.0002 [-0.0031, 0.0027] |
| 30–60 | 292 | 0.500 | 0.476 | 0.518 | 0.483 | +0.024 [-0.018, 0.071] | -0.018 [-0.060, 0.028] | 0.6591 | 0.6570 | -0.0021 [-0.0063, 0.0021] |
| 60–100 | 120 | 0.442 | 0.453 | 0.527 | 0.462 | -0.011 [-0.085, 0.060] | -0.085 [-0.159, -0.012] | 0.6696 | 0.6699 | +0.0004 [-0.0102, 0.0112] |
| 100–150 | 50 | 0.380 | 0.404 | 0.512 | 0.414 | -0.024 [-0.124, 0.086] | -0.132 [-0.233, -0.022] | 0.6275 | 0.6216 | -0.0059 [-0.0235, 0.0111] |
| **60–150 (pooled)** | **170** | **0.424** | **0.439** | **0.522** | **0.448** | **-0.015 [-0.073, 0.047]** | **-0.099 [-0.157, -0.038]** | **0.6572** | **0.6557** | **-0.0015 [-0.0108, 0.0078]** |

---

## 3. Observed Minus SF-Predicted Score by Band × Concession Bucket

| Band | Bucket (cp) | N | Obs | SF | Obs - SF (95% CI) | Obs - Main (95% CI) |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 2000–2200 | 15–30 | 100 | 0.515 | 0.518 | -0.003 [-0.082, 0.071] | -0.028 [-0.105, 0.046] |
| 2000–2200 | 30–60 | 100 | 0.535 | 0.497 | +0.038 [-0.040, 0.119] | -0.000 [-0.079, 0.080] |
| 2000–2200 | 60–100 *(unpooled)* | 54 | 0.463 | 0.493 | -0.030 [-0.139, 0.091] | -0.098 [-0.205, 0.026] |
| 2000–2200 | 100–150 *(unpooled, n<30)* | 23 | 0.239 | 0.383 | -0.144 [-0.286, 0.022] | -0.239 [-0.381, -0.074] |
| 2000–2200 | **60–150 (pooled)** | **77** | **0.396** | **0.460** | **-0.064 [-0.153, 0.026]** | **-0.140 [-0.230, -0.051]** |
| 2200–2400 | 15–30 | 100 | 0.525 | 0.488 | +0.037 [-0.035, 0.108] | +0.017 [-0.054, 0.087] |
| 2200–2400 | 30–60 | 100 | 0.550 | 0.474 | +0.076 [0.004, 0.150] | +0.034 [-0.039, 0.108] |
| 2200–2400 | 60–100 *(unpooled)* | 41 | 0.415 | 0.433 | -0.019 [-0.121, 0.095] | -0.086 [-0.190, 0.028] |
| 2200–2400 | 100–150 *(unpooled, n<30)* | 17 | 0.529 | 0.466 | +0.063 [-0.096, 0.223] | -0.040 [-0.201, 0.121] |
| 2200–2400 | **60–150 (pooled)** | **58** | **0.448** | **0.443** | **+0.005 [-0.082, 0.098]** | **-0.073 [-0.161, 0.019]** |
| 2400+ | 15–30 | 100 | 0.400 | 0.478 | -0.078 [-0.141, -0.012] | -0.102 [-0.165, -0.038] |
| 2400+ | 30–60 | 92 | 0.408 | 0.454 | -0.047 [-0.119, 0.022] | -0.094 [-0.165, -0.025] |
| 2400+ | 60–100 *(unpooled, n<30)* | 25 | 0.440 | 0.400 | +0.040 [-0.125, 0.203] | -0.054 [-0.213, 0.111] |
| 2400+ | 100–150 *(unpooled, n<30)* | 10 | 0.450 | 0.346 | +0.104 [-0.173, 0.413] | -0.040 [-0.308, 0.264] |
| 2400+ | **60–150 (pooled)** | **35** | **0.443** | **0.385** | **+0.058 [-0.072, 0.194]** | **-0.050 [-0.180, 0.088]** |

---

## 4. Calibration Tables (Predicted vs Observed by Decile)

### SF Expected Score (`combinedChances`)

| Decile | N | Range | Pred | Obs | Obs - Pred |
| ---: | ---: | --- | ---: | ---: | ---: |
| 1 | 76 | 0.094–0.356 | 0.278 | 0.296 | +0.018 |
| 2 | 76 | 0.357–0.406 | 0.386 | 0.395 | +0.009 |
| 3 | 76 | 0.406–0.440 | 0.423 | 0.329 | -0.094 |
| 4 | 76 | 0.440–0.462 | 0.452 | 0.500 | +0.048 |
| 5 | 77 | 0.462–0.481 | 0.472 | 0.416 | -0.056 |
| 6 | 76 | 0.482–0.500 | 0.491 | 0.461 | -0.031 |
| 7 | 76 | 0.500–0.519 | 0.510 | 0.526 | +0.016 |
| 8 | 76 | 0.519–0.543 | 0.529 | 0.539 | +0.011 |
| 9 | 76 | 0.543–0.583 | 0.561 | 0.586 | +0.025 |
| 10 | 77 | 0.584–0.809 | 0.647 | 0.701 | +0.055 |

### Practical Value (`practicalValue`)

| Decile | N | Range | Pred | Obs | Obs - Pred |
| ---: | ---: | --- | ---: | ---: | ---: |
| 1 | 76 | 0.115–0.357 | 0.289 | 0.316 | +0.026 |
| 2 | 76 | 0.359–0.407 | 0.386 | 0.362 | -0.024 |
| 3 | 76 | 0.408–0.443 | 0.424 | 0.336 | -0.088 |
| 4 | 76 | 0.443–0.467 | 0.456 | 0.434 | -0.022 |
| 5 | 77 | 0.467–0.489 | 0.478 | 0.468 | -0.011 |
| 6 | 76 | 0.490–0.505 | 0.498 | 0.480 | -0.018 |
| 7 | 76 | 0.505–0.526 | 0.515 | 0.520 | +0.005 |
| 8 | 76 | 0.526–0.551 | 0.537 | 0.546 | +0.009 |
| 9 | 76 | 0.553–0.597 | 0.573 | 0.605 | +0.033 |
| 10 | 77 | 0.598–0.861 | 0.661 | 0.682 | +0.021 |

### Surpresas `weapon-search` Baseline (1-ply WDL + 0.5λ)

| Decile | N | Range | Pred | Obs | Obs - Pred |
| ---: | ---: | --- | ---: | ---: | ---: |
| 1 | 76 | 0.000–0.227 | 0.098 | 0.355 | +0.257 |
| 2 | 76 | 0.258–0.404 | 0.348 | 0.336 | -0.013 |
| 3 | 76 | 0.405–0.457 | 0.433 | 0.441 | +0.007 |
| 4 | 76 | 0.457–0.478 | 0.468 | 0.388 | -0.080 |
| 5 | 77 | 0.479–0.491 | 0.486 | 0.532 | +0.047 |
| 6 | 76 | 0.491–0.500 | 0.496 | 0.559 | +0.063 |
| 7 | 76 | 0.501–0.507 | 0.504 | 0.421 | -0.083 |
| 8 | 76 | 0.507–0.524 | 0.514 | 0.553 | +0.038 |
| 9 | 76 | 0.524–0.585 | 0.545 | 0.533 | -0.012 |
| 10 | 77 | 0.588–1.000 | 0.737 | 0.630 | -0.107 |

---

## 5. Tuning the Prática Concession Cap (Design Range: 50–70 cp)

### Fine-Grained Concession Bins

| Range (cp) | N | Obs - SF (95% CI) | Obs - Main (95% CI) | Rec N (`gain >= 0.015`) | Rec Obs - Main (95% CI) |
| --- | ---: | ---: | ---: | ---: | ---: |
| 15–30 | 300 | -0.015 [-0.058, 0.026] | -0.037 [-0.080, 0.004] | 8 | +0.030 [-0.152, 0.200] |
| 30–50 | 233 | +0.006 [-0.044, 0.055] | -0.033 [-0.083, 0.017] | 7 | -0.039 [-0.259, 0.208] |
| 50–60 | 59 | **+0.097** [0.009, 0.187] | **+0.040** [-0.050, 0.132] | 1 | -0.277 [-0.277, -0.277] |
| 60–70 | 41 | -0.005 [-0.133, 0.106] | -0.064 [-0.187, 0.045] | 0 | — |
| 70–100 | 79 | -0.015 [-0.103, 0.074] | -0.096 [-0.185, -0.009] | 1 | -0.362 [-0.362, -0.362] |
| 100–150 | 50 | -0.024 [-0.124, 0.086] | -0.132 [-0.233, -0.022] | 1 | -0.121 [-0.121, -0.121] |

### Cumulative Cap Sweep (`concessionCp <= Cap`)

| Cap (cp) | N | Rec N (`gain >= 0.015`) | Rec Share | Rec Loss Rate (`0.0`) | Rec Obs - Main (95% CI) | Rec Obs - SF (95% CI) |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 30 | 317 | 9 | 2.8% | 22.2% | -0.003 [-0.176, 0.155] | +0.008 [-0.167, 0.167] |
| 40 | 446 | 12 | 2.7% | 33.3% | -0.010 [-0.196, 0.172] | +0.001 [-0.181, 0.182] |
| 50 | 537 | 15 | 2.8% | 26.7% | -0.002 [-0.157, 0.135] | +0.012 [-0.137, 0.149] |
| 55 | 568 | 15 | 2.6% | 26.7% | -0.002 [-0.157, 0.135] | +0.012 [-0.137, 0.149] |
| **60** | **598** | **16** | **2.7%** | **31.3%** | **-0.020 [-0.165, 0.122]** | **-0.005 [-0.148, 0.136]** |
| 65 | 621 | 16 | 2.6% | 31.3% | -0.020 [-0.165, 0.122] | -0.005 [-0.148, 0.136] |
| 70 | 636 | 16 | 2.5% | 31.3% | -0.020 [-0.165, 0.122] | -0.005 [-0.148, 0.136] |
| 80 | 674 | 17 | 2.5% | 35.3% | -0.040 [-0.180, 0.094] | -0.021 [-0.158, 0.113] |
| 100 | 716 | 17 | 2.4% | 35.3% | -0.040 [-0.180, 0.094] | -0.021 [-0.158, 0.113] |
| 150 | 762 | 18 | 2.4% | 38.9% | -0.044 [-0.183, 0.092] | -0.025 [-0.161, 0.110] |

**Recommendation: Keep the Prática concession cap at `60 cp`.**
1. In the `50–60 cp` bin (`n = 59`), conceding players still outperformed SF expectation (`+0.097`, 95% CI `[+0.009, +0.187]`) and held even against the engine main line (`+0.040`).
2. Immediately above `60 cp` (`60–70 cp`, `n = 41`), `obs - main` turns negative (`-0.064`) and zero events cleared `practicalGain >= 0.015`. Above `70 cp`, `obs - main` worsens further (`-0.096` at `70–100 cp`, `-0.132` at `100–150 cp`).
3. Thus `60 cp` sits right at the empirical boundary where practical complications still compensate for objective concessions without admitting the steep score drop seen above `60 cp`.

---

## Reproducibility

```bash
# 1. Sample events from XD v5 (requires eval service on http://127.0.0.1:8765)
node --import ./scripts/test-resolve.mjs scripts/prep-v2/backtest/sample-events.mjs --per-cell 100

# 2. Evaluate mini-repertoire trees (reduced backtest budget, no depth-30 leaves)
node --import ./scripts/test-resolve.mjs scripts/prep-v2/backtest/evaluate-trees.mjs \
  --events scripts/prep-v2/backtest/.cache/events-with-evals.jsonl \
  --out scripts/prep-v2/backtest/results.jsonl \
  --tree-depth 14 --max-our-moves 3 --policy-coverage 0.80 --min-reach-prob 0.05 --max-replies 3 --concurrency 12

# 3. Compute metrics & bootstrap CIs
node --import ./scripts/test-resolve.mjs scripts/prep-v2/backtest/analyze.mjs
node --import ./scripts/test-resolve.mjs scripts/prep-v2/backtest/render-report.mjs
```
