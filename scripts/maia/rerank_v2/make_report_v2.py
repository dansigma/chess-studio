#!/usr/bin/env python3
"""Generate scripts/maia/rerank_v2/report.md from experiment JSON outputs."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

DEFAULT_DATA_DIR = Path("/home/danilo/data/maia/rerank_v2")
DEFAULT_OUT = Path(__file__).resolve().parent / "report.md"


def fmt_pct(s: dict) -> str:
    return f"{s['mean']*100:.2f}% [{s['ci_lo']*100:.2f}%, {s['ci_hi']*100:.2f}%]"


def fmt_dpp(s: dict) -> str:
    return f"{s['mean']*100:+.2f} pp [{s['ci_lo']*100:+.2f}, {s['ci_hi']*100:+.2f}]"


def fmt_lp(s: dict) -> str:
    return f"{s['mean']:.4f} [{s['ci_lo']:.4f}, {s['ci_hi']:.4f}]"


def fmt_dlp(s: dict) -> str:
    return f"{s['mean']:+.4f} [{s['ci_lo']:+.4f}, {s['ci_hi']:+.4f}]"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=DEFAULT_DATA_DIR)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    args = parser.parse_args()

    d = args.data_dir
    ev = json.loads((d / "eval_summary.json").read_text(encoding="utf-8"))
    parity = json.loads((d / "parity_2k.json").read_text(encoding="utf-8"))
    lite_cost = json.loads((d / "lite_cost_bench.json").read_text(encoding="utf-8"))
    js_bench = json.loads((d / "js_bench.json").read_text(encoding="utf-8"))

    lines = [
        "# Richer Stockfish Re-Ranker v2 for Maia-3 23M INT8 (SIG-1540)",
        "",
        f"- Fit set: {ev['n_fit']:,} positions (Lumbra held-out fit-half events, bands 1800–2600, date < 2026-11)",
        f"- Lumbra eval set: {ev['n_eval']:,} positions (event-clustered CIs)",
        f"- HumanFish Nov 2026 set: {ev['n_nov']:,} positions (game-clustered CIs)",
        f"- Chosen browser model: `{ev['chosen_browser_model']}` ({ev['weights_bytes']:,} bytes JSON)",
        "",
        "## 1. Main Results (Lumbra Eval Overall & HumanFish Nov 2026)",
        "",
        "| Dataset | Model | Top-1 (95% CI) | ΔTop-1 vs Baseline | Top-3 (95% CI) | Mean Log-Prob (95% CI) | ΔLog-Prob vs Baseline |",
        "|---|---|---|---|---|---|---|",
    ]

    for ds_label, ds_key in [("Lumbra Eval", "eval_overall"), ("Nov 2026", "nov_overall")]:
        block = ev[ds_key]
        for mname in ("raw", "baseline", "linear", "mlp", "lgbm"):
            if mname not in block:
                continue
            r = block[mname]
            lines.append(
                f"| {ds_label} | {mname} | {fmt_pct(r['top1'])} | {fmt_dpp(r['delta_vs_base']['top1'])} | "
                f"{fmt_pct(r['top3'])} | {fmt_lp(r['log_prob'])} | {fmt_dlp(r['delta_vs_base']['log_prob'])} |"
            )

    lines.extend([
        "",
        "## 2. Lumbra Eval Per-Band Breakdown",
        "",
        "| Band | Model | Top-1 | ΔTop-1 vs Base | Top-3 | Mean Log-Prob | ΔLog-Prob vs Base |",
        "|---|---|---|---|---|---|---|",
    ])
    for band in ("1800", "2000", "2200", "2400", "2600"):
        block = ev["eval_by_band"][band]
        for mname in ("raw", "baseline", "linear", "mlp", "lgbm"):
            if mname not in block:
                continue
            r = block[mname]
            lines.append(
                f"| {band} | {mname} | {fmt_pct(r['top1'])} | {fmt_dpp(r['delta_vs_base']['top1'])} | "
                f"{fmt_pct(r['top3'])} | {fmt_lp(r['log_prob'])} | {fmt_dlp(r['delta_vs_base']['log_prob'])} |"
            )

    lines.extend([
        "",
        f"## 3. Feature Group Ablation (on `{ev['chosen_browser_model']}`)",
        "",
        "Delta is `(ablated - full)` so negative values show the contribution of the dropped group.",
        "",
        "| Dropped Group | Eval ΔTop-1 | Eval ΔLog-Prob | Nov ΔTop-1 | Nov ΔLog-Prob |",
        "|---|---|---|---|---|",
    ])
    for grp, r in ev["ablation"].items():
        lines.append(
            f"| {grp} | {fmt_dpp(r['eval']['delta_vs_base']['top1'])} | {fmt_dlp(r['eval']['delta_vs_base']['log_prob'])} | "
            f"{fmt_dpp(r['nov']['delta_vs_base']['top1'])} | {fmt_dlp(r['nov']['delta_vs_base']['log_prob'])} |"
        )

    lines.extend([
        "",
        "## 4. Native vs Lite Parity (2k Positions)",
        "",
        f"- Positions: {parity['n_positions']:,} ({parity['n_candidate_pairs']:,} candidate score pairs)",
        f"- `sf_best` agreement: {parity['sf_best_agreement']*100:.2f}%",
        f"- Candidate top-1 agreement: {parity['cand_top1_agreement']*100:.2f}%",
        f"- Exact candidate order agreement: {parity['exact_order_agreement']*100:.2f}%",
        f"- Exact cp match rate: {parity['exact_cp_match_rate']*100:.2f}%",
        f"- |Δcp| mean / median / p95: {parity['abs_cp_diff_mean']:.2f} / {parity['abs_cp_diff_median']:.1f} / {parity['abs_cp_diff_p95']:.1f}",
        f"- |Δwp| mean / median / p95: {parity['abs_wp_diff_mean']:.5f} / {parity['abs_wp_diff_median']:.5f} / {parity['abs_wp_diff_p95']:.5f}",
        "",
        "## 5. Browser Cost",
        "",
        f"- Exported model (`{ev['chosen_browser_model']}`): {ev['weights_bytes']:,} bytes (`{ev['weights_bytes']/1024:.2f} KiB`)",
        f"- Node JS inference time: {js_bench['us_per_position']:.3f} µs/pos ({js_bench['ms_per_position']:.6f} ms/pos over {js_bench['n_iters']:,} iterations)",
        f"- Stockfish Lite WASM d10 unconstrained search ({lite_cost['n_positions']} positions): "
        f"mean {lite_cost['unconstrained_ms_mean']:.1f} ms (median {lite_cost['unconstrained_ms_median']:.1f} ms, p95 {lite_cost['unconstrained_ms_p95']:.1f} ms)",
        f"- Stockfish Lite WASM d10 candidate MultiPV search: "
        f"mean {lite_cost['candidate_ms_mean']:.1f} ms (median {lite_cost['candidate_ms_median']:.1f} ms, p95 {lite_cost['candidate_ms_p95']:.1f} ms)",
        f"- Unconstrained overhead vs candidate-only: +{lite_cost['overhead_pct_mean']:.1f}% (total mean {lite_cost['total_ms_mean']:.1f} ms/pos)",
        "",
    ])

    args.out.write_text("\n".join(lines), encoding="utf-8")
    print(f"Wrote {args.out}", flush=True)


if __name__ == "__main__":
    main()
