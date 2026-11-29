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


def load_json(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def table(lines: list[str], title: str, groups: list[tuple[str, dict]]) -> None:
    lines.extend([
        f"### {title}",
        "",
        "| Set (positions / clusters) | Model | Top-1 | Top-3 | Mean log p | ΔTop-1 | ΔTop-3 | ΔMean log p |",
        "|---|---|---:|---:|---:|---:|---:|---:|",
    ])
    labels = {
        "raw": "Raw Maia", "baseline": "Current d10", "linear": "v2 linear",
        "mlp": "v2 MLP", "lgbm": "LightGBM",
    }
    for group, block in groups:
        for name, label in labels.items():
            r = block[name]
            delta = r["delta_vs_base"]
            lines.append(
                f"| {group} ({r['n']:,} / {r['n_clusters']:,}) | {label} | "
                f"{fmt_pct(r['top1'])} | {fmt_pct(r['top3'])} | {fmt_lp(r['log_prob'])} | "
                f"{fmt_dpp(delta['top1'])} | {fmt_dpp(delta['top3'])} | {fmt_dlp(delta['log_prob'])} |"
            )
    lines.append("")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=DEFAULT_DATA_DIR)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    args = parser.parse_args()

    d = args.data_dir
    models = {
        "23m": "Base 23M INT8 with classical mapping",
        "23mft": "Fine-tuned 23M INT8 with raw FIDE Elo",
    }
    results = {tag: load_json(d / f"eval_summary_{tag}.json") for tag in models}
    parity = load_json(d / "parity_2k.json")
    lines = [
        "# Maia-3 23M richer Stockfish re-ranker (SIG-1540)",
        "",
        "Brackets show 95% percentile CIs from 1,000 cluster-bootstrap draws. "
        "Deltas are paired against the current d10 re-rank within each Maia model. "
        "Lumbra clusters are event keys and HumanFish clusters are tournaments.",
        "",
    ]
    for tag, title in models.items():
        ev = results[tag]
        lines.extend([f"## {title}", ""])
        table(lines, "Overall", [
            ("Lumbra eval", ev["eval_overall"]),
            ("HumanFish Nov 2026", ev["nov_overall"]),
        ])
        table(lines, "Lumbra eval by rating band", list(ev["eval_by_band"].items()))
        table(lines, "HumanFish Nov 2026 by time control", list(ev["nov_by_time_control"].items()))

    lines.extend([
        "## Ablations",
        "",
        "Each row refits the model family selected by fit-half CV with the indicated features "
        "or candidate removed. Deltas are paired against the full model. The candidate ablation "
        "keeps the existing search data and drops the extra move before feature extraction and "
        "training. It isolates candidate membership with the available cached scores.",
        "",
    ])
    for tag, title in models.items():
        ev = results[tag]
        lines.extend([
            f"### {title} ({ev['chosen_browser_model']})",
            "",
            "| Removed | Set | ΔTop-1 | ΔTop-3 | ΔMean log p |",
            "|---|---|---:|---:|---:|",
        ])
        for group, r in ev["ablation"].items():
            for split, label in (("eval", "Lumbra eval"), ("nov", "HumanFish Nov")):
                delta = r[split]["delta_vs_base"]
                lines.append(
                    f"| {group.replace('_', ' ')} | {label} | {fmt_dpp(delta['top1'])} | "
                    f"{fmt_dpp(delta['top3'])} | {fmt_dlp(delta['log_prob'])} |"
                )
        lines.append("")

    lines.extend([
        "## Runtime and size",
        "",
        "| Maia | Re-ranker | Exported JSON bytes | JS ms/position |",
        "|---|---|---:|---:|",
    ])
    for tag in models:
        for family in ("linear", "mlp"):
            bench = load_json(d / f"js_bench_{tag}_{family}.json")
            lines.append(
                f"| {tag} | {family} | {results[tag]['weights_bytes'][family]:,} | "
                f"{bench['ms_per_position']:.6f} |"
            )

    lines.extend([
        "",
        "The 34-feature linear model has 35 learned parameters. The MLP has two 64-unit "
        "tanh layers and 6,465 learned parameters. Each Node benchmark scores six candidates "
        "and normalizes the probabilities. It uses pre-extracted features and excludes "
        "Stockfish, move feature extraction, and browser device variability.",
        "",
        "| Maia | Stockfish Lite WASM d10 | Mean ms | Median ms | p95 ms | Mean nodes |",
        "|---|---|---:|---:|---:|---:|",
    ])
    overhead = []
    for tag in models:
        cost = load_json(d / f"lite_cost_bench_{tag}.json")
        overhead.append(f"{tag} {cost['overhead_pct_mean']:+.1f}%")
        phases = {
            "baseline": "Current top-five MultiPV",
            "unconstrained": "v2 unconstrained",
            "candidate": "v2 candidate MultiPV",
            "total": "v2 total",
        }
        cost["total_nodes_mean"] = cost["unconstrained_nodes_mean"] + cost["candidate_nodes_mean"]
        for key, label in phases.items():
            lines.append(
                f"| {tag} | {label} | {cost[f'{key}_ms_mean']:.1f} | "
                f"{cost[f'{key}_ms_median']:.1f} | {cost[f'{key}_ms_p95']:.1f} | "
                f"{cost[f'{key}_nodes_mean']:,.0f} |"
            )

    lines.extend([
        "",
        f"The paired timing sample uses the same {cost['n_positions']} randomly selected "
        f"Lumbra eval positions for both models. The full v2 search changed mean Stockfish "
        f"time by {', '.join(overhead)}. The d4/d6 features read existing UCI info lines "
        "and require zero additional searches. The extra search is the unconstrained "
        "d10 pass, unless a matching result is already available.",
        "",
        "## Evaluation protocol",
        "",
        "- Each re-ranker used the same 40,000 Lumbra fit-half positions, sampled across five "
        "bands and disjoint by event key from the 12,502 eval-half positions. Selection used "
        "mean played-move log probability in five event-grouped folds, then refit on the entire fit half.",
    ])
    for tag, title in models.items():
        ev = results[tag]
        scores = ", ".join(
            f"{family} {ev['cv'][family]['best']['cv_log_prob']:.4f}"
            for family in ("linear", "mlp", "lgbm")
        )
        lines.append(f"- {title} CV scores were {scores}. Browser candidate selected by CV was {ev['chosen_browser_model']}.")
    lines.extend([
        "- The base model uses site band inputs for both players on Lumbra, mapped "
        "1800/2000/2200/2400/2600+ to 2300/2500/2700/2900/2900. The inherited Nov cache "
        "maps each player's recorded Elo independently by the same table.",
        "- The fine-tuned model uses raw FIDE Elo. Both model inputs receive the fit-position "
        "band on Lumbra fit and the recorded mover's Elo on Lumbra eval and Nov. SIG-1539's "
        "single-weight comparator reported 60.34% Lumbra eval and 62.36% Nov top-1 using its "
        "original rating and score-cache protocol. The tables above recompute that weight "
        "on this run's policy and held-out positions. [SIG-1539 report](../finetune/report-23m.md)",
        "- Current d10 uses top-five candidate-only scores, tanh scale 150, site per-band "
        "weights for base and the SIG-1539 weight −2.0816 for fine-tuned. Complete matching "
        "candidate sets were reused from the prior lite caches where available.",
        "- v2 uses Maia's top five and adds the unconstrained d10 best move when outside "
        "the five. The residual bucket redistributes its probability in proportion to Maia's "
        "probabilities for the other legal moves. Stockfish losses and the best–second gap "
        "use the candidate d10 scores. The recapture flag is a capture on the previous move's "
        "destination. All reported log probabilities are for the "
        "individual played move.",
        f"- Native Stockfish 19 matched the site's lite WASM best move on "
        f"{parity['sf_best_agreement']:.2%} of the {parity['n_positions']:,} parity positions. "
        "All evaluated v2 scores come from the lite build.",
        "- HumanFish Nov has few tournament clusters within individual time controls. "
        "Read those intervals as descriptive for the sampled tournaments. Toby 2 Accurate "
        "is the external Nov top-1 reference at 67.5%.",
        "",
    ])

    fine = results["23mft"]
    family = fine["chosen_browser_model"]
    family_label = {"mlp": "MLP", "linear": "linear"}[family]
    lumbra = fine["eval_overall"][family]
    nov = fine["nov_overall"][family]
    lines.extend([
        "## Recommendation",
        "",
        f"Choose the 32k fine-tuned 23M INT8 model with symmetric raw FIDE Elo and the v2 "
        f"{family_label} for rollout validation. It reached {lumbra['top1']['mean']:.2%} "
        f"top-1 on Lumbra and {nov['top1']['mean']:.2%} on HumanFish Nov, with paired gains "
        f"of {fmt_dpp(lumbra['delta_vs_base']['top1'])} and "
        f"{fmt_dpp(nov['delta_vs_base']['top1'])} over its current d10 baseline. "
        "Confirm browser end-to-end latency and recheck the SIG-1539 FP32-to-INT8 gate "
        "with symmetric Elo before enabling the combination on the site.",
        "",
    ])

    args.out.write_text("\n".join(lines), encoding="utf-8")
    print(f"Wrote {args.out}", flush=True)


if __name__ == "__main__":
    main()
