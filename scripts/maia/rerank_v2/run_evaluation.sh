#!/usr/bin/env bash
# Run from the repository root. Requires the original Maia and lite Stockfish v2 caches.
set -euo pipefail

data=/home/danilo/data/maia
cache="$data/rerank_v2"
python="$cache/venv/bin/python"
scripts=scripts/maia/rerank_v2
export PYTHONDONTWRITEBYTECODE=1 OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1

tag=${1:?Pass 23m or 23mft}
case "$tag" in
    23m)
        ;;
    23mft)
        "$python" "$scripts/run_maia_v2.py" --elo-mode raw-fide \
            --model "$data/23m-ft/best/maia3-23m-int8-per-channel.onnx"
        for split in fit eval nov2026; do
            "$python" "$scripts/run_stockfish_v2.py" --engine lite --workers 6 \
                --maia "$cache/maia_23mft_int8_${split}_v2.jsonl" \
                --out "$cache/sf_23mft_int8_${split}_v2.jsonl" \
                --seed-cache "$cache/sf_23m_int8_${split}_v2.jsonl"
        done
        ;;
    *)
        exit 2
        ;;
esac

for split in eval nov2026; do
    if [[ "$tag" == 23m ]]; then
        seeds=("$data/rerank/site/sf_base_${split}_d10.jsonl" "$data/23m/rerank/sf_23m_int8_${split}_d10.jsonl")
    else
        seeds=("$data/23m-ft/evaluation/sf_best_int8_raw_${split}_d10.jsonl")
    fi
    seed_args=()
    for seed in "${seeds[@]}"; do
        seed_args+=(--seed-cache "$seed")
    done
    "$python" scripts/maia/stockfish_rerank/run_stockfish.py --engine lite --depth 10 --workers 6 \
        --exact-seed-candidates "${seed_args[@]}" \
        --maia-cache "$cache/maia_${tag}_int8_${split}_v2.jsonl" \
        --out "$cache/sf_${tag}_int8_${split}_baseline.jsonl"
done

"$python" "$scripts/eval_v2.py" --model-tag "$tag"
