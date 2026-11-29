#!/usr/bin/env python3
"""Fit re-ranking weights on Lumbra held-out set and evaluate on HumanFish Nov 2026."""

from __future__ import annotations

import argparse
import json
import math
import sys
from collections import defaultdict
from pathlib import Path

import numpy as np

REPO_ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(REPO_ROOT / "scripts/maia/humanfish_bench"))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import analyze_results  # noqa: E402
from rerank_math import evaluate_position_rerank  # noqa: E402

DEFAULT_DATA_DIR = Path("/home/danilo/data/maia/rerank")
DEFAULT_REPORT = Path(__file__).resolve().parent / "report.md"

DEPTH_CONFIGS = [
    ("d8", "Depth 8"),
    ("d10", "Depth 10"),
    ("d12", "Depth 12"),
    ("d14", "Depth 14"),
]


def load_jsonl_by_id(path: Path) -> dict[str, dict]:
    out = {}
    with path.open("r", encoding="utf-8") as f:
        for line in f:
            if line.strip():
                row = json.loads(line)
                out[row["id"]] = row
    return out


def mean_log_prob_for_params(
    maia_rows: list[dict],
    sf_by_id: dict[str, dict],
    k: int,
    w: float,
    transform: str,
    scale: float,
    w_phase: float = 0.0,
) -> float:
    total = 0.0
    for r in maia_rows:
        sf = sf_by_id[r["id"]]["scores"]
        phase = r.get("phase") if w_phase != 0.0 else None
        _, _, lp = evaluate_position_rerank(
            played_uci=r["played_uci"],
            maia_top_moves=r["top_moves"],
            p_played_maia=r["p_played"],
            sf_scores=sf,
            k=k,
            w=w,
            transform=transform,
            scale=scale,
            phase=phase,
            w_phase=w_phase,
        )
        total += lp
    return total / len(maia_rows)


def fit_w_1d(
    maia_rows: list[dict],
    sf_by_id: dict[str, dict],
    k: int,
    transform: str,
    scale: float,
    lo: float = -12.0,
    hi: float = 1.0,
    tol: float = 1e-3,
) -> tuple[float, float]:
    """Golden-section maximization of mean log-prob over [lo, hi]."""
    gr = (math.sqrt(5.0) - 1.0) / 2.0
    c = hi - gr * (hi - lo)
    d = lo + gr * (hi - lo)
    fc = mean_log_prob_for_params(maia_rows, sf_by_id, k, c, transform, scale)
    fd = mean_log_prob_for_params(maia_rows, sf_by_id, k, d, transform, scale)
    while abs(hi - lo) > tol:
        if fc < fd:
            lo = c
            c = d
            fc = fd
            d = lo + gr * (hi - lo)
            fd = mean_log_prob_for_params(maia_rows, sf_by_id, k, d, transform, scale)
        else:
            hi = d
            d = c
            fd = fc
            c = hi - gr * (hi - lo)
            fc = mean_log_prob_for_params(maia_rows, sf_by_id, k, c, transform, scale)
    best_w = 0.5 * (lo + hi)
    best_lp = mean_log_prob_for_params(maia_rows, sf_by_id, k, best_w, transform, scale)
    return best_w, best_lp


def fit_w_phase_2d(
    maia_rows: list[dict],
    sf_by_id: dict[str, dict],
    k: int,
    transform: str,
    scale: float,
    init_w: float,
) -> tuple[float, float, float]:
    """Coordinate search for (w, w_phase) starting from (init_w, 0.0)."""
    w, wp = init_w, 0.0
    best_lp = mean_log_prob_for_params(maia_rows, sf_by_id, k, w, transform, scale, wp)
    for step in (0.5, 0.1, 0.02):
        improved = True
        while improved:
            improved = False
            for dw, dwp in ((step, 0.0), (-step, 0.0), (0.0, step), (0.0, -step)):
                cand_lp = mean_log_prob_for_params(
                    maia_rows, sf_by_id, k, w + dw, transform, scale, wp + dwp
                )
                if cand_lp > best_lp + 1e-7:
                    w += dw
                    wp += dwp
                    best_lp = cand_lp
                    improved = True
    return w, wp, best_lp


def eval_config_on_set(
    maia_rows: list[dict],
    sf_by_id: dict[str, dict],
    k: int,
    w: float,
    transform: str,
    scale: float,
    w_phase: float = 0.0,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    n = len(maia_rows)
    t1 = np.zeros(n, dtype=np.float64)
    t3 = np.zeros(n, dtype=np.float64)
    lp = np.zeros(n, dtype=np.float64)
    for i, r in enumerate(maia_rows):
        sf = sf_by_id[r["id"]]["scores"]
        phase = r.get("phase") if w_phase != 0.0 else None
        a, b, c = evaluate_position_rerank(
            played_uci=r["played_uci"],
            maia_top_moves=r["top_moves"],
            p_played_maia=r["p_played"],
            sf_scores=sf,
            k=k,
            w=w,
            transform=transform,
            scale=scale,
            phase=phase,
            w_phase=w_phase,
        )
        t1[i] = a
        t3[i] = b
        lp[i] = c
    return t1, t3, lp


def run_bootstrap_for_subset(
    indices: list[int],
    maia_rows: list[dict],
    model_arrays: dict[str, tuple[np.ndarray, np.ndarray, np.ndarray]],
    n_boot: int = 1000,
    seed: int = 1503,
) -> dict:
    # Build local index mapping 0..len(indices)-1
    rows_by_game: dict[str, list[int]] = defaultdict(list)
    for local_idx, global_idx in enumerate(indices):
        rows_by_game[maia_rows[global_idx]["game_id"]].append(local_idx)

    idx_arr = np.array(indices, dtype=np.int64)
    arrays: dict[str, np.ndarray] = {}
    for key, (t1, t3, lp) in model_arrays.items():
        arrays[f"{key}:top1"] = t1[idx_arr]
        arrays[f"{key}:top3"] = t3[idx_arr]
        arrays[f"{key}:log_prob"] = lp[idx_arr]

    analyze_results.MODEL_ORDER = [(k, k) for k in model_arrays.keys()]
    return analyze_results.clustered_bootstrap(
        rows_by_game, arrays, baseline_key="5m_finetuned", n_boot=n_boot, seed=seed
    )


def conf_bucket(p_top1: float) -> str:
    if p_top1 < 0.30:
        return "<0.30"
    if p_top1 < 0.50:
        return "0.30-0.50"
    if p_top1 < 0.70:
        return "0.50-0.70"
    return ">=0.70"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=DEFAULT_DATA_DIR)
    parser.add_argument("--report", type=Path, default=DEFAULT_REPORT)
    parser.add_argument("--n-boot", type=int, default=1000)
    parser.add_argument("--seed", type=int, default=1503)
    parser.add_argument(
        "--extra-configs",
        nargs="*",
        default=[],
        help="Optional extra suffix:label pairs (e.g. n20000:Nodes_20k)",
    )
    args = parser.parse_args()

    maia_nov = [
        json.loads(l)
        for l in (args.data_dir / "maia_nov2026.jsonl").read_text(encoding="utf-8").splitlines()
        if l.strip()
    ]
    maia_fit = [
        json.loads(l)
        for l in (args.data_dir / "maia_fit.jsonl").read_text(encoding="utf-8").splitlines()
        if l.strip()
    ]
    print(f"Loaded Nov 2026: {len(maia_nov)} pos; Fit: {len(maia_fit)} pos", flush=True)

    configs = list(DEPTH_CONFIGS)
    for item in args.extra_configs:
        suffix, label = item.split(":", 1)
        configs.append((suffix, label))

    # Baseline arrays
    base_t1 = np.array([r["top1"] for r in maia_nov], dtype=np.float64)
    base_t3 = np.array([r["top3"] for r in maia_nov], dtype=np.float64)
    base_lp = np.array([r["log_prob"] for r in maia_nov], dtype=np.float64)
    model_arrays: dict[str, tuple[np.ndarray, np.ndarray, np.ndarray]] = {
        "5m_finetuned": (base_t1, base_t3, base_lp)
    }

    fit_results = []
    timings = {}

    variants = [
        (3, "tanh", 100.0, False),
        (5, "tanh", 100.0, False),
        (5, "tanh", 200.0, False),
        (5, "clip", 300.0, False),
        (5, "tanh", 100.0, True),
    ]

    best_per_depth: dict[str, dict] = {}

    for suffix, label in configs:
        sf_fit_path = args.data_dir / f"sf_fit_{suffix}.jsonl"
        sf_nov_path = args.data_dir / f"sf_nov2026_{suffix}.jsonl"
        if not (sf_fit_path.exists() and sf_nov_path.exists()):
            print(f"Skipping {suffix} (missing {sf_fit_path.name} or {sf_nov_path.name})", flush=True)
            continue

        sf_fit = load_jsonl_by_id(sf_fit_path)
        sf_nov = load_jsonl_by_id(sf_nov_path)
        fit_rows = [r for r in maia_fit if r["id"] in sf_fit]

        # Timing from Nov 2026 cache
        elapseds = [v["elapsed_s"] for v in sf_nov.values() if "elapsed_s" in v]
        nodes_list = [v["nodes"] for v in sf_nov.values() if "nodes" in v]
        timings[suffix] = {
            "label": label,
            "mean_s": float(np.mean(elapseds)),
            "median_s": float(np.median(elapseds)),
            "p95_s": float(np.percentile(elapseds, 95)),
            "mean_nodes": float(np.mean(nodes_list)) if nodes_list else 0.0,
        }

        for k, transform, scale, use_phase in variants:
            w, fit_lp = fit_w_1d(fit_rows, sf_fit, k=k, transform=transform, scale=scale)
            wp = 0.0
            if use_phase:
                w, wp, fit_lp = fit_w_phase_2d(
                    fit_rows, sf_fit, k=k, transform=transform, scale=scale, init_w=w
                )
            cfg_key = f"{suffix}_k{k}_{transform}{int(scale)}" + ("_phase" if use_phase else "")
            t1, t3, lp = eval_config_on_set(
                maia_nov, sf_nov, k=k, w=w, transform=transform, scale=scale, w_phase=wp
            )
            model_arrays[cfg_key] = (t1, t3, lp)

            row = {
                "key": cfg_key,
                "depth_key": suffix,
                "label": label,
                "k": k,
                "transform": transform,
                "scale": scale,
                "use_phase": use_phase,
                "w": w,
                "w_phase": wp,
                "fit_n_used": len(fit_rows),
                "fit_mean_lp": fit_lp,
                "nov_top1": float(t1.mean()),
                "nov_top3": float(t3.mean()),
                "nov_mean_lp": float(lp.mean()),
            }
            fit_results.append(row)
            print(
                f"{cfg_key:28s} w={w:+.3f} wp={wp:+.3f} | fit_lp={fit_lp:.4f} | "
                f"nov top1={row['nov_top1']:.2%} top3={row['nov_top3']:.2%} lp={row['nov_mean_lp']:.4f}",
                flush=True,
            )

            # Track best config per depth by fit_mean_lp (chosen strictly on Lumbra fit set!)
            if suffix not in best_per_depth or fit_lp > best_per_depth[suffix]["fit_mean_lp"]:
                best_per_depth[suffix] = row

    # Game-clustered bootstrap on overall + TC + confidence slices
    all_idx = list(range(len(maia_nov)))
    slices: dict[str, dict] = {
        "overall": run_bootstrap_for_subset(all_idx, maia_nov, model_arrays, args.n_boot, args.seed)
    }
    for tc in ("classical", "rapid", "blitz"):
        sub_idx = [i for i, r in enumerate(maia_nov) if r.get("time_control_class") == tc]
        if sub_idx:
            slices[f"tc:{tc}"] = run_bootstrap_for_subset(
                sub_idx, maia_nov, model_arrays, args.n_boot, args.seed
            )
    for b_label in ("<0.30", "0.30-0.50", "0.50-0.70", ">=0.70"):
        sub_idx = [
            i for i, r in enumerate(maia_nov) if conf_bucket(r["top_moves"][0][1]) == b_label
        ]
        if sub_idx:
            slices[f"conf:{b_label}"] = run_bootstrap_for_subset(
                sub_idx, maia_nov, model_arrays, args.n_boot, args.seed
            )

    summary = {
        "fit_n": len(maia_fit),
        "nov_n": len(maia_nov),
        "timings": timings,
        "fit_results": fit_results,
        "best_per_depth": best_per_depth,
        "slices": slices,
    }
    (args.data_dir / "results_summary.json").write_text(
        json.dumps(summary, indent=2), encoding="utf-8"
    )
    print("Saved results_summary.json", flush=True)


if __name__ == "__main__":
    main()
