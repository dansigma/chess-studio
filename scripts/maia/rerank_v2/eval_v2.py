#!/usr/bin/env python3
"""Cross-validate, train, ablate, export, and evaluate Maia-3 rerank_v2 models."""

from __future__ import annotations

import argparse
import json
import sys
from collections import defaultdict
from pathlib import Path

import numpy as np

REPO_ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(Path(__file__).resolve().parent))

from features import FEATURE_GROUPS, FEATURE_NAMES, PositionData, load_dataset  # noqa: E402
from models import (  # noqa: E402
    BASELINE_W_BY_BAND,
    LinearReranker,
    MLPReranker,
    evaluate_baseline,
    evaluate_from_probs,
    fit_lightgbm_reranker,
    fit_linear_reranker,
    fit_mlp_reranker,
    grouped_kfold_indices,
)

BANDS = [1800, 2000, 2200, 2400, 2600]
DEFAULT_DATA_DIR = Path("/home/danilo/data/maia/rerank_v2")


def load_sf_by_id(path: Path) -> dict[str, dict]:
    out: dict[str, dict] = {}
    with path.open("r", encoding="utf-8") as f:
        for line in f:
            if line.strip():
                r = json.loads(line)
                out[r["id"]] = r
    return out


def cluster_bootstrap_vs_ref(
    cluster_ids: list[str],
    model_arrays: tuple[np.ndarray, np.ndarray, np.ndarray],
    ref_arrays: tuple[np.ndarray, np.ndarray, np.ndarray],
    n_boot: int = 1000,
    seed: int = 1540,
) -> dict:
    """Cluster bootstrap for model metrics and paired difference vs reference (baseline)."""
    by_cluster: dict[str, list[int]] = defaultdict(list)
    for i, cid in enumerate(cluster_ids):
        by_cluster[cid].append(i)
    clusters = [np.array(idxs, dtype=np.int64) for idxs in by_cluster.values()]
    n_clusters = len(clusters)
    rng = np.random.default_rng(seed)

    mt1, mt3, mlp = model_arrays
    rt1, rt3, rlp = ref_arrays

    boot_mt1 = np.empty(n_boot)
    boot_mt3 = np.empty(n_boot)
    boot_mlp = np.empty(n_boot)
    boot_dt1 = np.empty(n_boot)
    boot_dt3 = np.empty(n_boot)
    boot_dlp = np.empty(n_boot)

    for b in range(n_boot):
        chosen = rng.integers(0, n_clusters, size=n_clusters)
        idx = np.concatenate([clusters[c] for c in chosen])
        m1, m3, ml = mt1[idx].mean(), mt3[idx].mean(), mlp[idx].mean()
        r1, r3, rl = rt1[idx].mean(), rt3[idx].mean(), rlp[idx].mean()
        boot_mt1[b], boot_mt3[b], boot_mlp[b] = m1, m3, ml
        boot_dt1[b], boot_dt3[b], boot_dlp[b] = m1 - r1, m3 - r3, ml - rl

    def summarize(point: float, boot: np.ndarray) -> dict:
        lo, hi = np.percentile(boot, [2.5, 97.5])
        return {"mean": float(point), "ci_lo": float(lo), "ci_hi": float(hi)}

    return {
        "n": len(cluster_ids),
        "n_clusters": n_clusters,
        "top1": summarize(float(mt1.mean()), boot_mt1),
        "top3": summarize(float(mt3.mean()), boot_mt3),
        "log_prob": summarize(float(mlp.mean()), boot_mlp),
        "delta_vs_base": {
            "top1": summarize(float(mt1.mean() - rt1.mean()), boot_dt1),
            "top3": summarize(float(mt3.mean() - rt3.mean()), boot_dt3),
            "log_prob": summarize(float(mlp.mean() - rlp.mean()), boot_dlp),
        },
    }


def cv_select_linear(
    fit_pos: list[PositionData], folds: list[tuple[np.ndarray, np.ndarray]]
) -> tuple[float, dict]:
    grid = [1e-4, 1e-3, 1e-2, 1e-1, 1.0]
    results = []
    for l2 in grid:
        fold_lps = []
        for tr_idx, val_idx in folds:
            tr = [fit_pos[i] for i in tr_idx]
            val = [fit_pos[i] for i in val_idx]
            m = fit_linear_reranker(tr, l2=l2)
            probs = m.predict_probs(val)
            _, _, lp = evaluate_from_probs(val, probs)
            fold_lps.append(float(lp.mean()))
        mean_lp = float(np.mean(fold_lps))
        results.append({"l2": l2, "cv_log_prob": mean_lp})
        print(f"  CV Linear l2={l2}: log_prob={mean_lp:.5f}", flush=True)
    best = max(results, key=lambda x: x["cv_log_prob"])
    return float(best["l2"]), {"grid": results, "best": best}


def cv_select_mlp(
    fit_pos: list[PositionData], folds: list[tuple[np.ndarray, np.ndarray]]
) -> tuple[dict, dict]:
    grid = [
        {"hidden": 64, "l2": 1e-4, "epochs": 30, "lr": 3e-3},
        {"hidden": 64, "l2": 1e-3, "epochs": 30, "lr": 3e-3},
        {"hidden": 64, "l2": 1e-2, "epochs": 30, "lr": 3e-3},
        {"hidden": 64, "l2": 1e-3, "epochs": 45, "lr": 2e-3},
    ]
    results = []
    for cfg in grid:
        fold_lps = []
        for tr_idx, val_idx in folds:
            tr = [fit_pos[i] for i in tr_idx]
            val = [fit_pos[i] for i in val_idx]
            m = fit_mlp_reranker(tr, **cfg)
            probs = m.predict_probs(val)
            _, _, lp = evaluate_from_probs(val, probs)
            fold_lps.append(float(lp.mean()))
        mean_lp = float(np.mean(fold_lps))
        results.append({**cfg, "cv_log_prob": mean_lp})
        print(f"  CV MLP {cfg}: log_prob={mean_lp:.5f}", flush=True)
    best = max(results, key=lambda x: x["cv_log_prob"])
    best_cfg = {k: best[k] for k in ("hidden", "l2", "epochs", "lr")}
    return best_cfg, {"grid": results, "best": best}


def cv_select_lgbm(
    fit_pos: list[PositionData], folds: list[tuple[np.ndarray, np.ndarray]]
) -> tuple[dict, dict]:
    grid = [
        {"num_leaves": 15, "num_boost_round": 150, "learning_rate": 0.05, "reg_lambda": 2.0},
        {"num_leaves": 31, "num_boost_round": 150, "learning_rate": 0.05, "reg_lambda": 2.0},
        {"num_leaves": 31, "num_boost_round": 250, "learning_rate": 0.05, "reg_lambda": 5.0},
    ]
    results = []
    for cfg in grid:
        fold_lps = []
        for tr_idx, val_idx in folds:
            tr = [fit_pos[i] for i in tr_idx]
            val = [fit_pos[i] for i in val_idx]
            m = fit_lightgbm_reranker(tr, **cfg)
            probs = m.predict_probs(val)
            _, _, lp = evaluate_from_probs(val, probs)
            fold_lps.append(float(lp.mean()))
        mean_lp = float(np.mean(fold_lps))
        results.append({**cfg, "cv_log_prob": mean_lp})
        print(f"  CV LGBM {cfg}: log_prob={mean_lp:.5f}", flush=True)
    best = max(results, key=lambda x: x["cv_log_prob"])
    best_cfg = {k: best[k] for k in ("num_leaves", "num_boost_round", "learning_rate", "reg_lambda")}
    return best_cfg, {"grid": results, "best": best}


def export_model_json(model: LinearReranker | MLPReranker, out_path: Path) -> int:
    if isinstance(model, LinearReranker):
        payload = {
            "type": "linear",
            "features": [FEATURE_NAMES[i] for i in model.feature_indices],
            "mean": [round(float(x), 6) for x in model.mean],
            "std": [float(x) for x in model.std],
            "weights": [round(float(x), 6) for x in model.weights],
            "bias": round(float(model.bias), 6),
        }
    else:
        payload = {
            "type": "mlp",
            "activation": "tanh",
            "features": [FEATURE_NAMES[i] for i in model.feature_indices],
            "mean": [round(float(x), 6) for x in model.mean],
            "std": [float(x) for x in model.std],
            "W1": [[round(float(v), 6) for v in row] for row in model.W1],
            "b1": [round(float(v), 6) for v in model.b1],
            "W2": [[round(float(v), 6) for v in row] for row in model.W2],
            "b2": [round(float(v), 6) for v in model.b2],
            "W3": [round(float(v), 6) for v in model.W3],
            "b3": round(float(model.b3), 6),
        }
    out_path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(payload, separators=(",", ":"))
    out_path.write_text(text, encoding="utf-8")
    return len(text.encode("utf-8"))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=DEFAULT_DATA_DIR)
    parser.add_argument("--model-tag", choices=["23m", "23mft"], default="23m")
    parser.add_argument(
        "--nov-positions", type=Path,
        default=Path("/home/danilo/data/maia/humanfish-nov2026/positions.jsonl"),
    )
    parser.add_argument("--n-boot", type=int, default=1000)
    parser.add_argument("--seed", type=int, default=1540)
    parser.add_argument("--skip-lgbm", action="store_true")
    args = parser.parse_args()

    d = args.data_dir
    print("Loading fit, eval, nov2026 datasets...", flush=True)
    tag = args.model_tag
    nov_metadata = {
        row["id"]: {key: row[key] for key in ("tournament", "time_control_class")}
        for row in load_sf_by_id(args.nov_positions).values()
    }

    def load_split(split: str, include_sf_best: bool = True) -> list[PositionData]:
        return load_dataset(
            d / f"maia_{tag}_int8_{split}_v2.jsonl",
            d / f"sf_{tag}_int8_{split}_v2.jsonl",
            include_sf_best=include_sf_best,
            metadata=nov_metadata if split == "nov2026" else None,
        )

    fit_pos, eval_pos, nov_pos = (load_split(split) for split in ("fit", "eval", "nov2026"))
    overlap = {p.cluster_id for p in fit_pos} & {p.cluster_id for p in eval_pos}
    if overlap:
        raise ValueError(f"Fit/eval events overlap: {sorted(overlap)[:5]}")
    sf_eval = load_sf_by_id(d / f"sf_{tag}_int8_eval_baseline.jsonl")
    sf_nov = load_sf_by_id(d / f"sf_{tag}_int8_nov2026_baseline.jsonl")
    baseline_weights = dict.fromkeys(BANDS, -2.0816) if tag == "23mft" else BASELINE_W_BY_BAND
    print(f"Loaded: fit={len(fit_pos)}, eval={len(eval_pos)}, nov={len(nov_pos)}", flush=True)

    folds = grouped_kfold_indices([p.cluster_id for p in fit_pos], n_folds=5, seed=args.seed)

    print("Running 5-fold event-grouped CV on fit set...", flush=True)
    best_l2, lin_cv = cv_select_linear(fit_pos, folds)
    best_mlp_cfg, mlp_cv = cv_select_mlp(fit_pos, folds)
    lgbm_cv = None
    best_lgbm_cfg = None
    if not args.skip_lgbm:
        best_lgbm_cfg, lgbm_cv = cv_select_lgbm(fit_pos, folds)

    print("Fitting final models on full fit set...", flush=True)
    m_lin = fit_linear_reranker(fit_pos, l2=best_l2)
    m_mlp = fit_mlp_reranker(fit_pos, **best_mlp_cfg)
    m_lgbm = fit_lightgbm_reranker(fit_pos, **best_lgbm_cfg) if best_lgbm_cfg else None

    # Choose browser model between Linear (b) and MLP (c) by CV log_prob
    lin_best_cv = lin_cv["best"]["cv_log_prob"]
    mlp_best_cv = mlp_cv["best"]["cv_log_prob"]
    chosen_browser_name = "mlp" if mlp_best_cv >= lin_best_cv else "linear"
    chosen_browser_model = m_mlp if chosen_browser_name == "mlp" else m_lin
    weights_paths = {name: d / f"rerank_v2_{tag}_{name}_weights.json" for name in ("linear", "mlp")}
    weights_sizes = {
        "linear": export_model_json(m_lin, weights_paths["linear"]),
        "mlp": export_model_json(m_mlp, weights_paths["mlp"]),
    }
    weights_path = weights_paths[chosen_browser_name]
    weights_bytes = weights_sizes[chosen_browser_name]
    print(
        f"Chosen browser model: {chosen_browser_name} (CV {max(lin_best_cv, mlp_best_cv):.5f}), "
        f"exported {weights_bytes} bytes -> {weights_path}",
        flush=True,
    )

    # Evaluate all models on Lumbra eval and Nov 2026
    def eval_all_on(positions: list[PositionData], sf_map: dict[str, dict]) -> dict:
        raw_arr = (
            np.array([p.raw_top1 for p in positions], dtype=np.float64),
            np.array([p.raw_top3 for p in positions], dtype=np.float64),
            np.array([p.raw_log_prob for p in positions], dtype=np.float64),
        )
        base_arr = evaluate_baseline(positions, sf_map, baseline_weights)
        lin_arr = evaluate_from_probs(positions, m_lin.predict_probs(positions))
        mlp_arr = evaluate_from_probs(positions, m_mlp.predict_probs(positions))
        models_map: dict[str, tuple[np.ndarray, np.ndarray, np.ndarray]] = {
            "raw": raw_arr,
            "baseline": base_arr,
            "linear": lin_arr,
            "mlp": mlp_arr,
        }
        if m_lgbm is not None:
            models_map["lgbm"] = evaluate_from_probs(positions, m_lgbm.predict_probs(positions))

        cids = [p.cluster_id for p in positions]
        return {
            name: cluster_bootstrap_vs_ref(cids, arr, base_arr, n_boot=args.n_boot, seed=args.seed)
            for name, arr in models_map.items()
        }

    eval_overall = eval_all_on(eval_pos, sf_eval)
    eval_by_band = {}
    for band in BANDS:
        sub = [p for p in eval_pos if p.band == band]
        eval_by_band[str(band)] = eval_all_on(sub, sf_eval)
    nov_overall = eval_all_on(nov_pos, sf_nov)
    nov_by_time_control = {
        tc: eval_all_on([p for p in nov_pos if p.time_control == tc], sf_nov)
        for tc in ("classical", "rapid", "blitz")
    }

    # Feature group ablation on the chosen browser model
    print(f"Running feature group ablation on {chosen_browser_name}...", flush=True)
    ablation = {}
    eval_cids = [p.cluster_id for p in eval_pos]
    nov_cids = [p.cluster_id for p in nov_pos]
    full_eval_arr = evaluate_from_probs(eval_pos, chosen_browser_model.predict_probs(eval_pos))
    full_nov_arr = evaluate_from_probs(nov_pos, chosen_browser_model.predict_probs(nov_pos))

    for grp_name, drop_cols in FEATURE_GROUPS.items():
        keep_idx = [i for i, fname in enumerate(FEATURE_NAMES) if fname not in drop_cols]
        if chosen_browser_name == "mlp":
            m_abl = fit_mlp_reranker(fit_pos, feature_indices=keep_idx, **best_mlp_cfg)
        else:
            m_abl = fit_linear_reranker(fit_pos, l2=best_l2, feature_indices=keep_idx)
        abl_eval_arr = evaluate_from_probs(eval_pos, m_abl.predict_probs(eval_pos))
        abl_nov_arr = evaluate_from_probs(nov_pos, m_abl.predict_probs(nov_pos))
        ablation[grp_name] = {
            "dropped_features": drop_cols,
            "eval": cluster_bootstrap_vs_ref(
                eval_cids, abl_eval_arr, full_eval_arr, n_boot=args.n_boot, seed=args.seed
            ),
            "nov": cluster_bootstrap_vs_ref(
                nov_cids, abl_nov_arr, full_nov_arr, n_boot=args.n_boot, seed=args.seed
            ),
        }

    print("Running Maia top-five-only candidate ablation...", flush=True)
    fit_top5, eval_top5, nov_top5 = (
        load_split(split, include_sf_best=False) for split in ("fit", "eval", "nov2026")
    )
    m_top5 = (
        fit_mlp_reranker(fit_top5, **best_mlp_cfg) if chosen_browser_name == "mlp"
        else fit_linear_reranker(fit_top5, l2=best_l2)
    )
    ablation["extra_sf_candidate"] = {
        label: cluster_bootstrap_vs_ref(
            cids, evaluate_from_probs(rows, m_top5.predict_probs(rows)), full,
            n_boot=args.n_boot, seed=args.seed,
        )
        for label, cids, rows, full in (
            ("eval", eval_cids, eval_top5, full_eval_arr),
            ("nov", nov_cids, nov_top5, full_nov_arr),
        )
    }

    summary = {
        "n_fit": len(fit_pos),
        "n_eval": len(eval_pos),
        "n_nov": len(nov_pos),
        "cv": {"linear": lin_cv, "mlp": mlp_cv, "lgbm": lgbm_cv},
        "chosen_browser_model": chosen_browser_name,
        "weights_path": str(weights_path),
        "weights_bytes": weights_sizes,
        "eval_overall": eval_overall,
        "eval_by_band": eval_by_band,
        "nov_overall": nov_overall,
        "nov_by_time_control": nov_by_time_control,
        "ablation": ablation,
    }
    out_json = d / f"eval_summary_{tag}.json"
    out_json.write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote {out_json}", flush=True)


if __name__ == "__main__":
    main()
