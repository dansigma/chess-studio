# SIG-1622: Clássico Maia Probability Calibration (Preparação v2)

Offline evaluation of the full Clássico Maia stack (`maia3-23m-int8-per-tensor.onnx` + raw FIDE Elo + classical W/D/L calibration + Stockfish depth-10 + `rerank-v2-23mft-mlp-v1`) vs raw fine-tuned 23M on held-out Lumbra classical games.

## Unit Tests

```bash
pytest scripts/prep-v2/calibration/test_calibration.py -v
```

## Pipeline (Desktop / GPU)

1. Sample held-out classical games (excluded from fine-tuning `test_events.json` and `rerank_v2` fit `fit_40k_events.json`):

```bash
python scripts/prep-v2/calibration/sample_heldout.py \
  --pgn ~/maia-ft/data/LumbrasGigabase_OTB_Complete.pgn \
  --test-events ~/maia-ft/data/shards/test_events.json \
  --exclude-events ~/prep-v2/inputs/fit_40k_events.json \
  --out ~/prep-v2/work/sampled_games.jsonl \
  --games-per-band 2500
```

2. Run Maia 23M-FT ONNX inference on the 8 consecutive plies per game:

```bash
python scripts/prep-v2/calibration/run_maia_heldout.py \
  --games ~/prep-v2/work/sampled_games.jsonl \
  --model ~/opening-prep/inputs/ft.onnx \
  --out ~/prep-v2/work/maia_preds.jsonl \
  --batch-size 256 --device auto
```

3. Run native Stockfish depth-10 (unconstrained + candidate MultiPV, `<= 12` workers):

```bash
python scripts/prep-v2/calibration/run_sf_heldout.py \
  --maia ~/prep-v2/work/maia_preds.jsonl \
  --out ~/prep-v2/work/sf_preds.jsonl \
  --sf-bin ~/opening-prep/inputs/stockfish-19 \
  --depth 10 --hash-mb 16 --workers 12
```

4. Compute calibration metrics, 2–4 move sequence accuracy, fit per-band temperature, and generate `report.md` + `maia-temperature-v1.json`:

```bash
python scripts/prep-v2/calibration/analyze_calibration.py \
  --maia ~/prep-v2/work/maia_preds.jsonl \
  --sf ~/prep-v2/work/sf_preds.jsonl \
  --weights ~/prep-v2/inputs/rerank_v2_23mft_mlp_weights.json \
  --out-report scripts/prep-v2/calibration/report.md \
  --out-temp scripts/prep-v2/calibration/maia-temperature-v1.json
```
