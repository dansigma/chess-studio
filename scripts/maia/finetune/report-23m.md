# Maia-3 23M classical fine-tune (SIG-1539)

## HumanFish Nov 2026 dev set

Top-1 and top-3 are legal-move match rates. Brackets show 95% intervals from 1,000 paired tournament-cluster bootstrap resamples (seed 1503). Deltas are percentage points (pp) versus the SIG-1537 base INT8 classical-mapped predictions.

### Overall (3,196 positions, 13 tournaments)

| Model | Elo | Top-1 | Top-3 | Δ top-1 (pp) | Δ top-3 (pp) |
| --- | --- | --- | --- | --- | --- |
| Base 23M INT8 | Classical | 57.04% [55.19%, 58.81%] | 85.98% [84.65%, 88.15%] | — | — |
| 32k FP32 | Raw FIDE | 58.98% [57.53%, 60.83%] | 86.64% [85.59%, 88.66%] | +1.94 [+1.34, +2.94] | +0.66 [+0.12, +1.46] |
| 32k FP32 | Classical | 58.89% [57.32%, 60.76%] | 86.39% [85.23%, 88.62%] | +1.85 [+1.19, +2.88] | +0.41 [-0.04, +1.31] |
| 32k INT8 | Raw FIDE | 58.54% [57.14%, 60.06%] | 86.61% [85.48%, 88.52%] | +1.50 [+0.80, +2.28] | +0.63 [+0.19, +1.34] |
| 32k INT8 | Classical | 58.48% [56.81%, 60.36%] | 86.11% [84.92%, 88.30%] | +1.44 [+0.90, +2.32] | +0.13 [-0.33, +1.02] |
| 10k FP32 | Raw FIDE | 58.14% [56.77%, 59.99%] | 86.51% [85.57%, 88.43%] | +1.10 [+0.27, +2.38] | +0.53 [-0.16, +1.48] |
| 10k FP32 | Classical | 57.92% [56.45%, 59.49%] | 86.42% [85.43%, 88.34%] | +0.88 [+0.13, +1.86] | +0.44 [-0.12, +1.16] |
| 10k INT8 | Raw FIDE | 57.63% [56.21%, 59.17%] | 86.64% [85.49%, 88.91%] | +0.59 [-0.21, +1.69] | +0.66 [+0.00, +1.69] |
| 10k INT8 | Classical | 58.04% [56.62%, 59.68%] | 86.36% [85.38%, 88.24%] | +1.00 [+0.26, +1.89] | +0.38 [-0.17, +1.01] |

### Classical (1,828 positions, 9 tournaments)

| Model | Elo | Top-1 | Top-3 | Δ top-1 (pp) | Δ top-3 (pp) |
| --- | --- | --- | --- | --- | --- |
| Base 23M INT8 | Classical | 56.46% [53.63%, 59.17%] | 85.45% [83.74%, 87.85%] | — | — |
| 32k FP32 | Raw FIDE | 58.92% [56.70%, 61.49%] | 86.71% [85.27%, 89.06%] | +2.46 [+1.87, +3.33] | +1.26 [+0.74, +2.65] |
| 32k FP32 | Classical | 58.86% [56.19%, 61.59%] | 86.49% [84.91%, 88.87%] | +2.41 [+1.85, +3.26] | +1.04 [+0.44, +2.61] |
| 32k INT8 | Raw FIDE | 58.32% [55.67%, 60.44%] | 86.38% [84.91%, 88.36%] | +1.86 [+1.00, +2.26] | +0.93 [+0.17, +2.58] |
| 32k INT8 | Classical | 58.21% [55.55%, 60.97%] | 86.16% [84.50%, 88.45%] | +1.75 [+0.86, +2.84] | +0.71 [+0.13, +2.33] |
| 10k FP32 | Raw FIDE | 58.04% [55.82%, 60.30%] | 86.87% [85.64%, 88.69%] | +1.59 [+0.33, +3.01] | +1.42 [+0.72, +2.55] |
| 10k FP32 | Classical | 58.10% [55.87%, 60.20%] | 86.76% [85.35%, 88.91%] | +1.64 [+0.74, +2.22] | +1.31 [+0.82, +2.20] |
| 10k INT8 | Raw FIDE | 57.33% [55.29%, 59.32%] | 87.04% [85.40%, 89.29%] | +0.88 [-0.77, +2.37] | +1.59 [+0.95, +3.13] |
| 10k INT8 | Classical | 57.99% [55.50%, 60.23%] | 86.54% [85.21%, 88.58%] | +1.53 [+0.63, +2.35] | +1.09 [+0.50, +1.75] |

### Rapid (648 positions, 4 tournaments)

| Model | Elo | Top-1 | Top-3 | Δ top-1 (pp) | Δ top-3 (pp) |
| --- | --- | --- | --- | --- | --- |
| Base 23M INT8 | Classical | 54.63% [46.67%, 56.55%] | 86.57% [83.99%, 88.89%] | — | — |
| 32k FP32 | Raw FIDE | 56.48% [53.33%, 57.89%] | 85.65% [82.67%, 88.22%] | +1.85 [+1.15, +6.67] | -0.93 [-2.16, +0.26] |
| 32k FP32 | Classical | 56.94% [54.09%, 59.56%] | 85.49% [81.41%, 90.00%] | +2.31 [+1.63, +10.00] | -1.08 [-2.67, +3.33] |
| 32k INT8 | Raw FIDE | 56.48% [53.88%, 58.77%] | 85.96% [82.43%, 90.00%] | +1.85 [+0.91, +10.00] | -0.62 [-1.67, +3.33] |
| 32k INT8 | Classical | 56.64% [53.33%, 58.48%] | 85.03% [81.41%, 90.00%] | +2.01 [+1.56, +6.67] | -1.54 [-2.67, +3.33] |
| 10k FP32 | Raw FIDE | 55.25% [46.67%, 57.94%] | 85.19% [82.31%, 87.80%] | +0.62 [-1.17, +2.19] | -1.39 [-3.33, -0.86] |
| 10k FP32 | Classical | 54.63% [46.67%, 56.15%] | 85.34% [81.97%, 88.39%] | +0.00 [-1.04, +1.23] | -1.23 [-3.33, -0.29] |
| 10k INT8 | Raw FIDE | 55.40% [40.00%, 57.84%] | 84.57% [81.29%, 87.50%] | +0.77 [-6.67, +1.46] | -2.01 [-3.40, -1.15] |
| 10k INT8 | Classical | 56.17% [50.00%, 57.74%] | 85.49% [81.97%, 88.69%] | +1.54 [+1.15, +3.33] | -1.08 [-3.33, +0.00] |

### Blitz (720 positions, 3 tournaments)

| Model | Elo | Top-1 | Top-3 | Δ top-1 (pp) | Δ top-3 (pp) |
| --- | --- | --- | --- | --- | --- |
| Base 23M INT8 | Classical | 60.69% [59.47%, 70.83%] | 86.81% [85.98%, 89.29%] | — | — |
| 32k FP32 | Raw FIDE | 61.39% [59.47%, 70.83%] | 87.36% [86.93%, 88.69%] | +0.69 [+0.00, +2.98] | +0.56 [-0.60, +0.95] |
| 32k FP32 | Classical | 60.69% [59.47%, 70.83%] | 86.94% [86.55%, 88.10%] | +0.00 [+0.00, +0.00] | +0.14 [-1.19, +0.57] |
| 32k INT8 | Raw FIDE | 60.97% [59.47%, 70.83%] | 87.78% [87.31%, 89.29%] | +0.28 [+0.00, +1.19] | +0.97 [+0.00, +1.33] |
| 32k INT8 | Classical | 60.83% [60.04%, 66.67%] | 86.94% [86.55%, 88.10%] | +0.14 [-4.17, +0.57] | +0.14 [-1.19, +0.57] |
| 10k FP32 | Raw FIDE | 60.97% [59.66%, 70.83%] | 86.81% [85.98%, 89.29%] | +0.28 [+0.00, +0.60] | +0.00 [+0.00, +0.00] |
| 10k FP32 | Classical | 60.42% [59.28%, 70.83%] | 86.53% [86.17%, 87.50%] | -0.28 [-0.60, +0.00] | -0.28 [-1.79, +0.19] |
| 10k INT8 | Raw FIDE | 60.42% [59.28%, 70.83%] | 87.50% [86.74%, 91.67%] | -0.28 [-0.60, +0.00] | +0.69 [+0.00, +4.17] |
| 10k INT8 | Classical | 59.86% [58.52%, 70.83%] | 86.67% [86.36%, 87.50%] | -0.83 [-0.95, +0.00] | -0.14 [-1.79, +0.38] |

## Lumbra SIG-1518 held-out positions

SIG-1536 site split, 12,503 fit and 12,502 eval positions. All models are per-channel INT8. Intervals use an event-clustered paired bootstrap, with the same seed and resample count as Nov.

| Model | Elo | Fit top-1 | Eval top-1 | Eval top-3 | Eval Δ top-1 (pp) | Eval Δ top-3 (pp) |
| --- | --- | --- | --- | --- | --- | --- |
| Base 23M INT8 | Classical | 54.95% [54.05%, 55.86%] | 55.30% [54.39%, 56.13%] | 83.15% [82.48%, 83.83%] | — | — |
| 32k INT8 | Raw FIDE | 56.83% [55.97%, 57.73%] | 57.31% [56.43%, 58.16%] | 84.75% [84.11%, 85.37%] | +2.02 [+1.53, +2.54] | +1.59 [+1.18, +2.02] |
| 32k INT8 | Classical | 55.95% [55.05%, 56.82%] | 56.77% [55.82%, 57.67%] | 84.45% [83.78%, 85.10%] | +1.48 [+0.91, +2.02] | +1.30 [+0.83, +1.78] |
| 10k INT8 | Raw FIDE | 56.26% [55.40%, 57.15%] | 56.90% [55.96%, 57.77%] | 84.22% [83.55%, 84.85%] | +1.61 [+1.10, +2.15] | +1.06 [+0.64, +1.48] |
| 10k INT8 | Classical | 55.35% [54.45%, 56.29%] | 56.57% [55.59%, 57.45%] | 83.94% [83.27%, 84.56%] | +1.27 [+0.74, +1.88] | +0.78 [+0.35, +1.23] |

**Elo decision.** Raw FIDE won on Lumbra fit top-1 for both checkpoints (32k 56.83% vs 55.95%, 10k 56.26% vs 55.35%). Raw uses both recorded ratings. Classical uses the sampled band for both inputs on Lumbra and maps each recorded rating on Nov, following SIG-1537. The mapping is 1800/2000/2200/2400/2600+ → 2300/2500/2700/2900/2900.

## Nov INT8 top-1 loss

| Checkpoint | Elo | FP32 | INT8 | INT8 − FP32 (pp) | Under 0.4 pp loss |
| --- | --- | --- | --- | --- | --- |
| 32k | Raw FIDE | 58.98% | 58.54% | -0.44 [-0.96, +0.00] | Fail |
| 32k | Classical | 58.89% | 58.48% | -0.41 [-0.74, -0.20] | Fail |
| 10k | Raw FIDE | 58.14% | 57.63% | -0.50 [-1.01, -0.21] | Fail |
| 10k | Classical | 57.92% | 58.04% | +0.13 [-0.24, +0.63] | Pass |

The 10k checkpoint **fails** the gate in the selected raw-FIDE mode (0.50 pp loss). It passes with classical mapping.

## Depth-10 Stockfish Lite re-rank

Top five candidates. One weight and transform per model, selected by mean played-move log probability on Lumbra fit only. All fits selected tanh with scale 150. The base reproduces SIG-1537 from its existing depth-10 caches. New scores used six workers and seeded caches.

| Set | INT8 model | Elo | Weight | Raw top-1 | Re-ranked top-1 | Re-rank Δ (pp) | Re-ranked Δ vs base (pp) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Lumbra eval | Base 23M | Classical | -2.2549 | 55.30% [54.39%, 56.13%] | 58.93% [58.01%, 59.78%] | +3.64 [+3.11, +4.18] | — |
| Lumbra eval | 32k | Raw FIDE | -2.0816 | 57.31% [56.43%, 58.16%] | 60.34% [59.46%, 61.16%] | +3.03 [+2.48, +3.57] | +1.41 [+0.93, +1.87] |
| Lumbra eval | 10k | Raw FIDE | -2.1461 | 56.90% [55.96%, 57.77%] | 60.25% [59.38%, 61.12%] | +3.35 [+2.78, +3.86] | +1.32 [+0.85, +1.77] |
| Nov dev | Base 23M | Classical | -2.2549 | 57.04% [55.19%, 58.81%] | 61.83% [59.97%, 63.96%] | +4.79 [+3.07, +6.44] | — |
| Nov dev | 32k | Raw FIDE | -2.0816 | 58.54% [57.14%, 60.06%] | 62.36% [60.71%, 64.41%] | +3.82 [+2.54, +5.15] | +0.53 [+0.07, +1.36] |
| Nov dev | 10k | Raw FIDE | -2.1461 | 57.63% [56.21%, 59.17%] | 62.33% [60.54%, 64.59%] | +4.69 [+3.24, +6.24] | +0.50 [+0.17, +1.14] |

The Lumbra split separates events within each band. Across bands, 130 event labels appear in both halves, with zero shared games. Excluding those labels leaves 11,769 eval positions. The 32k raw-FIDE INT8 gain over base is +2.00 [+1.45, +2.54] pp before re-ranking and +1.43 [+0.93, +1.91] pp after re-ranking.

Nov references are Toby 2 Accurate at 67.5% top-1 and the 5M fine-tune at 61.0% with depth 10 and 61.4% with depth 12.

## Training and export

Fine-tuned Maia-3 23M on the SIG-1523 Lumbra classical OTB shards with FIDE Elo. Used 32,000 steps at batch size 2,048 (one filtered pass), LR 1.5e-5 with 1,000 warmup steps and cosine decay to 0.1×, value-loss weight 0.25, and KL weight 0.05 to the frozen base. Sampling used Elo ≥ 1800, 20% retention below ply 10, at most 28 plies per game, 2× upsampling at Elo ≥ 2200, and opponent Elo set to mover Elo on 30% of rows. Selected by validation policy CE. Training took about 3 hours on a Vast.ai RTX 5090 (about US$1.80).

| Step | Validation top-1 | Validation policy CE |
| --- | --- | --- |
| 0 | 55.06% | 1.3204 |
| 10,000 | 58.59% | 1.1897 |
| 32,000 | 59.05% | 1.1777 |

Validation covered 100 batches at Elo ≥ 1800. Checkpoint SHA-256 verification passed. The FP32 exports from both exporter entry points were identical. Fixture parity passed at five ratings, with maximum absolute logit errors of 2.67e-5 (32k) and 3.43e-5 (10k). Both FP32 and per-channel INT8 models match the site FP32 ONNX input and output names, dimensions, and dtypes.

The [evaluation script](evaluate_23m.py) reproduces the tables’ metrics from the exports and base caches. It writes policy and re-rank summaries under `/home/danilo/data/maia/23m-ft/evaluation/`.

## Recommendation

Keep the base in production for now and carry forward the 32k per-channel INT8 checkpoint with raw FIDE and depth-10 re-ranking. It improves re-ranked top-1 by 1.41 pp on Lumbra eval and 0.53 pp on the Nov dev set. The 10k checkpoint fails the selected-mode INT8 gate, and the 32k checkpoint also slightly exceeds the same loss threshold. The raw-FIDE test had both players’ ratings. Verify the 32k candidate with the site’s single-rating input, browser runtime, and value calibration before replacing the base.
