# Fine-tuned Maia-3 23M site package (SIG-1544)

## Precision gate

| Model | Bytes | Nov top-1 | Loss vs FP32, pp [95% CI] | WASM mean / median, ms per position | Gate |
| --- | ---: | ---: | ---: | ---: | --- |
| Base 23M INT8 per-channel | 25,483,273 | — | — | 84.49 / 83.02 | Reference for timing |
| Fine-tuned FP32 | 91,181,120 | 58.82% | 0.00 [0.00, 0.00] | 162.35 / 159.50 | Reference for accuracy |
| Fine-tuned INT8 per-channel | 25,483,273 | 58.32% | +0.50 [+0.24, +0.70] | 84.95 / 83.86 | Fail |
| **Fine-tuned INT8 per-tensor** | **25,241,052** | **58.73%** | **+0.09 [−0.79, +0.77]** | 85.62 / 83.63 | **Pass** |

3,196 HumanFish Nov 2026 positions in 13 tournaments. Both ONNX rating inputs received the mover's recorded FIDE Elo. The gate uses the point estimate (<0.4 pp loss). The interval comes from 1,000 paired tournament-cluster bootstrap resamples (seed 1503) and includes losses above 0.4 pp for per-tensor INT8. WASM timings use onnxruntime-web 1.31.1 on the VM in Node, with one thread, batch size 1, 15 warmups and 200 measured positions.

## Held-out calibration

| FIDE band | Held positions | Maia-only base | Maia-only FT | Maia + SF base | Maia + SF FT |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1800 | 2,000 | 0.8868 | 0.8400 | 0.8273 | 0.8293 |
| 2000 | 2,000 | 0.9197 | 0.8838 | 0.8457 | 0.8476 |
| 2200 | 2,000 | 0.9283 | 0.8750 | 0.8404 | 0.8386 |
| 2400 | 2,000 | 0.8756 | 0.8407 | 0.8007 | 0.7933 |
| 2600 | 2,000 | 0.8875 | 0.8512 | 0.7981 | 0.7928 |

| FIDE band | Observed draws | Maia-only FT draws (gap, pp) | Maia + SF FT draws (gap, pp) |
| --- | ---: | ---: | ---: |
| 1800 | 27.19% | 26.67% (-0.51) | 25.72% (-1.47) |
| 2000 | 32.21% | 35.25% (+3.04) | 33.21% (+1.00) |
| 2200 | 41.85% | 42.79% (+0.94) | 40.03% (-1.81) |
| 2400 | 48.23% | 50.35% (+2.12) | 47.00% (-1.23) |
| 2600 | 47.15% | 48.95% (+1.79) | 46.82% (-0.34) |

The fit replayed the SIG-1538 Lumbra reservoir (seed 1503, 20,000 games per band). It took a deterministic subset of 4,000 fit and 2,000 held positions per band and removed events from the fit pool if held out in any band. Both release-model Elo inputs were the raw FIDE band rating. Base comparisons use the shipped Elo mapping and constants on the same held positions. Combined calibration reused the SIG-1538 depth-16 Stockfish cache for every fit and held position. Held-out log loss and draw rates are weighted by the SIG-1538 position sampling weights.

The largest draw overprediction at 2000+ was +3.04 pp (2000, Maia-only).

## Nov re-ranker replay

| Model and features | Correct / total | Top-1 | Δ vs SIG-1540 |
| --- | ---: | ---: | ---: |
| Per-channel INT8, cached SIG-1540 features | 2,054 / 3,196 | 64.27% | 0.00 pp |
| Per-tensor INT8, release model | 2,049 / 3,196 | 64.11% | −0.16 pp |

Both rows loaded the packaged weights with `rerank_v2.mjs`. The release-model check reused 2,675 matching candidate sets and rescored 521 changed sets with Stockfish Lite at depth 10. The change is within the 0.3 pp tolerance.

## Artifacts

Bucket `chess-studio-engine`.

| Local path | Bytes | SHA-256 | Proposed R2 key |
| --- | ---: | --- | --- |
| `/home/danilo/data/maia/23m-ft/site/maia3-23m-ft-int8-v1.onnx` | 25,241,052 | `44f4352f2f06596c2dc86ea5c5173f67e37e70d58fc4323721a74fa0382a2dc9` | `engine/maia/maia3-23m-ft-int8-v1.onnx` |
| `/home/danilo/data/maia/23m-ft/site/rerank-v2-23mft-mlp-v1.json` | 61,599 | `d59079aec6705fcb288ff662581b3e6a678c3d67c9b3929ba714b7a24ef2acc1` | `engine/maia/rerank-v2-23mft-mlp-v1.json` |

The selected ONNX matches the site model's names, shapes and dtypes. Inputs are `tokens` float32 `[batch,64,97]` and `self_elo` / `oppo_elo` int64 `[batch]`. Outputs are `move_logits` float32 `[batch,4352]` and `value_logits` float32 `[batch,3]`.

## Reproduction

- Run [run_maia_v2.py](../rerank_v2/run_maia_v2.py) for each model with `--only nov2026 --elo-mode raw-fide --threads 5`, using distinct output directories. Pass the predictions and models to [check_23m_site_gate.py](check_23m_site_gate.py) and benchmark with [bench_ort_web.mjs](../quantize_23m/bench_ort_web.mjs) using `--threads 1 --limit 200 --warmup 15`.
- Run [calibrate_23m_site.py](calibrate_23m_site.py) with the Lumbra PGN, release model and an evaluation work directory. Use `taskset -c 0-5` to cap the inference workers. Copy the generated `classical-23m-ft.ts` from the work directory.
- Run [run_stockfish_v2.py](../rerank_v2/run_stockfish_v2.py) with `--engine lite --depth 10 --workers 4` on per-tensor predictions and seed it with the SIG-1540 Nov per-channel v2 cache. Replay both feature caches using [check_23m_site_rerank.py](check_23m_site_rerank.py).
