# Maia-3 23M Quantization & Re-Rank Experiment (SIG-1537)

Scripts for exporting Maia-3 23M to ONNX, quantizing to INT8, evaluating accuracy on HumanFish Nov 2026, fitting/evaluating depth-10 Stockfish re-ranking (SIG-1536), and benchmarking `onnxruntime-web` WASM runtime speed.

## 1. Export Maia-3 23M to ONNX (on desktop GPU box)

```bash
~/maia-ft/.venv/bin/python scripts/maia/export_onnx.py /tmp/maia3-23m-fp32.onnx \
  --model maia3-23m \
  --checkpoint /home/danilo/.cache/huggingface/hub/models--UofTCSSLab--Maia3-23M/snapshots/51a0145a8178046f7de23119160b136672deeb2b/maia3-23m.pt
```

Copy to the VM under `/home/danilo/data/maia/23m/maia3-23m-fp32.onnx`.

## 2. Quantize & Select INT8 Granularity

```bash
/home/danilo/data/maia/venv-calib/bin/python scripts/maia/quantize_23m/quantize_models.py \
  --input /home/danilo/data/maia/23m/maia3-23m-fp32.onnx \
  --out-dir /home/danilo/data/maia/23m

/home/danilo/data/maia/venv-calib/bin/python scripts/maia/quantize_23m/select_int8.py \
  --sample-size 1000
```

## 3. Evaluate on HumanFish Nov 2026

```bash
/home/danilo/data/maia/venv-calib/bin/python scripts/maia/quantize_23m/eval_nov.py \
  --int8-model /home/danilo/data/maia/23m/maia3-23m-int8-per-channel.onnx
```

## 4. Stockfish Depth-10 Re-Rank (SIG-1536 Site Mode)

```bash
# Run 23M fp32 and int8 on Lumbra fit/eval and Nov 2026
/home/danilo/data/maia/venv-calib/bin/python scripts/maia/quantize_23m/rerank_23m.py --step maia

# Run Stockfish 19 Lite WASM depth 10 with existing caches seeded
for m in 23m_fp32 23m_int8; do
  /home/danilo/data/maia/venv-calib/bin/python scripts/maia/stockfish_rerank/run_stockfish.py \
    --maia-cache /home/danilo/data/maia/23m/rerank/maia_${m}_fit.jsonl \
    --out /home/danilo/data/maia/23m/rerank/sf_${m}_fit_d10.jsonl \
    --engine lite --depth 10 \
    --seed-cache /home/danilo/data/maia/rerank/site/sf_base_fit_d10.jsonl \
    --seed-cache /home/danilo/data/maia/rerank/site/sf_finetuned_fit_d10.jsonl

  /home/danilo/data/maia/venv-calib/bin/python scripts/maia/stockfish_rerank/run_stockfish.py \
    --maia-cache /home/danilo/data/maia/23m/rerank/maia_${m}_eval.jsonl \
    --out /home/danilo/data/maia/23m/rerank/sf_${m}_eval_d10.jsonl \
    --engine lite --depth 10 \
    --seed-cache /home/danilo/data/maia/rerank/site/sf_base_eval_d10.jsonl \
    --seed-cache /home/danilo/data/maia/rerank/site/sf_finetuned_eval_d10.jsonl

  /home/danilo/data/maia/venv-calib/bin/python scripts/maia/stockfish_rerank/run_stockfish.py \
    --maia-cache /home/danilo/data/maia/23m/rerank/maia_${m}_nov2026.jsonl \
    --out /home/danilo/data/maia/23m/rerank/sf_${m}_nov2026_d10.jsonl \
    --engine lite --depth 10 \
    --seed-cache /home/danilo/data/maia/rerank/site/sf_base_nov2026_d10.jsonl \
    --seed-cache /home/danilo/data/maia/rerank/site/sf_finetuned_nov2026_d10.jsonl
done

# Fit on fit half and evaluate on eval half + Nov 2026
/home/danilo/data/maia/venv-calib/bin/python scripts/maia/quantize_23m/rerank_23m.py --step fit
```

## 5. Browser-Runtime Speed Benchmark

```bash
for spec in \
  "5m_fp32:/home/danilo/data/maia/maia3-5m.onnx:1" \
  "5m_fp32:/home/danilo/data/maia/maia3-5m.onnx:4" \
  "23m_fp32:/home/danilo/data/maia/23m/maia3-23m-fp32.onnx:1" \
  "23m_fp32:/home/danilo/data/maia/23m/maia3-23m-fp32.onnx:4" \
  "23m_int8:/home/danilo/data/maia/23m/maia3-23m-int8-per-channel.onnx:1" \
  "23m_int8:/home/danilo/data/maia/23m/maia3-23m-int8-per-channel.onnx:4"
do
  IFS=: read -r label model threads <<< "$spec"
  node scripts/maia/quantize_23m/bench_ort_web.mjs --label "$label" --model "$model" --threads "$threads"
done
```

## 6. Generate Report & Run Unit Tests

```bash
/home/danilo/data/maia/venv-calib/bin/python scripts/maia/quantize_23m/make_report.py
cd scripts/maia/quantize_23m && /home/danilo/data/maia/venv-calib/bin/python -m unittest -v test_quantize_23m.py
```
