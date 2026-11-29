#!/usr/bin/env python3
"""Evaluate Maia-3 23M ONNX precisions on HumanFish Nov 2026 with game-clustered bootstrap."""

from __future__ import annotations

import argparse
import json
import sys
from collections import defaultdict
from pathlib import Path

import numpy as np

REPO_ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(REPO_ROOT / "scripts/maia"))
sys.path.insert(0, str(REPO_ROOT / "scripts/maia/humanfish_bench"))

import analyze_results  # noqa: E402
import calibrate  # noqa: E402
import calibrate_combined  # noqa: E402
import eval_onnx  # noqa: E402
import move_match  # noqa: E402

DEFAULT_POSITIONS = Path("/home/danilo/data/maia/humanfish-nov2026/positions.jsonl")
DEFAULT_SITE_5M_PREDS = Path("/home/danilo/data/maia/humanfish-nov2026/preds/5m_classical.jsonl")
DEFAULT_PYTORCH_23M_PREDS = Path("/home/danilo/data/maia/humanfish-nov2026/preds/maia3-23m.jsonl")
DEFAULT_OUT_DIR = Path("/home/danilo/data/maia/23m")


def bootstrap_against_baselines(
    rows_by_game: dict[str, list[int]],
    arrays: dict[str, np.ndarray],
    model_keys: list[str],
    baselines: list[str],
    n_boot: int = 1000,
    seed: int = 1503,
) -> dict:
    game_ids = sorted(rows_by_game.keys())
    g_count = len(game_ids)
    counts = np.array([len(rows_by_game[g]) for g in game_ids], dtype=np.float64)

    game_sums: dict[str, np.ndarray] = {}
    for name, vec in arrays.items():
        game_sums[name] = np.array([vec[rows_by_game[g]].sum() for g in game_ids], dtype=np.float64)

    total_n = float(counts.sum())
    point = {name: float(gs.sum() / total_n) for name, gs in game_sums.items()}

    rng = np.random.default_rng(seed)
    boot_indices = rng.integers(0, g_count, size=(n_boot, g_count))
    boot_denoms = counts[boot_indices].sum(axis=1)

    ci: dict[str, list[float]] = {}
    boot_cache: dict[str, np.ndarray] = {}
    for name, gs in game_sums.items():
        bv = gs[boot_indices].sum(axis=1) / boot_denoms
        boot_cache[name] = bv
        ci[name] = [float(np.percentile(bv, 2.5)), float(np.percentile(bv, 97.5))]

    diffs: dict[str, dict] = {}
    for base in baselines:
        diff_pt: dict[str, float] = {}
        diff_ci: dict[str, list[float]] = {}
        for metric in ("top1", "top3", "log_prob"):
            base_name = f"{base}:{metric}"
            base_boot = boot_cache[base_name]
            for mk in model_keys:
                name = f"{mk}:{metric}"
                diff_pt[name] = point[name] - point[base_name]
                if mk == base:
                    diff_ci[name] = [0.0, 0.0]
                else:
                    db = boot_cache[name] - base_boot
                    diff_ci[name] = [float(np.percentile(db, 2.5)), float(np.percentile(db, 97.5))]
        diffs[base] = {"point": diff_pt, "ci95": diff_ci}

    return {
        "n_positions": int(total_n),
        "n_games": g_count,
        "point": point,
        "ci95": ci,
        "diffs": diffs,
    }


def compute_parity(pos_ids: list[str], onnx_preds: dict[str, dict], pt_preds: dict[str, dict]) -> dict:
    t1_agree = sum(1 for pid in pos_ids if pt_preds[pid]["pred_top3"][0] == onnx_preds[pid]["pred_top3"][0])
    lp_diffs = [abs(pt_preds[pid]["log_prob"] - onnx_preds[pid]["log_prob"]) for pid in pos_ids]
    pt_t1 = sum(pt_preds[pid]["top1"] for pid in pos_ids) / len(pos_ids)
    ox_t1 = sum(onnx_preds[pid]["top1"] for pid in pos_ids) / len(pos_ids)
    pt_lp = sum(pt_preds[pid]["log_prob"] for pid in pos_ids) / len(pos_ids)
    ox_lp = sum(onnx_preds[pid]["log_prob"] for pid in pos_ids) / len(pos_ids)
    return {
        "n": len(pos_ids),
        "onnx_top1": ox_t1,
        "pytorch_top1": pt_t1,
        "top1_diff_pp": (ox_t1 - pt_t1) * 100.0,
        "top1_agreement": t1_agree / len(pos_ids),
        "onnx_mean_log_prob": ox_lp,
        "pytorch_mean_log_prob": pt_lp,
        "mean_abs_log_prob_diff": float(np.mean(lp_diffs)),
        "max_abs_log_prob_diff": float(np.max(lp_diffs)),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--positions", type=Path, default=DEFAULT_POSITIONS)
    parser.add_argument("--fp32-model", type=Path, default=DEFAULT_OUT_DIR / "maia3-23m-fp32.onnx")
    parser.add_argument("--int8-model", type=Path, required=True)
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_OUT_DIR)
    parser.add_argument("--site-5m-preds", type=Path, default=DEFAULT_SITE_5M_PREDS)
    parser.add_argument("--pytorch-23m-preds", type=Path, default=DEFAULT_PYTORCH_23M_PREDS)
    parser.add_argument("--n-boot", type=int, default=1000)
    parser.add_argument("--seed", type=int, default=1503)
    parser.add_argument("--force", action="store_true")
    args = parser.parse_args()

    calibrate.verify_encoder()
    move_match.verify_policy_decoding()
    classical_table = calibrate_combined.load_classical_calibration()

    positions = eval_onnx.load_positions(args.positions)
    pos_ids = [p["id"] for p in positions]
    preds_dir = args.out_dir / "nov_preds"
    preds_dir.mkdir(parents=True, exist_ok=True)

    runs = [
        ("23m_fp32_raw", args.fp32_model, False),
        ("23m_fp32_classical", args.fp32_model, True),
        ("23m_int8_classical", args.int8_model, True),
    ]

    encoded = None
    for key, model_path, use_classical in runs:
        out_path = preds_dir / f"{key}.jsonl"
        if out_path.exists() and not args.force:
            print(f"Skipping existing {out_path}", flush=True)
            continue
        if encoded is None:
            print(f"Encoding {len(positions)} Nov positions...", flush=True)
            encoded = [eval_onnx.encode_position(p["moves_uci"]) for p in positions]
        eval_onnx.evaluate_model(
            model_key=key,
            model_path=model_path,
            use_classical_map=use_classical,
            positions=positions,
            encoded=encoded,
            classical_table=classical_table,
            out_path=out_path,
        )

    loaded_preds: dict[str, dict[str, dict]] = {
        "5m_classical": analyze_results.load_preds(args.site_5m_preds),
        "23m_pytorch_raw": analyze_results.load_preds(args.pytorch_23m_preds),
        "23m_fp32_raw": analyze_results.load_preds(preds_dir / "23m_fp32_raw.jsonl"),
        "23m_fp32_classical": analyze_results.load_preds(preds_dir / "23m_fp32_classical.jsonl"),
        "23m_int8_classical": analyze_results.load_preds(preds_dir / "23m_int8_classical.jsonl"),
    }

    parity = compute_parity(pos_ids, loaded_preds["23m_fp32_raw"], loaded_preds["23m_pytorch_raw"])
    print("PARITY 23M ONNX fp32 (raw) vs PyTorch (raw):", json.dumps(parity, indent=2), flush=True)

    model_keys = ["5m_classical", "23m_pytorch_raw", "23m_fp32_raw", "23m_fp32_classical", "23m_int8_classical"]
    arrays: dict[str, np.ndarray] = {}
    for mk in model_keys:
        pmap = loaded_preds[mk]
        arrays[f"{mk}:top1"] = np.array([pmap[pid]["top1"] for pid in pos_ids], dtype=np.float64)
        arrays[f"{mk}:top3"] = np.array([pmap[pid]["top3"] for pid in pos_ids], dtype=np.float64)
        arrays[f"{mk}:log_prob"] = np.array([pmap[pid]["log_prob"] for pid in pos_ids], dtype=np.float64)

    slices: dict[str, dict] = {}
    for tc in analyze_results.TC_CLASSES:
        rows_by_game: dict[str, list[int]] = defaultdict(list)
        for idx, p in enumerate(positions):
            if tc == "overall" or p["time_control_class"] == tc:
                rows_by_game[p["game_id"]].append(idx)
        slices[tc] = bootstrap_against_baselines(
            rows_by_game=rows_by_game,
            arrays=arrays,
            model_keys=model_keys,
            baselines=["23m_fp32_classical", "5m_classical"],
            n_boot=args.n_boot,
            seed=args.seed,
        )

    out_json = args.out_dir / "nov_metrics.json"
    out_json.write_text(
        json.dumps({"parity_23m_onnx_vs_pytorch": parity, "slices": slices}, indent=2) + "\n",
        encoding="utf-8",
    )
    print(f"Wrote {out_json}", flush=True)


if __name__ == "__main__":
    main()
