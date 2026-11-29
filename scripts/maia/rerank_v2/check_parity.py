#!/usr/bin/env python3
"""Compare native stockfish-19 vs site lite WASM build on 2k positions."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np

REPO_ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(REPO_ROOT / "scripts/maia/stockfish_rerank"))

from rerank_math import score_to_effective_cp  # noqa: E402
from features import cp_to_wp  # noqa: E402


def load_by_id(path: Path) -> dict[str, dict]:
    out: dict[str, dict] = {}
    with path.open("r", encoding="utf-8") as f:
        for line in f:
            if line.strip():
                r = json.loads(line)
                out[r["id"]] = r
    return out


def compare_parity(native_path: Path, lite_path: Path, out_path: Path | None = None) -> dict:
    nat = load_by_id(native_path)
    lit = load_by_id(lite_path)
    common = sorted(set(nat.keys()) & set(lit.keys()))
    if not common:
        raise SystemExit("No overlapping position IDs between native and lite caches")

    sf_best_match = 0
    cand_top1_match = 0
    exact_order_match = 0
    cp_diffs: list[float] = []
    wp_diffs: list[float] = []

    for pid in common:
        rn = nat[pid]
        rl = lit[pid]
        if rn.get("sf_best") == rl.get("sf_best"):
            sf_best_match += 1

        sn = {u: score_to_effective_cp(v[0], int(v[1])) for u, v in rn["scores_d10"].items()}
        sl = {u: score_to_effective_cp(v[0], int(v[1])) for u, v in rl["scores_d10"].items()}
        shared_moves = sorted(set(sn.keys()) & set(sl.keys()))
        if shared_moves:
            order_n = sorted(shared_moves, key=lambda u: (-sn[u], u))
            order_l = sorted(shared_moves, key=lambda u: (-sl[u], u))
            if order_n[0] == order_l[0]:
                cand_top1_match += 1
            if order_n == order_l:
                exact_order_match += 1
            for u in shared_moves:
                cp_diffs.append(abs(sn[u] - sl[u]))
                wp_diffs.append(abs(cp_to_wp(sn[u]) - cp_to_wp(sl[u])))

    cp_arr = np.array(cp_diffs, dtype=np.float64)
    wp_arr = np.array(wp_diffs, dtype=np.float64)
    n = len(common)
    summary = {
        "n_positions": n,
        "n_candidate_pairs": len(cp_diffs),
        "sf_best_agreement": sf_best_match / n,
        "cand_top1_agreement": cand_top1_match / n,
        "exact_order_agreement": exact_order_match / n,
        "abs_cp_diff_mean": float(cp_arr.mean()),
        "abs_cp_diff_median": float(np.median(cp_arr)),
        "abs_cp_diff_p95": float(np.percentile(cp_arr, 95)),
        "abs_wp_diff_mean": float(wp_arr.mean()),
        "abs_wp_diff_median": float(np.median(wp_arr)),
        "abs_wp_diff_p95": float(np.percentile(wp_arr, 95)),
        "exact_cp_match_rate": float(np.mean(cp_arr == 0.0)),
    }
    if out_path is not None:
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(summary, indent=2), flush=True)
    return summary


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--native", type=Path, required=True)
    parser.add_argument("--lite", type=Path, required=True)
    parser.add_argument("--out", type=Path, default=None)
    args = parser.parse_args()
    compare_parity(args.native, args.lite, args.out)


if __name__ == "__main__":
    main()
