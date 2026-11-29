#!/usr/bin/env python3
"""Evaluate the SIG-1539 exports against the SIG-1537 base caches."""

from __future__ import annotations

import argparse
from collections import defaultdict
import json
from pathlib import Path
import subprocess
import sys

import numpy as np

MAIA_DIR = Path(__file__).resolve().parents[1]
for directory in (MAIA_DIR, MAIA_DIR / "humanfish_bench", MAIA_DIR / "stockfish_rerank"):
    sys.path.insert(0, str(directory))

import calibrate
import calibrate_combined
import eval_onnx
import fit_site
import move_match
import run_maia
from analyze_results import clustered_bootstrap, run_bootstrap_slices
from fit_and_eval import eval_config_on_set, fit_w_1d, load_jsonl_by_id

CHECKPOINTS = ("best", "step_010000")
MODES = ("raw", "classical")
PRECISIONS = ("fp32", "int8")
METRICS = ("top1", "top3", "log_prob")


def arrays_for(positions, predictions):
    ids = [row["id"] for row in positions]
    id_set = set(ids)
    for key, preds in predictions.items():
        if len(ids) != len(id_set) or id_set != preds.keys():
            raise ValueError(f"Prediction IDs do not match positions for {key}")
    return {
        f"{key}:{metric}": np.array([preds[pos_id][metric] for pos_id in ids])
        for key, preds in predictions.items()
        for metric in METRICS
    }


def summarize(split, positions, predictions, baseline="base"):
    arrays = arrays_for(positions, predictions)
    if split == "nov2026":
        return run_bootstrap_slices(positions, arrays, "tournament", baseline, 1000, 1503, list(predictions))

    by_event = defaultdict(list)
    for i, pos in enumerate(positions):
        by_event[pos["event_key"]].append(i)
    return clustered_bootstrap(by_event, arrays, baseline, model_keys=list(predictions), cluster_by="event")


def predict(data, out, split, positions, checkpoint, precision, mode, table):
    key = f"{checkpoint}_{precision}_{mode}"
    path = out / f"maia_{key}_{split}.jsonl"
    if not path.exists():
        suffix = "fp32" if precision == "fp32" else "int8-per-channel"
        model = data / "23m-ft" / checkpoint / f"maia3-23m-{suffix}.onnx"
        temp_path = path.with_suffix(".tmp")
        print(f"Evaluating {key} on {split} ({len(positions)} positions)", flush=True)
        stats = run_maia.run_maia_on_positions(
            model, positions, temp_path, use_classical_map=mode == "classical",
            use_band_elo=mode == "classical" and split != "nov2026", classical_table=table,
        )
        temp_path.replace(path)
        print(f"{key} {split}: {stats}", flush=True)
    return key, load_jsonl_by_id(path)


def run_predictions(data, out, datasets):
    calibrate.verify_encoder()
    move_match.verify_policy_decoding()
    table = calibrate_combined.load_classical_calibration()
    all_predictions = {}
    for split, positions in datasets.items():
        base = data / "23m/rerank" / f"maia_23m_int8_{split}.jsonl"
        predictions = {"base": load_jsonl_by_id(base)}
        precisions = PRECISIONS if split == "nov2026" else ("int8",)
        for checkpoint in CHECKPOINTS:
            for precision in precisions:
                for mode in MODES:
                    key, preds = predict(data, out, split, positions, checkpoint, precision, mode, table)
                    predictions[key] = preds
        all_predictions[split] = predictions
    return all_predictions


def rerank(data, out, datasets, predictions, chosen, disjoint_eval):
    results = {}
    reranked_predictions = {split: {} for split in ("eval", "nov2026")}
    new_seed_caches = defaultdict(list)
    # Use the same transform/scale search and fit objective as SIG-1537.
    for checkpoint, mode in {"base": "classical", **chosen}.items():
        key = "base" if checkpoint == "base" else f"{checkpoint}_int8_{mode}"
        maia, sf = {}, {}
        for split in datasets:
            maia[split] = list(predictions[split][key].values())
            base_sf = data / "23m/rerank" / f"sf_23m_int8_{split}_d10.jsonl"
            if checkpoint == "base":
                sf_path = base_sf
            else:
                sf_path = out / f"sf_{key}_{split}_d10.jsonl"
                seeds = new_seed_caches[split] + [
                    data / "rerank/site" / f"sf_{label}_{split}_d10.jsonl"
                    for label in ("base", "finetuned")
                ] + [data / "23m/rerank" / f"sf_23m_fp32_{split}_d10.jsonl", base_sf]
                subprocess.run([
                    sys.executable, str(MAIA_DIR / "stockfish_rerank/run_stockfish.py"),
                    "--maia-cache", str(out / f"maia_{key}_{split}.jsonl"),
                    "--out", str(sf_path), "--engine", "lite", "--depth", "10", "--workers", "6",
                    *(arg for seed in seeds for arg in ("--seed-cache", str(seed))),
                ], check=True)
                new_seed_caches[split].append(sf_path)
            sf[split] = load_jsonl_by_id(sf_path)

        configs = []
        for transform, scale in fit_site.VARIANTS:
            weight, fit_lp = fit_w_1d(maia["fit"], sf["fit"], 5, transform, scale)
            configs.append((fit_lp, transform, scale, round(weight, 4)))
        _, transform, scale, weight = max(configs, key=lambda config: config[0])
        result = {"transform": transform, "scale": scale, "weight": weight}
        for split in ("eval", "nov2026"):
            values = eval_config_on_set(maia[split], sf[split], 5, weight, transform, scale)
            reranked = {
                row["id"]: {metric: values[i][j] for i, metric in enumerate(METRICS)}
                for j, row in enumerate(maia[split])
            }
            reranked_predictions[split][checkpoint] = reranked
            result[split] = summarize(
                split, datasets[split], {"raw": predictions[split][key], "reranked": reranked}, "raw"
            )
        results[checkpoint] = result
        print(f"Finished re-rank for {checkpoint}, w={weight}", flush=True)
    results["paired_vs_base"] = {
        split: summarize(split, datasets[split], preds)
        for split, preds in reranked_predictions.items()
    }
    results["paired_vs_base"]["eval_event_disjoint"] = summarize_subset(
        disjoint_eval, reranked_predictions["eval"]
    )
    return results


def summarize_subset(positions, predictions):
    ids = [row["id"] for row in positions]
    return summarize(
        "eval", positions,
        {key: {pos_id: preds[pos_id] for pos_id in ids} for key, preds in predictions.items()},
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, default=Path("/home/danilo/data/maia"))
    parser.add_argument("--out", type=Path)
    parser.add_argument("--predict-only", action="store_true")
    args = parser.parse_args()
    data = args.data
    out = args.out or data / "23m-ft/evaluation"
    out.mkdir(parents=True, exist_ok=True)
    datasets = {
        split: eval_onnx.load_positions(data / f"rerank/site/site_{split}_positions.jsonl")
        for split in ("fit", "eval")
    }
    datasets["nov2026"] = eval_onnx.load_positions(data / "humanfish-nov2026/positions.jsonl")
    predictions = run_predictions(data, out, datasets)
    summary = {split: summarize(split, rows, predictions[split]) for split, rows in datasets.items()}
    fit_events = {row["event_key"] for row in datasets["fit"]}
    eval_events = {row["event_key"] for row in datasets["eval"]}
    disjoint_eval = [row for row in datasets["eval"] if row["event_key"] not in fit_events]
    summary["shared_fit_eval_event_labels"] = len(fit_events & eval_events)
    summary["eval_event_disjoint"] = summarize_subset(disjoint_eval, predictions["eval"])
    fit = summary["fit"]["point"]
    chosen = {
        checkpoint: max(MODES, key=lambda mode: fit[f"{checkpoint}_int8_{mode}:top1"])
        for checkpoint in CHECKPOINTS
    }
    print(f"Elo modes selected on Lumbra fit top-1: {chosen}", flush=True)
    summary["chosen_modes"] = chosen
    summary["quantization"] = {
        checkpoint: {
            mode: summarize(
                "nov2026", datasets["nov2026"], {
                    precision: predictions["nov2026"][f"{checkpoint}_{precision}_{mode}"]
                    for precision in PRECISIONS
                }, "fp32"
            )["overall"]
            for mode in MODES
        }
        for checkpoint in CHECKPOINTS
    }
    (out / "policy_summary.json").write_text(json.dumps(summary, indent=2) + "\n")
    if not args.predict_only:
        results = rerank(data, out, datasets, predictions, chosen, disjoint_eval)
        (out / "rerank_summary.json").write_text(json.dumps(results, indent=2) + "\n")


if __name__ == "__main__":
    main()
