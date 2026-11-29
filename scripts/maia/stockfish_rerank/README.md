# Stockfish Re-Ranking of Fine-Tuned Maia-3 5M (SIG-1535)

Offline experiment measuring how much a light single-thread Stockfish 19 Lite WASM search (`nn-61e7af4bb97d.nnue`, `Hash=16`, `MultiPV=5` `searchmoves`) re-ranking the fine-tuned Maia-3 5M's top 3–5 moves improves move prediction on the HumanFish November 2026 test set.

## Exact Run Commands

All Python scripts use `/home/danilo/data/maia/venv-calib/bin/python`.

1. **Build the Lumbra held-out fit set** (bands 2400/2600, both >= 2400, date < 2026-11):
```bash
/home/danilo/data/maia/venv-calib/bin/python scripts/maia/stockfish_rerank/build_fit_set.py
```

2. **Run fine-tuned Maia-3 5M ONNX on Nov 2026 and Lumbra fit set**:
```bash
/home/danilo/data/maia/venv-calib/bin/python scripts/maia/stockfish_rerank/run_maia.py
```

3. **Run Stockfish 19 Lite WASM (`public/engine/stockfish.js`) across depths 8, 10, 12, 14 and node budget**:
```bash
for d in 8 10 12 14; do
  /home/danilo/data/maia/venv-calib/bin/python scripts/maia/stockfish_rerank/run_stockfish.py \
    --maia-cache /home/danilo/data/maia/rerank/maia_nov2026.jsonl \
    --out /home/danilo/data/maia/rerank/sf_nov2026_d${d}.jsonl \
    --engine lite --depth $d --workers 8
  /home/danilo/data/maia/venv-calib/bin/python scripts/maia/stockfish_rerank/run_stockfish.py \
    --maia-cache /home/danilo/data/maia/rerank/maia_fit.jsonl \
    --out /home/danilo/data/maia/rerank/sf_fit_d${d}.jsonl \
    --engine lite --depth $d --workers 8 --shuffle-seed 1503 --limit 2500
done
/home/danilo/data/maia/venv-calib/bin/python scripts/maia/stockfish_rerank/run_stockfish.py \
  --maia-cache /home/danilo/data/maia/rerank/maia_nov2026.jsonl \
  --out /home/danilo/data/maia/rerank/sf_nov2026_n30000.jsonl \
  --engine lite --nodes 30000 --workers 8
/home/danilo/data/maia/venv-calib/bin/python scripts/maia/stockfish_rerank/run_stockfish.py \
  --maia-cache /home/danilo/data/maia/rerank/maia_fit.jsonl \
  --out /home/danilo/data/maia/rerank/sf_fit_n30000.jsonl \
  --engine lite --nodes 30000 --workers 8 --shuffle-seed 1503 --limit 2500
```

4. **Benchmark single-thread Lite WASM vs native Stockfish 19**:
```bash
/home/danilo/data/maia/venv-calib/bin/python scripts/maia/stockfish_rerank/bench_timing.py --n 50
```

5. **Fit weights on Lumbra held-out set, evaluate on Nov 2026 with game-clustered bootstrap, and generate `report.md`**:
```bash
/home/danilo/data/maia/venv-calib/bin/python scripts/maia/stockfish_rerank/fit_and_eval.py --extra-configs n30000:Nodes_30k
/home/danilo/data/maia/venv-calib/bin/python scripts/maia/stockfish_rerank/make_report.py
```

6. **Run unit tests**:
```bash
/home/danilo/data/maia/venv-calib/bin/python scripts/maia/stockfish_rerank/test_stockfish_rerank.py
```
