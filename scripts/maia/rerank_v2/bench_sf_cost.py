#!/usr/bin/env python3
"""Benchmark the extra Stockfish cost of unconstrained d10 search on the site's lite WASM build."""

from __future__ import annotations

import argparse
import json
import random
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from run_stockfish_v2 import UCIEngineV2  # noqa: E402

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "stockfish_rerank"))
from run_stockfish import UCIEngine  # noqa: E402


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

    with args.maia.open("r", encoding="utf-8") as f:
        sample = random.Random(1540).sample([line for line in f if line.strip()], args.limit)
    rows = [json.loads(line) for line in sample]

    engine = UCIEngineV2(engine_kind="lite", hash_mb=16)
    baseline = UCIEngine(engine_kind="lite", hash_mb=16)
    base_ms = []
    base_nodes = []
    unc_ms = []
    cand_ms = []
    unc_nodes = []
    cand_nodes = []
    try:
        # Warmup
        for r in rows[:3]:
            top5 = [u for u, _ in r["top_moves"][:5]]
            engine.eval_position(r["fen"], top5, depth=10)
            baseline.eval_candidates(r["fen"], top5, depth=10)

        for r in rows:
            top5 = [u for u, _ in r["top_moves"][:5]]
            _, elapsed, nodes = baseline.eval_candidates(r["fen"], top5, depth=10)
            base_ms.append(elapsed * 1000.0)
            base_nodes.append(nodes)
            res = engine.eval_position(r["fen"], top5, depth=10)
            unc_ms.append(res["unc_elapsed_s"] * 1000.0)
            cand_ms.append(res["cand_elapsed_s"] * 1000.0)
            unc_nodes.append(res["unc_nodes"])
            cand_nodes.append(res["cand_nodes"])
    finally:
        engine.close()
        baseline.close()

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
        "total_ms_p95": float(np.percentile(tot_arr, 95)),
        "baseline_ms_mean": float(np.mean(base_ms)),
        "baseline_ms_median": float(np.median(base_ms)),
        "baseline_ms_p95": float(np.percentile(base_ms, 95)),
        "baseline_nodes_mean": float(np.mean(base_nodes)),
        "overhead_pct_mean": float(100.0 * (tot_arr.mean() / np.mean(base_ms) - 1.0)),
        "unconstrained_nodes_mean": float(np.mean(unc_nodes)),
        "candidate_nodes_mean": float(np.mean(cand_nodes)),
    }
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(summary, indent=2), flush=True)


if __name__ == "__main__":
    main()
