#!/usr/bin/env python3
"""Compute game-clustered bootstrap metrics, parity check, and generate report.md."""

from __future__ import annotations

import argparse
import json
import sys
from collections import defaultdict
from pathlib import Path

import numpy as np

from protocol import load_protocol, resolve_protocol_path

DEFAULT_POSITIONS = Path("/home/danilo/data/maia/humanfish-nov2026/positions.jsonl")
DEFAULT_SUMMARY = Path("/home/danilo/data/maia/humanfish-nov2026/positions_summary.json")
DEFAULT_MANIFEST = Path("/home/danilo/data/maia/humanfish-nov2026/raw/manifest.json")
DEFAULT_CONTAMINATION = Path("/home/danilo/data/maia/humanfish-nov2026/contamination.json")
DEFAULT_PREDS_DIR = Path("/home/danilo/data/maia/humanfish-nov2026/preds")
DEFAULT_REPORT = Path(__file__).resolve().parent / "report.md"
DEFAULT_METRICS_JSON = Path("/home/danilo/data/maia/humanfish-nov2026/metrics_summary.json")

MODEL_ORDER = [
    ("5m_classical", "(a) Maia-3 5M ONNX (Classical 2900)"),
    ("5m_raw", "(b) Maia-3 5M ONNX (Raw FIDE)"),
    ("5m_finetuned", "(c) Maia-3 5M Finetuned OTB-v1 ONNX (Raw FIDE)"),
    ("maia3-23m", "(d) Maia-3 23M PyTorch GPU (Raw FIDE)"),
    ("maia3-79m", "(e) Maia-3 79M PyTorch GPU (Raw FIDE)"),
    ("toby2_accurate", "(f) Toby 2 Accurate (unmodified, RTX 3090)"),
]

TC_CLASSES = ["overall", "classical", "rapid", "blitz"]


def load_preds(path: Path) -> dict[str, dict]:
    preds = {}
    with path.open("r", encoding="utf-8") as f:
        for line in f:
            row = json.loads(line)
            preds[row["id"]] = row
    return preds


def clustered_bootstrap(
    rows_by_cluster: dict[str, list[int]],
    arrays: dict[str, np.ndarray],
    baseline_key: str,
    n_boot: int = 1000,
    seed: int = 1503,
    model_keys: list[str] | None = None,
    cluster_by: str = "game",
) -> dict:
    cluster_ids = sorted(rows_by_cluster.keys())
    c_count = len(cluster_ids)
    counts = np.array([len(rows_by_cluster[c]) for c in cluster_ids], dtype=np.float64)

    # Aggregate per-cluster sums for each metric vector
    cluster_sums: dict[str, np.ndarray] = {}
    for name, vec in arrays.items():
        cs = np.array([vec[rows_by_cluster[c]].sum() for c in cluster_ids], dtype=np.float64)
        cluster_sums[name] = cs

    total_n = float(counts.sum())
    point = {name: float(cs.sum() / total_n) for name, cs in cluster_sums.items()}

    rng = np.random.default_rng(seed)
    boot_indices = rng.integers(0, c_count, size=(n_boot, c_count))
    boot_denoms = counts[boot_indices].sum(axis=1)

    ci = {}
    diff_ci = {}
    diff_point = {}
    for name, cs in cluster_sums.items():
        boot_vals = cs[boot_indices].sum(axis=1) / boot_denoms
        ci[name] = [float(np.percentile(boot_vals, 2.5)), float(np.percentile(boot_vals, 97.5))]

    keys_to_eval = model_keys if model_keys is not None else [k for k, _ in MODEL_ORDER]
    # Paired differences vs baseline_key for each metric
    for metric in ("top1", "top3", "log_prob"):
        base_name = f"{baseline_key}:{metric}"
        if base_name not in cluster_sums:
            continue
        base_cs = cluster_sums[base_name]
        base_boot = base_cs[boot_indices].sum(axis=1) / boot_denoms
        for model_key in keys_to_eval:
            name = f"{model_key}:{metric}"
            if name not in cluster_sums:
                continue
            diff_point[name] = point[name] - point[base_name]
            if model_key == baseline_key:
                diff_ci[name] = [0.0, 0.0]
            else:
                m_boot = cluster_sums[name][boot_indices].sum(axis=1) / boot_denoms - base_boot
                diff_ci[name] = [float(np.percentile(m_boot, 2.5)), float(np.percentile(m_boot, 97.5))]

    out = {
        "n_positions": int(total_n),
        "n_clusters": c_count,
        "cluster_by": cluster_by,
        "point": point,
        "ci95": ci,
        "diff_vs_baseline": diff_point,
        "diff_vs_baseline_ci95": diff_ci,
        "diff_vs_a": diff_point,
        "diff_vs_a_ci95": diff_ci,
    }
    if cluster_by == "game":
        out["n_games"] = c_count
    elif cluster_by == "tournament":
        out["n_tournaments"] = c_count
    return out


def run_bootstrap_slices(
    positions: list[dict],
    arrays: dict[str, np.ndarray],
    cluster_by: str,
    baseline_key: str,
    n_boot: int,
    seed: int,
    model_keys: list[str],
) -> dict[str, dict]:
    if cluster_by not in ("game", "tournament"):
        raise ValueError(f"Unsupported cluster_by: {cluster_by!r}")
    cluster_field = "game_id" if cluster_by == "game" else "tournament"
    results: dict[str, dict] = {}
    for tc in TC_CLASSES:
        rows_by_cluster: dict[str, list[int]] = defaultdict(list)
        for idx, p in enumerate(positions):
            if tc == "overall" or p["time_control_class"] == tc:
                rows_by_cluster[p[cluster_field]].append(idx)
        if not rows_by_cluster:
            print(f"Warning: no positions for slice {tc!r}; skipping", file=sys.stderr)
            continue
        results[tc] = clustered_bootstrap(
            rows_by_cluster,
            arrays,
            baseline_key=baseline_key,
            n_boot=n_boot,
            seed=seed,
            model_keys=model_keys,
            cluster_by=cluster_by,
        )
    return results


def fmt_pct(val: float, ci: list[float]) -> str:
    return f"{val * 100:.2f}% [{ci[0] * 100:.2f}%, {ci[1] * 100:.2f}%]"


def fmt_lp(val: float, ci: list[float]) -> str:
    return f"{val:.4f} [{ci[0]:.4f}, {ci[1]:.4f}]"


def fmt_diff_pct(val: float, ci: list[float]) -> str:
    return f"{val * 100:+.2f} pp [{ci[0] * 100:+.2f}, {ci[1] * 100:+.2f}]"


def fmt_diff_lp(val: float, ci: list[float]) -> str:
    return f"{val:+.4f} [{ci[0]:+.4f}, {ci[1]:+.4f}]"


def render_bootstrap_section(
    lines: list[str],
    title: str,
    slices: dict[str, dict],
    model_order: list[tuple[str, str]],
    baseline_key: str,
    cluster_label: str,
) -> None:
    lines.append(f"\n## {title}\n")
    for tc in TC_CLASSES:
        if tc not in slices:
            continue
        sl = slices[tc]
        n_clusters = sl["n_clusters"]
        lines.append(f"### {tc.capitalize()} (N = {sl['n_positions']} positions, {n_clusters} {cluster_label})\n")
        lines.append(
            f"| Model | Top-1 [95% CI] | Top-3 [95% CI] | Mean Log-Prob [95% CI] | Δ Top-1 vs {baseline_key} | Δ Log-Prob vs {baseline_key} |"
        )
        lines.append("| --- | --- | --- | --- | --- | --- |")
        for key, label in model_order:
            t1 = fmt_pct(sl["point"][f"{key}:top1"], sl["ci95"][f"{key}:top1"])
            t3 = fmt_pct(sl["point"][f"{key}:top3"], sl["ci95"][f"{key}:top3"])
            lp = fmt_lp(sl["point"][f"{key}:log_prob"], sl["ci95"][f"{key}:log_prob"])
            if key == baseline_key:
                dt1 = "—"
                dlp = "—"
            else:
                dt1 = fmt_diff_pct(sl["diff_vs_baseline"][f"{key}:top1"], sl["diff_vs_baseline_ci95"][f"{key}:top1"])
                dlp = fmt_diff_lp(sl["diff_vs_baseline"][f"{key}:log_prob"], sl["diff_vs_baseline_ci95"][f"{key}:log_prob"])
            lines.append(f"| {label} | {t1} | {t3} | {lp} | {dt1} | {dlp} |")
        lines.append("")


def main() -> None:
    parser = argparse.ArgumentParser(description="Analyze results and generate report.md")
    parser.add_argument("--protocol", type=Path, default=None, help="Path to protocol JSON")
    parser.add_argument("--positions", type=Path, default=None)
    parser.add_argument("--summary", type=Path, default=None)
    parser.add_argument("--manifest", type=Path, default=None)
    parser.add_argument("--contamination", type=Path, default=None)
    parser.add_argument("--preds-dir", type=Path, default=None)
    parser.add_argument("--report", type=Path, default=None)
    parser.add_argument("--metrics-json", type=Path, default=None)
    parser.add_argument("--n-boot", type=int, default=None)
    parser.add_argument("--seed", type=int, default=None)
    args = parser.parse_args()

    proto = load_protocol(args.protocol) if args.protocol is not None else None
    if proto is not None:
        paths = proto.get("paths", {})
        positions_path = args.positions or (
            resolve_protocol_path(paths["positions"]) if "positions" in paths else DEFAULT_POSITIONS
        )
        summary_path = args.summary or (
            resolve_protocol_path(paths["summary"]) if "summary" in paths else DEFAULT_SUMMARY
        )
        raw_dir = resolve_protocol_path(paths["raw_dir"]) if "raw_dir" in paths else DEFAULT_MANIFEST.parent
        manifest_path = args.manifest or (raw_dir / "manifest.json")
        contamination_path = args.contamination or (
            resolve_protocol_path(paths["contamination"]) if "contamination" in paths else DEFAULT_CONTAMINATION
        )
        preds_dir = args.preds_dir or (
            resolve_protocol_path(paths["preds_dir"]) if "preds_dir" in paths else DEFAULT_PREDS_DIR
        )
        report_path = args.report or (
            resolve_protocol_path(paths["report"]) if "report" in paths else DEFAULT_REPORT
        )
        metrics_json_path = args.metrics_json or (
            resolve_protocol_path(paths["metrics_json"]) if "metrics_json" in paths else DEFAULT_METRICS_JSON
        )
        primary_boot = proto["statistics"]["primary_bootstrap"]
        n_boot = args.n_boot if args.n_boot is not None else primary_boot["n_boot"]
        seed = args.seed if args.seed is not None else primary_boot["seed"]
        baseline_key = proto["statistics"]["baseline_model"]
        primary_cluster = primary_boot["cluster_by"]
        # Each bootstrap uses the settings the protocol registered for its cluster type.
        boot_settings = {
            b["cluster_by"]: (
                args.n_boot if args.n_boot is not None else b["n_boot"],
                args.seed if args.seed is not None else b["seed"],
            )
            for b in (primary_boot, proto["statistics"]["reference_bootstrap"])
        }
    else:
        positions_path = args.positions or DEFAULT_POSITIONS
        summary_path = args.summary or DEFAULT_SUMMARY
        manifest_path = args.manifest or DEFAULT_MANIFEST
        contamination_path = args.contamination or DEFAULT_CONTAMINATION
        preds_dir = args.preds_dir or DEFAULT_PREDS_DIR
        report_path = args.report or DEFAULT_REPORT
        metrics_json_path = args.metrics_json or DEFAULT_METRICS_JSON
        n_boot = args.n_boot if args.n_boot is not None else 1000
        seed = args.seed if args.seed is not None else 1503
        baseline_key = "5m_classical"
        primary_cluster = "game"
        boot_settings = {"game": (n_boot, seed), "tournament": (n_boot, seed)}

    positions = [json.loads(line) for line in positions_path.read_text(encoding="utf-8").splitlines() if line.strip()]
    pos_ids = [p["id"] for p in positions]
    pos_summary = json.loads(summary_path.read_text(encoding="utf-8"))
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    contamination = json.loads(contamination_path.read_text(encoding="utf-8"))

    # Load model predictions: use MODEL_ORDER when all 6 exist (or no --protocol), else discover *.jsonl
    loaded_preds: dict[str, dict[str, dict]] = {}
    model_order: list[tuple[str, str]] = []
    if proto is None:
        for key, label in MODEL_ORDER:
            p = preds_dir / f"{key}.jsonl"
            if not p.exists():
                raise FileNotFoundError(f"Missing predictions file: {p}")
            loaded_preds[key] = load_preds(p)
            model_order.append((key, label))
    else:
        known_labels = dict(MODEL_ORDER)
        if all((preds_dir / f"{key}.jsonl").exists() for key, _ in MODEL_ORDER):
            for key, label in MODEL_ORDER:
                loaded_preds[key] = load_preds(preds_dir / f"{key}.jsonl")
                model_order.append((key, label))
        else:
            for p in sorted(preds_dir.glob("*.jsonl")):
                key = p.stem
                if key == "maia3-5m" and (preds_dir / "5m_raw.jsonl").exists():
                    continue
                loaded_preds[key] = load_preds(p)
                model_order.append((key, known_labels.get(key, key)))
        if baseline_key not in loaded_preds:
            raise FileNotFoundError(f"Missing baseline predictions file: {preds_dir / (baseline_key + '.jsonl')}")

    model_keys = [k for k, _ in model_order]

    parity = None
    pt_5m_path = preds_dir / "maia3-5m.jsonl"
    if pt_5m_path.exists() and "5m_raw" in loaded_preds:
        pt_5m = load_preds(pt_5m_path)
        onnx_5m = loaded_preds["5m_raw"]
        t1_agree = sum(1 for pid in pos_ids if pt_5m[pid]["pred_top3"][0] == onnx_5m[pid]["pred_top3"][0])
        lp_diffs = [abs(pt_5m[pid]["log_prob"] - onnx_5m[pid]["log_prob"]) for pid in pos_ids]
        pt_t1 = sum(pt_5m[pid]["top1"] for pid in pos_ids) / len(pos_ids)
        ox_t1 = sum(onnx_5m[pid]["top1"] for pid in pos_ids) / len(pos_ids)
        pt_lp = sum(pt_5m[pid]["log_prob"] for pid in pos_ids) / len(pos_ids)
        ox_lp = sum(onnx_5m[pid]["log_prob"] for pid in pos_ids) / len(pos_ids)
        parity = {
            "n": len(pos_ids),
            "onnx_top1": ox_t1,
            "pytorch_top1": pt_t1,
            "top1_agreement": t1_agree / len(pos_ids),
            "onnx_mean_log_prob": ox_lp,
            "pytorch_mean_log_prob": pt_lp,
            "mean_abs_log_prob_diff": float(np.mean(lp_diffs)),
            "max_abs_log_prob_diff": float(np.max(lp_diffs)),
        }

    # Build aligned metric vectors
    arrays: dict[str, np.ndarray] = {}
    for key, _ in model_order:
        pmap = loaded_preds[key]
        arrays[f"{key}:top1"] = np.array([pmap[pid]["top1"] for pid in pos_ids], dtype=np.float64)
        arrays[f"{key}:top3"] = np.array([pmap[pid]["top3"] for pid in pos_ids], dtype=np.float64)
        arrays[f"{key}:log_prob"] = np.array([pmap[pid]["log_prob"] for pid in pos_ids], dtype=np.float64)

    if not positions:
        raise SystemExit(f"No positions found in {positions_path}")

    results_by_slice = run_bootstrap_slices(
        positions,
        arrays,
        cluster_by="game",
        baseline_key=baseline_key,
        n_boot=boot_settings["game"][0],
        seed=boot_settings["game"][1],
        model_keys=model_keys,
    )
    results_by_slice_tournament = run_bootstrap_slices(
        positions,
        arrays,
        cluster_by="tournament",
        baseline_key=baseline_key,
        n_boot=boot_settings["tournament"][0],
        seed=boot_settings["tournament"][1],
        model_keys=model_keys,
    )

    metrics_out = {
        "protocol": proto["name"] if proto is not None else None,
        "baseline_model": baseline_key,
        "primary_cluster": primary_cluster,
        "parity_5m_onnx_vs_pytorch": parity,
        "slices": results_by_slice,
        "slices_tournament": results_by_slice_tournament,
        "positions_summary": pos_summary,
        "contamination": contamination,
    }
    metrics_json_path.parent.mkdir(parents=True, exist_ok=True)
    report_path.parent.mkdir(parents=True, exist_ok=True)
    metrics_json_path.write_text(json.dumps(metrics_out, indent=2), encoding="utf-8")

    # Build Markdown report
    lines: list[str] = []
    lines.append("# HumanFish November 2026 Move-Prediction Benchmark (SIG-1531)\n")
    lines.append(
        "Replication of HumanFish's November 2026 prospective move-prediction test set "
        "(`2026-11-01` to `2026-11-26`) and evaluation of Maia-3 models (5M ONNX, 5M OTB-v1 fine-tuned ONNX, 23M PyTorch, 79M PyTorch) and Toby 2 Accurate (run unmodified as a UCI engine; Toby © Yosha Iglesias, toby.tribychess.org).\n"
    )

    lines.append("## 1. Dataset & Filtering Summary\n")
    lines.append(
        f"- **Tournaments downloaded:** {manifest['downloaded']}/{manifest['total_requested']} "
        f"(missing: {', '.join(manifest['missing']) if manifest['missing'] else 'none'})"
    )
    lines.append(f"- **Raw PGN games:** {pos_summary['total_raw_games']}")
    lines.append(
        f"- **Kept games / sampled positions:** **{pos_summary['kept_games']} games / {pos_summary['total_positions']} positions** "
        f"(seed `{pos_summary['seed']}`)"
    )
    lines.append(
        f"- **Published references:** HumanFish reported 450 games / 2,698 positions (13 tournaments); "
        f"Toby 2 reported 523 games / 3,136 positions (12/13 tournaments)."
    )
    lines.append("- **Filter drops:**")
    for k, v in pos_summary["filter_drops"].items():
        lines.append(f"  - `{k}`: {v}")
    lines.append("- **Positions per time-control class:**")
    for tc in ("classical", "rapid", "blitz"):
        cnt = pos_summary["positions_per_time_control_class"].get(tc, 0)
        pct = 100.0 * cnt / pos_summary["total_positions"]
        lines.append(f"  - `{tc}`: {cnt} ({pct:.1f}%)")
    lines.append("\n### Games & Positions per Tournament\n")
    lines.append("| Tournament | ID | Raw Games | Kept Games | Sampled Positions |")
    lines.append("| --- | --- | ---: | ---: | ---: |")
    for entry in manifest["tournaments"]:
        tname = entry["name"] or entry["query_name"]
        tid = entry["id"] or "—"
        raw_g = entry["game_count"]
        kept_g = pos_summary["games_per_tournament"].get(tname, 0)
        pos_c = pos_summary["positions_per_tournament"].get(tname, 0)
        lines.append(f"| {tname} | `{tid}` | {raw_g} | {kept_g} | {pos_c} |")

    games_ge_cutoff = contamination.get("games_date_ge_cutoff", contamination.get("games_date_ge_2026_11", 0))
    cutoff_label = contamination.get("cutoff_date", "2026.11")
    lines.append("\n## 2. Contamination Check (`LumbrasGigabase_OTB_Complete.pgn`)\n")
    lines.append(
        f"- **Total games scanned:** {contamination['total_games_scanned']:,}\n"
        f"- **Max valid `YYYY.MM.DD` date in PGN:** `{contamination['max_valid_ymd']}` "
        f"(games with `Date >= {cutoff_label}`: {games_ge_cutoff})\n"
        f"- **Games with a partial date (`?`) that could fall in the test window:** "
        f"{contamination.get('games_partial_date_maybe_in_window', 0):,}; these were checked by players and moves too\n"
        f"- **Matched test games (players + compatible date + moves):** **{contamination['contaminated_games_count']}** / {contamination['test_games_checked']}"
    )

    if parity is not None:
        lines.append("\n## 3. PyTorch vs ONNX Parity Check (Maia-3 5M, Raw FIDE)\n")
        lines.append(
            f"- **Positions:** {parity['n']}\n"
            f"- **ONNX 5M Top-1:** {parity['onnx_top1'] * 100:.2f}% | **PyTorch 5M Top-1:** {parity['pytorch_top1'] * 100:.2f}% "
            f"(exact top-1 move agreement: {parity['top1_agreement'] * 100:.2f}%)\n"
            f"- **ONNX 5M Mean Log-Prob:** {parity['onnx_mean_log_prob']:.6f} | **PyTorch 5M Mean Log-Prob:** {parity['pytorch_mean_log_prob']:.6f} "
            f"(mean |Δ|: {parity['mean_abs_log_prob_diff']:.2e}, max |Δ|: {parity['max_abs_log_prob_diff']:.2e})"
        )

    if primary_cluster == "tournament":
        render_bootstrap_section(
            lines,
            f"4. Model Evaluation — Primary (95% Tournament-Clustered Bootstrap CIs, {boot_settings['tournament'][0]:,} Resamples, Seed {boot_settings['tournament'][1]})",
            results_by_slice_tournament,
            model_order,
            baseline_key,
            "tournaments",
        )
        render_bootstrap_section(
            lines,
            f"4b. Reference (95% Game-Clustered Bootstrap CIs, {boot_settings['game'][0]:,} Resamples, Seed {boot_settings['game'][1]})",
            results_by_slice,
            model_order,
            baseline_key,
            "games",
        )
    else:
        render_bootstrap_section(
            lines,
            f"4. Model Evaluation (95% Game-Clustered Bootstrap CIs, {boot_settings['game'][0]:,} Resamples, Seed {boot_settings['game'][1]})",
            results_by_slice,
            model_order,
            baseline_key,
            "games",
        )
        render_bootstrap_section(
            lines,
            f"4b. Reference (95% Tournament-Clustered Bootstrap CIs, {boot_settings['tournament'][0]:,} Resamples, Seed {boot_settings['tournament'][1]})",
            results_by_slice_tournament,
            model_order,
            baseline_key,
            "tournaments",
        )

    ov = results_by_slice["overall"]["point"]
    if all(f"{k}:top1" in ov for k, _ in MODEL_ORDER):
        lines.append("## 5. Published Numbers vs Ours\n")
        lines.append("| Model / System | Published Top-1 | Published Top-3 | Our Top-1 (All) | Our Top-3 (All) | Notes |")
        lines.append("| --- | ---: | ---: | ---: | ---: | --- |")
        lines.append("| HumanFish (Nov 2026, N=2,698) | 65.9% | — | — | — | Published on humanfish.vercel.app |")
        lines.append("| DSC-150M (Nov 2026, N=2,698) | 63.0% | — | — | — | Published on humanfish.vercel.app |")
        lines.append(
            f"| Toby 2 Accurate (Nov 2026, N=3,136) | 67.5% | 92.6% | {ov['toby2_accurate:top1'] * 100:.2f}% | "
            f"{ov['toby2_accurate:top3'] * 100:.2f}% | Published: 523 games, 12/13 tournaments; ours: run unmodified on the same positions |"
        )
        lines.append(
            f"| Maia-3 79M (Raw FIDE) | 57.2% | — | {ov['maia3-79m:top1'] * 100:.2f}% | {ov['maia3-79m:top3'] * 100:.2f}% | "
            f"Published: 5-fold tournament-recalibrated on N=2,698 |"
        )
        lines.append(
            f"| Maia-3 23M (Raw FIDE) | 55.6% | — | {ov['maia3-23m:top1'] * 100:.2f}% | {ov['maia3-23m:top3'] * 100:.2f}% | "
            f"Published: 5-fold tournament-recalibrated on N=2,698 |"
        )
        lines.append(
            f"| Maia-3 5M ONNX (Classical 2900) | — | — | {ov['5m_classical:top1'] * 100:.2f}% | {ov['5m_classical:top3'] * 100:.2f}% | "
            f"Both FIDE ratings mapped via classical-calibration.ts |"
        )
        lines.append(
            f"| Maia-3 5M ONNX (Raw FIDE) | — | — | {ov['5m_raw:top1'] * 100:.2f}% | {ov['5m_raw:top3'] * 100:.2f}% | Uncalibrated FIDE |"
        )
        lines.append(
            f"| Maia-3 5M Finetuned OTB-v1 ONNX | — | — | {ov['5m_finetuned:top1'] * 100:.2f}% | {ov['5m_finetuned:top3'] * 100:.2f}% | "
            f"Fine-tuned on LumbrasGigabase OTB |"
        )

    lines.append("\n## 6. Methodological Differences & Caveats\n")
    lines.append(
        "- **Tournament coverage:** All 13 tournaments from `prospective_nov2026_report.json` were found and downloaded via the Lichess broadcast API "
        f"(whereas Toby 2 reported 12/13). Our dataset has {pos_summary['kept_games']:,} games / {pos_summary['total_positions']:,} positions vs HumanFish's 450 games / 2,698 positions and Toby 2's 523 games / 3,136 positions.\n"
        "- **Sampling seed:** We sampled 1 ply uniformly from each of 6 equal buckets over `[12, total_plies - 1]` with deterministic seed `1503`; "
        "HumanFish's exact random seed and exact start ply (`after move 6` = ply 12) may differ slightly in bucket boundaries. "
        "A game shorter than 18 plies has fewer than 6 plies to sample, so it contributes fewer positions (one game here gives 4).\n"
        "- **Time-control classification:** Lichess broadcast `fideTC` metadata mislabeled `Total Chess World Championship Tour Pilot 2026 | Finals` as `standard` "
        "(despite containing `180+2`, `900+10`, `600`, and `2700+30` games) and `WR Women's Chess Tour 2026 - Grand Final | Rapid` as `blitz`. "
        "We therefore inferred `time_control_class` primarily from the PGN `TimeControl` tag, falling back to the initial `%clk` timestamp when `TimeControl` is `?`, "
        "and finally to tournament name / `fideTC`.\n"
        "- **Classical mapping for (a):** `classical-calibration.ts` maps FIDE bands `2400` and `2600+` to `2900`. As on the site, we applied this mapping to both players and passed the mapped rating as `self_elo` and `oppo_elo`.\n"
        f"- **Confidence intervals:** We computed both game-clustered and tournament-clustered bootstrap (game: {boot_settings['game'][0]:,} resamples, seed `{boot_settings['game'][1]}`; tournament: {boot_settings['tournament'][0]:,} resamples, seed `{boot_settings['tournament'][1]}`); HumanFish also noted that tournament-clustered intervals are wider than game-clustered intervals."
    )
    lines.append(
        "- **Toby 2:** run unmodified as a UCI engine (Linux full release 2.0, `Toby 2 Product = Accurate`, FIDE ratings, "
        "time control, base time/increment and game clocks from the PGN, `MultiPV 500`). Probabilities are Toby's listed "
        "moves; a played move it does not list (10 of 3,196 positions) gets the `1e-9` floor, which only affects log-prob. "
        "A first run under systemd fell back silently to `Standard` because the GPU tools were not on `PATH`; on the same "
        "positions Standard scored 67.43% top-1 / 92.68% top-3, almost the same as Accurate. The runner now aborts on that fallback."
    )

    lines.append("\n## 7. Reproduction Commands\n")
    lines.append("```bash")
    lines.append("# 1. Download Lichess broadcast PGNs")
    lines.append("/home/danilo/data/maia/venv-calib/bin/python scripts/maia/humanfish_bench/download_tournaments.py")
    lines.append("")
    lines.append("# 2. Build positions.jsonl (seed 1503)")
    lines.append("/home/danilo/data/maia/venv-calib/bin/python scripts/maia/humanfish_bench/build_positions.py")
    lines.append("")
    lines.append("# 3. Check contamination in LumbrasGigabase_OTB_Complete.pgn")
    lines.append("/home/danilo/data/maia/venv-calib/bin/python scripts/maia/humanfish_bench/check_contamination.py")
    lines.append("")
    lines.append("# 4. Evaluate ONNX models (a)-(c) on VM CPU")
    lines.append("/home/danilo/data/maia/venv-calib/bin/python scripts/maia/humanfish_bench/eval_onnx.py")
    lines.append("")
    lines.append("# 5. Evaluate PyTorch models (5m parity, 23m, 79m) on desktop GPU")
    lines.append("# ~/maia-ft/.venv/bin/python ~/humanfish-nov2026/eval_pytorch.py --model maia3-5m --positions ~/humanfish-nov2026/positions.jsonl --out ~/humanfish-nov2026/preds/maia3-5m.jsonl")
    lines.append("# ~/maia-ft/.venv/bin/python ~/humanfish-nov2026/eval_pytorch.py --model maia3-23m --positions ~/humanfish-nov2026/positions.jsonl --out ~/humanfish-nov2026/preds/maia3-23m.jsonl")
    lines.append("# ~/maia-ft/.venv/bin/python ~/humanfish-nov2026/eval_pytorch.py --model maia3-79m --positions ~/humanfish-nov2026/positions.jsonl --out ~/humanfish-nov2026/preds/maia3-79m.jsonl")
    lines.append("")
    lines.append("# 5b. Toby 2 Accurate on the desktop GPU (see TOBY.md), then convert its output")
    lines.append("# ~/toby/bench/run_toby_systemd.sh ~/toby/bench/nov2026/positions.jsonl ~/toby/bench/nov2026/toby_predictions.jsonl")
    lines.append("# copy toby_predictions.jsonl to /home/danilo/data/maia/humanfish-nov2026/toby_raw.jsonl, then:")
    lines.append("/home/danilo/data/maia/venv-calib/bin/python scripts/maia/humanfish_bench/convert_toby.py")
    lines.append("")
    lines.append("# 6. Compute bootstrap CIs and generate report.md")
    lines.append("/home/danilo/data/maia/venv-calib/bin/python scripts/maia/humanfish_bench/analyze_results.py")
    lines.append("")
    lines.append("# 7. Run self-tests")
    lines.append("/home/danilo/data/maia/venv-calib/bin/python scripts/maia/humanfish_bench/test_humanfish_bench.py")
    lines.append("```")

    report_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"Wrote report to {report_path} and metrics to {metrics_json_path}")


if __name__ == "__main__":
    main()
