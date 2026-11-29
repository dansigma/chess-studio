#!/usr/bin/env python3
"""Compare INT8 per-channel vs per-tensor on a non-Nov Lumbra fit sample."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(REPO_ROOT / "scripts/maia"))
sys.path.insert(0, str(REPO_ROOT / "scripts/maia/humanfish_bench"))
sys.path.insert(0, str(REPO_ROOT / "scripts/maia/stockfish_rerank"))

import calibrate  # noqa: E402
import calibrate_combined  # noqa: E402
import eval_onnx  # noqa: E402
import move_match  # noqa: E402
import run_maia  # noqa: E402

DEFAULT_FIT_POS = Path("/home/danilo/data/maia/rerank/site/site_fit_positions.jsonl")
DEFAULT_MODEL_DIR = Path("/home/danilo/data/maia/23m")


def sample_positions(path: Path, n: int) -> list[dict]:
    rows = eval_onnx.load_positions(path)
    if n >= len(rows):
        return rows
    step = len(rows) / n
    return [rows[int(i * step)] for i in range(n)]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--positions", type=Path, default=DEFAULT_FIT_POS)
    parser.add_argument("--sample-size", type=int, default=1000)
    parser.add_argument("--model-dir", type=Path, default=DEFAULT_MODEL_DIR)
    parser.add_argument("--out-json", type=Path, default=DEFAULT_MODEL_DIR / "int8_selection.json")
    args = parser.parse_args()

    calibrate.verify_encoder()
    move_match.verify_policy_decoding()
    classical_table = calibrate_combined.load_classical_calibration()

    positions = sample_positions(args.positions, args.sample_size)
    print(f"Sampled {len(positions)} positions from {args.positions}", flush=True)

    candidates = [
        ("23m_fp32_sample", args.model_dir / "maia3-23m-fp32.onnx"),
        ("23m_int8_per_channel_sample", args.model_dir / "maia3-23m-int8-per-channel.onnx"),
        ("23m_int8_per_tensor_sample", args.model_dir / "maia3-23m-int8-per-tensor.onnx"),
    ]

    results = {}
    tmp_dir = args.model_dir / "tmp_select"
    for key, path in candidates:
        summary = run_maia.run_maia_on_positions(
            model_path=path,
            positions=positions,
            out_path=tmp_dir / f"{key}.jsonl",
            use_classical_map=True,
            classical_table=classical_table,
        )
        print(key, summary, flush=True)
        results[key] = summary

    args.out_json.write_text(json.dumps(results, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
