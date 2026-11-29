# Maia-3 23M INT8 Richer Stockfish Re-Ranker (SIG-1540)

Offline experiment building and evaluating a richer Stockfish depth-10 re-ranker for `maia3-23m-int8-per-channel.onnx`.

## Environment

```bash
python3.11 -m venv /home/danilo/data/maia/rerank_v2/venv
/home/danilo/data/maia/rerank_v2/venv/bin/pip install numpy scipy onnxruntime python-chess lightgbm
```

## Unit Tests

```bash
PYTHONPATH=scripts/maia/stockfish_rerank /home/danilo/data/maia/rerank_v2/venv/bin/python -m unittest scripts/maia/stockfish_rerank/test_stockfish_rerank.py
/home/danilo/data/maia/rerank_v2/venv/bin/python -m unittest scripts/maia/rerank_v2/test_rerank_v2.py
```

## Pipeline Commands

1. Build 40k fit set (8k/band from fit-half events, date < 2026-11):
```bash
/home/danilo/data/maia/rerank_v2/venv/bin/python scripts/maia/rerank_v2/build_fit_set_v2.py
```

2. Run Maia-3 23M INT8 (with value head + full legal policy):
```bash
/home/danilo/data/maia/rerank_v2/venv/bin/python scripts/maia/rerank_v2/run_maia_v2.py
```

3. Parity check (native `stockfish-19` vs site `lite` WASM on 2k eval positions):
```bash
/home/danilo/data/maia/rerank_v2/venv/bin/python scripts/maia/rerank_v2/run_stockfish_v2.py \
  --maia /home/danilo/data/maia/rerank_v2/maia_23m_int8_eval_v2.jsonl \
  --out /home/danilo/data/maia/rerank_v2/sf_parity_lite_2k.jsonl --engine lite --limit 2000 --workers 4
/home/danilo/data/maia/rerank_v2/venv/bin/python scripts/maia/rerank_v2/run_stockfish_v2.py \
  --maia /home/danilo/data/maia/rerank_v2/maia_23m_int8_eval_v2.jsonl \
  --out /home/danilo/data/maia/rerank_v2/sf_parity_native_2k.jsonl --engine native --limit 2000 --workers 6
/home/danilo/data/maia/rerank_v2/venv/bin/python scripts/maia/rerank_v2/check_parity.py \
  --native /home/danilo/data/maia/rerank_v2/sf_parity_native_2k.jsonl \
  --lite /home/danilo/data/maia/rerank_v2/sf_parity_lite_2k.jsonl \
  --out /home/danilo/data/maia/rerank_v2/parity_2k.json
```

4. Run Stockfish Lite WASM d10 on all splits. Each position gets an unrestricted search
   and a candidate MultiPV search with d4/d6/d10 scores captured from the UCI info lines.

```bash
cache=/home/danilo/data/maia/rerank_v2
for split in fit eval nov2026; do
  "$cache/venv/bin/python" scripts/maia/rerank_v2/run_stockfish_v2.py \
    --maia "$cache/maia_23m_int8_${split}_v2.jsonl" \
    --out "$cache/sf_23m_int8_${split}_v2.jsonl" --engine lite --workers 6
done
```

5. Evaluate and export both models. The fine-tuned run also builds raw-FIDE policy
   caches, reusing base Stockfish v2 rows where the full candidate set matches.
   Both runs build or reuse the separate candidate-only baseline caches.

```bash
bash scripts/maia/rerank_v2/run_evaluation.sh 23m
bash scripts/maia/rerank_v2/run_evaluation.sh 23mft
```

6. Benchmark and regenerate the report.

```bash
cache=/home/danilo/data/maia/rerank_v2
for tag in 23m 23mft; do
  for family in linear mlp; do
    node scripts/maia/rerank_v2/rerank_v2.mjs --bench "$cache/rerank_v2_${tag}_${family}_weights.json" \
      > "$cache/js_bench_${tag}_${family}.json"
  done
  "$cache/venv/bin/python" scripts/maia/rerank_v2/bench_sf_cost.py \
    --maia "$cache/maia_${tag}_int8_eval_v2.jsonl" \
    --out "$cache/lite_cost_bench_${tag}.json"
done
"$cache/venv/bin/python" scripts/maia/rerank_v2/make_report_v2.py
```
