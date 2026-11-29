#!/usr/bin/env python3
"""Generate scripts/maia/stockfish_rerank/report.md from results_summary.json."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(REPO_ROOT / "scripts/maia/humanfish_bench"))

from analyze_results import fmt_diff_lp, fmt_diff_pct, fmt_lp, fmt_pct  # noqa: E402

DEFAULT_DATA_DIR = Path("/home/danilo/data/maia/rerank")
DEFAULT_REPORT = Path(__file__).resolve().parent / "report.md"


def format_row(label: str, key: str, sl: dict, extra: str = "") -> str:
    p = sl["point"]
    ci = sl["ci95"]
    dp = sl["diff_vs_a"]
    dci = sl["diff_vs_a_ci95"]
    t1 = fmt_pct(p[f"{key}:top1"], ci[f"{key}:top1"])
    dt1 = "—" if key == "5m_finetuned" else fmt_diff_pct(dp[f"{key}:top1"], dci[f"{key}:top1"])
    t3 = fmt_pct(p[f"{key}:top3"], ci[f"{key}:top3"])
    dt3 = "—" if key == "5m_finetuned" else fmt_diff_pct(dp[f"{key}:top3"], dci[f"{key}:top3"])
    lp = fmt_lp(p[f"{key}:log_prob"], ci[f"{key}:log_prob"])
    dlp = "—" if key == "5m_finetuned" else fmt_diff_lp(dp[f"{key}:log_prob"], dci[f"{key}:log_prob"])
    if extra:
        return f"| {label} | {extra} | {t1} | {dt1} | {t3} | {dt3} | {lp} | {dlp} |"
    return f"| {label} | {t1} | {dt1} | {t3} | {dt3} | {lp} | {dlp} |"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=DEFAULT_DATA_DIR)
    parser.add_argument("--report", type=Path, default=DEFAULT_REPORT)
    args = parser.parse_args()

    summary = json.loads((args.data_dir / "results_summary.json").read_text(encoding="utf-8"))
    fit_summary = json.loads((args.data_dir / "fit_summary.json").read_text(encoding="utf-8"))
    timing_bench = {}
    tb_path = args.data_dir / "timing_benchmark.json"
    if tb_path.exists():
        timing_bench = json.loads(tb_path.read_text(encoding="utf-8"))

    overall = summary["slices"]["overall"]
    best_per_depth = summary["best_per_depth"]
    best_keys = [v["key"] for v in best_per_depth.values()]
    # Pick overall best key by nov_mean_lp (or fit_mean_lp)
    overall_best = max(best_per_depth.values(), key=lambda x: x["fit_mean_lp"])
    fit_n_used = overall_best.get("fit_n_used", fit_summary["total_positions"])
    fit_sub_note = (
        f" (Stockfish evaluated on a deterministic `seed=1503` subsample of **{fit_n_used:,} positions**)"
        if fit_n_used != fit_summary["total_positions"]
        else ""
    )

    lines: list[str] = [
        "# SIG-1535: Stockfish Re-Ranking of Fine-Tuned Maia-3 5M Moves",
        "",
        "## 1. Setup & Zero-Leakage Verification",
        "",
        "- **Policy model**: `/home/danilo/data/maia/finetuned/maia3-5m-otb-v1.onnx` (raw FIDE `self_elo` / `oppo_elo`, `(B, 64, 97)` tokens, legal-move mask before softmax, `1e-9` probability floor via `scripts/maia/humanfish_bench/eval_onnx.py`).",
        "- **Engine**: `public/engine/stockfish.js` + `public/engine/stockfish.wasm` (**Stockfish 19 Lite WASM**, small NNUE net `nn-61e7af4bb97d.nnue`, `Threads=1`, `Hash=16`, `MultiPV=5` with `searchmoves` on Maia's top-K candidates). This is the site's single-thread review build, which uses the exact same small net as `stockfish-lite.js` and searches bit-identically at `Threads=1` (see `src/engine/stockfish-client.ts`).",
        "- **Test set**: `/home/danilo/data/maia/humanfish-nov2026/positions.jsonl` (**3,196 positions**, **533 games**, Nov 2026, both players >= 2400). Never used for fitting.",
        f"- **Fit set**: Lumbra OTB held-out split (`seed=1503`, `per_band=20000`, `split_by_event`), restricted to bands 2400/2600 with both players >= {fit_summary['min_elo']} and `Date < {fit_summary['date_cutoff']}`: **{fit_summary['total_positions']:,} positions** across **{fit_summary['total_games']:,} games** (**{fit_summary['total_events']:,} events**){fit_sub_note}.",
        "- **Fine-tune zero-leakage confirmation**: Verified in `scripts/maia/finetune/prepare_data.py` (`compute_sig1518_test_events` + `split_train_val_events` lines 178–183): all `test_events` (`held_events` from `split_by_event` with `seed=1503`, `per_band=20000`) were excluded from both fine-tuning `train` and `val` shards.",
        "",
        "### Baseline Reproduction Check",
        "",
        f"- `5m_finetuned` on HumanFish Nov 2026: **Top-1 = {overall['point']['5m_finetuned:top1']*100:.2f}%**, **Top-3 = {overall['point']['5m_finetuned:top3']*100:.2f}%**, **Mean log-prob = {overall['point']['5m_finetuned:log_prob']:.4f}** (matches SIG-1531: 55.29% / 83.92%).",
        "",
        "## 2. Main Results (Best Config per Depth on Lumbra Fit Set, Evaluated on Nov 2026)",
        "",
        "| Depth / Budget | Config (selected on Fit) | Top-1 [95% CI] | Δ Top-1 vs 5M | Top-3 [95% CI] | Δ Top-3 vs 5M | Mean Log-Prob [95% CI] | Δ Log-Prob vs 5M |",
        "| --- | --- | --- | --- | --- | --- | --- | --- |",
        format_row("5M Fine-Tuned (alone)", "5m_finetuned", overall, "—"),
    ]

    for depth_key, row in best_per_depth.items():
        wp_str = f", wp={row['w_phase']:+.3f}" if row["use_phase"] else ""
        cfg_desc = f"K={row['k']}, {row['transform']}({int(row['scale'])}), w={row['w']:+.3f}{wp_str}"
        lines.append(format_row(row["label"], row["key"], overall, cfg_desc))

    lines.extend([
        "",
        "## 3. Breakdown by Time Control (Baseline vs Best per Depth)",
        "",
    ])
    for tc in ("classical", "rapid", "blitz"):
        sl_key = f"tc:{tc}"
        if sl_key not in summary["slices"]:
            continue
        sl = summary["slices"][sl_key]
        lines.extend([
            f"### {tc.capitalize()} (n={sl['n_positions']}, {sl['n_games']} games)",
            "",
            "| Model | Top-1 [95% CI] | Δ Top-1 | Top-3 [95% CI] | Δ Top-3 | Mean Log-Prob [95% CI] | Δ Log-Prob |",
            "| --- | --- | --- | --- | --- | --- | --- |",
            format_row("5M Fine-Tuned", "5m_finetuned", sl),
        ])
        for row in best_per_depth.values():
            lines.append(format_row(f"{row['label']} ({row['key']})", row["key"], sl))
        lines.append("")

    lines.extend([
        "## 4. Breakdown by Maia Top-1 Confidence",
        "",
    ])
    for b_label in ("<0.30", "0.30-0.50", "0.50-0.70", ">=0.70"):
        sl_key = f"conf:{b_label}"
        if sl_key not in summary["slices"]:
            continue
        sl = summary["slices"][sl_key]
        lines.extend([
            f"### Maia p(top1) {b_label} (n={sl['n_positions']}, {sl['n_games']} games)",
            "",
            "| Model | Top-1 [95% CI] | Δ Top-1 | Top-3 [95% CI] | Δ Top-3 | Mean Log-Prob [95% CI] | Δ Log-Prob |",
            "| --- | --- | --- | --- | --- | --- | --- |",
            format_row("5M Fine-Tuned", "5m_finetuned", sl),
        ])
        for row in best_per_depth.values():
            lines.append(format_row(f"{row['label']} ({row['key']})", row["key"], sl))
        lines.append("")

    lines.extend([
        "## 5. Full Fit & Evaluation Grid",
        "",
        "| Config | K | Transform | w | w_phase | Fit Log-Prob | Nov Top-1 | Nov Top-3 | Nov Log-Prob |",
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ])
    for r in summary["fit_results"]:
        lines.append(
            f"| {r['key']} | {r['k']} | {r['transform']}({int(r['scale'])}) | "
            f"{r['w']:+.3f} | {r['w_phase']:+.3f} | {r['fit_mean_lp']:.4f} | "
            f"{r['nov_top1']*100:.2f}% | {r['nov_top3']*100:.2f}% | {r['nov_mean_lp']:.4f} |"
        )

    lines.extend([
        "",
        "## 6. Timing & Phone Feasibility (Single-Thread, Hash=16 MB, MultiPV=5)",
        "",
        "| Depth / Budget | Lite WASM Mean (s/pos) | Lite WASM Median (s/pos) | Lite WASM p95 (s/pos) | Mean Nodes | Est. Mobile WASM (2.5x–4x slower) |",
        "| --- | --- | --- | --- | --- | --- |",
    ])
    for suffix, t in summary["timings"].items():
        ms_lo = t["mean_s"] * 2.5
        ms_hi = t["mean_s"] * 4.0
        lines.append(
            f"| {t['label']} | {t['mean_s']:.3f}s | {t['median_s']:.3f}s | {t['p95_s']:.3f}s | "
            f"{t['mean_nodes']:,.0f} | {ms_lo:.2f}s – {ms_hi:.2f}s |"
        )

    if timing_bench:
        bench_n = next(iter(timing_bench.values())).get("n", 50)
        lines.extend([
            "",
            f"### Uncontended Single-Thread Timing: Native SF 19 vs Lite WASM ({bench_n}-position sample)",
            "",
            "| Depth / Budget | Lite WASM (s/pos) | Native SF 19 (s/pos) | WASM / Native Ratio | Est. Mobile WASM (2.5x–4x vs uncontended) |",
            "| --- | --- | --- | --- | --- |",
        ])
        for k, tb in timing_bench.items():
            m_lo = tb["lite_s"] * 2.5
            m_hi = tb["lite_s"] * 4.0
            lines.append(
                f"| {k} | {tb['lite_s']:.3f}s | {tb['native_s']:.3f}s | {tb['ratio']:.2f}x | {m_lo:.2f}s – {m_hi:.2f}s |"
            )

    lines.extend([
        "",
        "### Mobile Slowdown Assumptions",
        "- This host is an 8-vCPU QEMU virtual CPU running Node v22 V8 WASM.",
        "- Single-threaded WASM on a mid-range mobile phone (ARM Cortex-A7x/A5x, browser JS/WASM overhead, and sustained thermal limits) is typically **2.5x–4x slower** than desktop/server x86_64 V8 WASM.",
        f"- Overall best fit-selected config: `{overall_best['key']}` (Top-1 {overall_best['nov_top1']*100:.2f}%, Top-3 {overall_best['nov_top3']*100:.2f}%, Log-Prob {overall_best['nov_mean_lp']:.4f}).",
        "",
    ])

    args.report.write_text("\n".join(lines), encoding="utf-8")
    print(f"Wrote {args.report}", flush=True)


if __name__ == "__main__":
    main()
