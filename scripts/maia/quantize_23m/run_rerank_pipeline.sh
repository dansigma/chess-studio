#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
PY="/home/danilo/data/maia/venv-calib/bin/python"
SITE_DIR="/home/danilo/data/maia/rerank/site"
OUT_DIR="/home/danilo/data/maia/23m/rerank"

"$PY" "$REPO_ROOT/scripts/maia/quantize_23m/rerank_23m.py" --step maia

for m in 23m_fp32 23m_int8; do
  extra_fit=()
  extra_eval=()
  extra_nov=()
  if [[ "$m" == "23m_int8" ]]; then
    extra_fit=(--seed-cache "$OUT_DIR/sf_23m_fp32_fit_d10.jsonl")
    extra_eval=(--seed-cache "$OUT_DIR/sf_23m_fp32_eval_d10.jsonl")
    extra_nov=(--seed-cache "$OUT_DIR/sf_23m_fp32_nov2026_d10.jsonl")
  fi

  "$PY" "$REPO_ROOT/scripts/maia/stockfish_rerank/run_stockfish.py" \
    --maia-cache "$OUT_DIR/maia_${m}_fit.jsonl" \
    --out "$OUT_DIR/sf_${m}_fit_d10.jsonl" \
    --engine lite --depth 10 \
    --seed-cache "$SITE_DIR/sf_base_fit_d10.jsonl" \
    --seed-cache "$SITE_DIR/sf_finetuned_fit_d10.jsonl" \
    "${extra_fit[@]}"

  "$PY" "$REPO_ROOT/scripts/maia/stockfish_rerank/run_stockfish.py" \
    --maia-cache "$OUT_DIR/maia_${m}_eval.jsonl" \
    --out "$OUT_DIR/sf_${m}_eval_d10.jsonl" \
    --engine lite --depth 10 \
    --seed-cache "$SITE_DIR/sf_base_eval_d10.jsonl" \
    --seed-cache "$SITE_DIR/sf_finetuned_eval_d10.jsonl" \
    "${extra_eval[@]}"

  "$PY" "$REPO_ROOT/scripts/maia/stockfish_rerank/run_stockfish.py" \
    --maia-cache "$OUT_DIR/maia_${m}_nov2026.jsonl" \
    --out "$OUT_DIR/sf_${m}_nov2026_d10.jsonl" \
    --engine lite --depth 10 \
    --seed-cache "$SITE_DIR/sf_base_nov2026_d10.jsonl" \
    --seed-cache "$SITE_DIR/sf_finetuned_nov2026_d10.jsonl" \
    "${extra_nov[@]}"
done

"$PY" "$REPO_ROOT/scripts/maia/quantize_23m/rerank_23m.py" --step fit
"$PY" "$REPO_ROOT/scripts/maia/quantize_23m/make_report.py"
