#!/usr/bin/env python3
"""Benchmark the extra Stockfish cost of unconstrained d10 search on the site's lite WASM build."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from run_stockfish_v2 import UCIEngineV2  # noqa: E402


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--maia",
        type=Path,
        default=Path("/home/danilo/data/maia/rerank_v2/maia_23m_int8_eval_v2.jsonl"),
    )
    parser.add_argument("--limit", type=int, default=100)
    parser.add_argument(
        "--out",
        type=Path,
        default=Path("/home/danilo/data/maia/rerank_v2/lite_cost_bench.json"),
    )
    args = parser.parse_args()

    rows = []
    with args.maia.open("r", encoding="utf-8") as f:
        for line in f:
            if line.strip():
                rows.append(json.loads(line))
                if len(rows) >= args.limit:
                    break

    engine = UCIEngineV2(engine_kind="lite", hash_mb=16)
    unc_ms = []
    cand_ms = []
    unc_nodes = []
    cand_nodes = []
    try:
        # Warmup
        for r in rows[:3]:
            top5 = [u for u, _ in r["top_moves"][:5]]
            engine.eval_position(r["fen"], top5, depth=10)

        for r in rows:
            top5 = [u for u, _ in r["top_moves"][:5]]
            res = engine.eval_position(r["fen"], top5, depth=10)
            unc_ms.append(res["unc_elapsed_s"] * 1000.0)
            cand_ms.append(res["cand_elapsed_s"] * 1000.0)
            unc_nodes.append(res["unc_nodes"])
            cand_nodes.append(res["cand_nodes"])
    finally:
        engine.close()

    unc_arr = np.array(unc_ms)
    cand_arr = np.array(cand_ms)
    tot_arr = unc_arr + cand_arr
    summary = {
        "n_positions": len(rows),
        "engine": "lite",
        "depth": 10,
        "unconstrained_ms_mean": float(unc_arr.mean()),
        "unconstrained_ms_median": float(np.median(unc_arr)),
        "unconstrained_ms_p95": float(np.percentile(unc_arr, 95)),
        "candidate_ms_mean": float(cand_arr.mean()),
        "candidate_ms_median": float(np.median(cand_arr)),
        "candidate_ms_p95": float(np.percentile(cand_arr, 95)),
        "total_ms_mean": float(tot_arr.mean()),
        "total_ms_median": float(np.median(tot_arr)),
        "overhead_pct_mean": float(100.0 * unc_arr.mean() / max(cand_arr.mean(), 1e-6)),
        "unconstrained_nodes_mean": float(np.mean(unc_nodes)),
        "candidate_nodes_mean": float(np.mean(cand_nodes)),
    }
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(summary, indent=2), flush=True)


if __name__ == "__main__":
    main()
