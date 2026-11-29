#!/usr/bin/env python3
"""Single-thread timing comparison: Lite WASM (stockfish.js) vs native Stockfish 19."""

from __future__ import annotations

import argparse
import json
import time
from pathlib import Path

from run_stockfish import UCIEngine

DEFAULT_MAIA = Path("/home/danilo/data/maia/rerank/maia_nov2026.jsonl")
DEFAULT_OUT = Path("/home/danilo/data/maia/rerank/timing_benchmark.json")


def bench_engine(
    engine_kind: str,
    rows: list[dict],
    depth: int | None = None,
    nodes: int | None = None,
) -> float:
    eng = UCIEngine(engine_kind=engine_kind, hash_mb=16)
    try:
        t0 = time.monotonic()
        for r in rows:
            cands = [m[0] for m in r["top_moves"][:5]]
            eng.eval_candidates(r["fen"], cands, depth=depth, nodes=nodes)
        dt = time.monotonic() - t0
    finally:
        eng.close()
    return dt / len(rows)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--maia-cache", type=Path, default=DEFAULT_MAIA)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    parser.add_argument("--n", type=int, default=50)
    args = parser.parse_args()

    rows = [
        json.loads(l)
        for l in args.maia_cache.read_text(encoding="utf-8").splitlines()
        if l.strip()
    ][: args.n]

    configs = [
        ("Depth 8", 8, None),
        ("Depth 10", 10, None),
        ("Depth 12", 12, None),
        ("Depth 14", 14, None),
        ("Nodes 20k", None, 20000),
    ]
    results = {}
    for label, d, n_budget in configs:
        lite_s = bench_engine("lite", rows, depth=d, nodes=n_budget)
        native_s = bench_engine("native", rows, depth=d, nodes=n_budget)
        results[label] = {
            "lite_s": lite_s,
            "native_s": native_s,
            "ratio": lite_s / max(native_s, 1e-9),
            "n": len(rows),
        }
        print(
            f"{label:10s}: lite={lite_s:.3f}s/pos | native={native_s:.3f}s/pos | ratio={results[label]['ratio']:.2f}x",
            flush=True,
        )

    args.out.write_text(json.dumps(results, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
