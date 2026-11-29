#!/usr/bin/env python3
"""Fit and evaluate depth-10 Stockfish re-ranking for site base and fine-tuned Maia-3 5M."""

from __future__ import annotations

import argparse
import json
import sys
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

REPO_ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(Path(__file__).resolve().parent))

from fit_and_eval import eval_config_on_set, fit_w_1d, load_jsonl_by_id, mean_log_prob_for_params  # noqa: E402

DEFAULT_SITE_DIR = Path("/home/danilo/data/maia/rerank/site")
DEFAULT_REPORT = Path(__file__).resolve().parent / "report-site.md"
DEFAULT_TS_OUT = REPO_ROOT / "src/engine/maia/classical-rerank.ts"

BANDS = [1800, 2000, 2200, 2400, 2600]
VARIANTS = [
    ("tanh", 100.0),
    ("tanh", 150.0),
    ("tanh", 200.0),
    ("tanh", 300.0),
    ("clip", 200.0),
    ("clip", 300.0),
    ("clip", 400.0),
]


def load_jsonl(path: Path) -> list[dict]:
    return [json.loads(l) for l in path.read_text(encoding="utf-8").splitlines() if l.strip()]


def cluster_bootstrap(
    cluster_ids: list[str],
    raw_arrays: tuple[np.ndarray, np.ndarray, np.ndarray],
    rerank_arrays: tuple[np.ndarray, np.ndarray, np.ndarray],
    n_boot: int = 1000,
    seed: int = 1503,
) -> dict:
    by_cluster: dict[str, list[int]] = defaultdict(list)
    for i, cid in enumerate(cluster_ids):
        by_cluster[cid].append(i)
    clusters = [np.array(idxs, dtype=np.int64) for idxs in by_cluster.values()]
    n_clusters = len(clusters)
    rng = np.random.default_rng(seed)

    metrics = {}
    for name, (rt1, rt3, rlp), (kt1, kt3, klp) in [
        ("top1", (raw_arrays[0], None, None), (rerank_arrays[0], None, None)),
    ]:
        pass

    raw_t1, raw_t3, raw_lp = raw_arrays
    rr_t1, rr_t3, rr_lp = rerank_arrays

    boot_raw_t1 = np.empty(n_boot)
    boot_raw_t3 = np.empty(n_boot)
    boot_raw_lp = np.empty(n_boot)
    boot_rr_t1 = np.empty(n_boot)
    boot_rr_t3 = np.empty(n_boot)
    boot_rr_lp = np.empty(n_boot)

    for b in range(n_boot):
        chosen = rng.integers(0, n_clusters, size=n_clusters)
        idx = np.concatenate([clusters[c] for c in chosen])
        boot_raw_t1[b] = raw_t1[idx].mean()
        boot_raw_t3[b] = raw_t3[idx].mean()
        boot_raw_lp[b] = raw_lp[idx].mean()
        boot_rr_t1[b] = rr_t1[idx].mean()
        boot_rr_t3[b] = rr_t3[idx].mean()
        boot_rr_lp[b] = rr_lp[idx].mean()

    def summarize(point: float, boot: np.ndarray) -> dict:
        lo, hi = np.percentile(boot, [2.5, 97.5])
        return {"mean": float(point), "ci_lo": float(lo), "ci_hi": float(hi)}

    return {
        "n": len(cluster_ids),
        "n_clusters": n_clusters,
        "raw": {
            "top1": summarize(float(raw_t1.mean()), boot_raw_t1),
            "top3": summarize(float(raw_t3.mean()), boot_raw_t3),
            "log_prob": summarize(float(raw_lp.mean()), boot_raw_lp),
        },
        "rerank": {
            "top1": summarize(float(rr_t1.mean()), boot_rr_t1),
            "top3": summarize(float(rr_t3.mean()), boot_rr_t3),
            "log_prob": summarize(float(rr_lp.mean()), boot_rr_lp),
        },
        "delta": {
            "top1": summarize(float(rr_t1.mean() - raw_t1.mean()), boot_rr_t1 - boot_raw_t1),
            "top3": summarize(float(rr_t3.mean() - raw_t3.mean()), boot_rr_t3 - boot_raw_t3),
            "log_prob": summarize(float(rr_lp.mean() - raw_lp.mean()), boot_rr_lp - boot_raw_lp),
        },
    }


def analyze_model(
    model_key: str,
    maia_fit: list[dict],
    maia_eval: list[dict],
    maia_nov: list[dict],
    sf_fit: dict[str, dict],
    sf_eval: dict[str, dict],
    sf_nov: dict[str, dict],
    n_boot: int,
    seed: int,
) -> dict:
    # 1. Fit variants on fit half only
    variant_fits = []
    for transform, scale in VARIANTS:
        w, lp = fit_w_1d(maia_fit, sf_fit, k=5, transform=transform, scale=scale)
        variant_fits.append({
            "transform": transform,
            "scale": scale,
            "w": round(w, 4),
            "fit_mean_lp": lp,
        })
    variant_fits.sort(key=lambda x: x["fit_mean_lp"], reverse=True)
    best_var = variant_fits[0]
    chosen_transform = best_var["transform"]
    chosen_scale = best_var["scale"]
    chosen_w = best_var["w"]

    # 2. Per-band fit (using best_var transform/scale, and also checking best scale per band)
    per_band_fits = {}
    for band in BANDS:
        band_rows = [r for r in maia_fit if int(r["band"]) == band]
        w_b, lp_b = fit_w_1d(band_rows, sf_fit, k=5, transform=chosen_transform, scale=chosen_scale)
        best_b_var = None
        for tr, sc in VARIANTS:
            wb_v, lpb_v = fit_w_1d(band_rows, sf_fit, k=5, transform=tr, scale=sc)
            if best_b_var is None or lpb_v > best_b_var["fit_mean_lp"]:
                best_b_var = {"transform": tr, "scale": sc, "w": round(wb_v, 4), "fit_mean_lp": lpb_v}
        per_band_fits[str(band)] = {
            "n_fit": len(band_rows),
            "w_at_shared_scale": round(w_b, 4),
            "fit_lp_at_shared_scale": lp_b,
            "best_unconstrained": best_b_var,
        }

    # 3. Eval half per band and overall using shared (chosen_w, chosen_transform, chosen_scale)
    eval_bands = {}
    raw_all = (
        np.array([r["top1"] for r in maia_eval], dtype=np.float64),
        np.array([r["top3"] for r in maia_eval], dtype=np.float64),
        np.array([r["log_prob"] for r in maia_eval], dtype=np.float64),
    )
    rr_all = eval_config_on_set(
        maia_eval, sf_eval, k=5, w=chosen_w, transform=chosen_transform, scale=chosen_scale
    )
    eval_overall = cluster_bootstrap(
        [r["event_key"] for r in maia_eval], raw_all, rr_all, n_boot=n_boot, seed=seed
    )

    for band in BANDS:
        idx = [i for i, r in enumerate(maia_eval) if int(r["band"]) == band]
        sub_raw = (raw_all[0][idx], raw_all[1][idx], raw_all[2][idx])
        sub_rr = (rr_all[0][idx], rr_all[1][idx], rr_all[2][idx])
        sub_clusters = [maia_eval[i]["event_key"] for i in idx]
        eval_bands[str(band)] = cluster_bootstrap(
            sub_clusters, sub_raw, sub_rr, n_boot=n_boot, seed=seed
        )

    # 4. HumanFish Nov 2026 check (game-clustered bootstrap)
    nov_raw = (
        np.array([r["top1"] for r in maia_nov], dtype=np.float64),
        np.array([r["top3"] for r in maia_nov], dtype=np.float64),
        np.array([r["log_prob"] for r in maia_nov], dtype=np.float64),
    )
    nov_rr = eval_config_on_set(
        maia_nov, sf_nov, k=5, w=chosen_w, transform=chosen_transform, scale=chosen_scale
    )
    nov_check = cluster_bootstrap(
        [r["game_id"] for r in maia_nov], nov_raw, nov_rr, n_boot=n_boot, seed=seed
    )

    return {
        "model": model_key,
        "chosen": {
            "k": 5,
            "depth": 10,
            "transform": chosen_transform,
            "scale": chosen_scale,
            "w": chosen_w,
        },
        "variant_fits": variant_fits,
        "per_band_fits": per_band_fits,
        "eval_overall": eval_overall,
        "eval_bands": eval_bands,
        "nov_check": nov_check,
    }


def fmt_pct(stat: dict) -> str:
    return f"{stat['mean']*100:.2f}% [{stat['ci_lo']*100:.2f}%, {stat['ci_hi']*100:.2f}%]"


def fmt_delta_pp(stat: dict) -> str:
    return f"{stat['mean']*100:+.2f} pp [{stat['ci_lo']*100:+.2f}, {stat['ci_hi']*100:+.2f}]"


def fmt_lp(stat: dict) -> str:
    return f"{stat['mean']:.4f} [{stat['ci_lo']:.4f}, {stat['ci_hi']:.4f}]"


def write_ts(results: dict[str, dict], out_path: Path) -> None:
    base = results["base"]["chosen"]
    ft = results["finetuned"]["chosen"]
    date_utc = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    content = f"""// Generated by scripts/maia/stockfish_rerank/fit_site.py.
// Source: LumbrasGigabase_OTB_Complete.pgn (held-out fit half, bands 1800-2600, date < 2026-11)
//         and public/engine/stockfish.js (Stockfish 19 Lite WASM, depth 10, MultiPV 5).
// Date (UTC): {date_utc}. Seed: 1503.
// Re-ranking formula over top-K Maia candidates:
//   log p'(m) = log max(p_maia(m), MIN_PROB) + w * transform(dcp(m), scale)
//   renormalised to preserve the top-K probability mass sum.

export type MaiaRerankModelKey = "base" | "finetuned";

export type MaiaRerankConstants = {{
  readonly k: number;
  readonly depth: number;
  readonly transform: "tanh" | "clip";
  readonly scale: number;
  readonly w: number;
}};

export const MAIA_CLASSICAL_RERANK = {{
  base: {{
    k: {base["k"]},
    depth: {base["depth"]},
    transform: "{base["transform"]}",
    scale: {int(base["scale"])},
    w: {base["w"]},
  }},
  finetuned: {{
    k: {ft["k"]},
    depth: {ft["depth"]},
    transform: "{ft["transform"]}",
    scale: {int(ft["scale"])},
    w: {ft["w"]},
  }},
}} as const satisfies Record<MaiaRerankModelKey, MaiaRerankConstants>;
"""
    out_path.write_text(content, encoding="utf-8")


def write_report(results: dict[str, dict], out_path: Path) -> None:
    base = results["base"]
    ft = results["finetuned"]
    lines = [
        "# Stockfish Depth-10 Re-Ranking for Site Classical Mode (SIG-1536)",
        "",
        "Offline fit and evaluation of Stockfish 19 Lite WASM (`public/engine/stockfish.js`, depth 10, `MultiPV=5`, `searchmoves` over Maia top-5) on Lumbra held-out games across all rating bands (1800–2600, date `< 2026-11`), split 50/50 by event into fit and eval halves (seed 1503).",
        "",
        "## Chosen Constants",
        "",
        "| Model | Rating Input | K | Depth | Transform | Scale | `w` |",
        "| --- | --- | --- | --- | --- | --- | --- |",
        f"| `base` (`maia3-5m.onnx`) | `classical_map_elo(band)` | {base['chosen']['k']} | {base['chosen']['depth']} | `{base['chosen']['transform']}` | {int(base['chosen']['scale'])} | `{base['chosen']['w']:+.4f}` |",
        f"| `finetuned` (`maia3-5m-otb-v1.onnx`) | raw band (1800–2600) | {ft['chosen']['k']} | {ft['chosen']['depth']} | `{ft['chosen']['transform']}` | {int(ft['chosen']['scale'])} | `{ft['chosen']['w']:+.4f}` |",
        "",
        "### Per-Band Fit Diagnostics (Fit Half Only)",
        "",
        "| Band | `base` w (at shared scale) | `base` best (tr, scale, w) | `finetuned` w (at shared scale) | `finetuned` best (tr, scale, w) |",
        "| --- | --- | --- | --- | --- |",
    ]
    for band in BANDS:
        b_pb = base["per_band_fits"][str(band)]
        f_pb = ft["per_band_fits"][str(band)]
        bu = b_pb["best_unconstrained"]
        fu = f_pb["best_unconstrained"]
        lines.append(
            f"| {band} | `{b_pb['w_at_shared_scale']:+.4f}` | `{bu['transform']}({int(bu['scale'])}), w={bu['w']:+.4f}` | "
            f"`{f_pb['w_at_shared_scale']:+.4f}` | `{fu['transform']}({int(fu['scale'])}), w={fu['w']:+.4f}` |"
        )

    lines.extend([
        "",
        "## Eval-Half Results Per Band (Event-Clustered 95% Bootstrap CIs)",
        "",
        "| Band | Model | Raw Top-1 | Re-ranked Top-1 | Δ Top-1 | Raw Top-3 | Re-ranked Top-3 | Raw Mean LP | Re-ranked Mean LP |",
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ])
    for band in BANDS:
        for mkey, res in [("base", base), ("finetuned", ft)]:
            eb = res["eval_bands"][str(band)]
            lines.append(
                f"| {band} | `{mkey}` | {fmt_pct(eb['raw']['top1'])} | {fmt_pct(eb['rerank']['top1'])} | {fmt_delta_pp(eb['delta']['top1'])} | "
                f"{fmt_pct(eb['raw']['top3'])} | {fmt_pct(eb['rerank']['top3'])} | {fmt_lp(eb['raw']['log_prob'])} | {fmt_lp(eb['rerank']['log_prob'])} |"
            )

    for mkey, res in [("base", base), ("finetuned", ft)]:
        eo = res["eval_overall"]
        lines.append(
            f"| **Overall** | `{mkey}` | {fmt_pct(eo['raw']['top1'])} | {fmt_pct(eo['rerank']['top1'])} | {fmt_delta_pp(eo['delta']['top1'])} | "
            f"{fmt_pct(eo['raw']['top3'])} | {fmt_pct(eo['rerank']['top3'])} | {fmt_lp(eo['raw']['log_prob'])} | {fmt_lp(eo['rerank']['log_prob'])} |"
        )

    lines.extend([
        "",
        "## HumanFish Nov 2026 Check (Game-Clustered 95% Bootstrap CIs)",
        "",
        "| Model | Raw Top-1 (Baseline) | Re-ranked Top-1 | Δ Top-1 | Raw Top-3 | Re-ranked Top-3 | Raw Mean LP | Re-ranked Mean LP |",
        "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ])
    for mkey, res in [("base", base), ("finetuned", ft)]:
        nc = res["nov_check"]
        lines.append(
            f"| `{mkey}` | {fmt_pct(nc['raw']['top1'])} | {fmt_pct(nc['rerank']['top1'])} | {fmt_delta_pp(nc['delta']['top1'])} | "
            f"{fmt_pct(nc['raw']['top3'])} | {fmt_pct(nc['rerank']['top3'])} | {fmt_lp(nc['raw']['log_prob'])} | {fmt_lp(nc['rerank']['log_prob'])} |"
        )

    out_path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--site-dir", type=Path, default=DEFAULT_SITE_DIR)
    parser.add_argument("--report", type=Path, default=DEFAULT_REPORT)
    parser.add_argument("--ts-out", type=Path, default=DEFAULT_TS_OUT)
    parser.add_argument("--n-boot", type=int, default=1000)
    parser.add_argument("--seed", type=int, default=1503)
    args = parser.parse_args()

    results = {}
    for mkey in ("base", "finetuned"):
        maia_fit = load_jsonl(args.site_dir / f"maia_{mkey}_fit.jsonl")
        maia_eval = load_jsonl(args.site_dir / f"maia_{mkey}_eval.jsonl")
        maia_nov = load_jsonl(args.site_dir / f"maia_{mkey}_nov2026.jsonl")
        sf_fit = load_jsonl_by_id(args.site_dir / f"sf_{mkey}_fit_d10.jsonl")
        sf_eval = load_jsonl_by_id(args.site_dir / f"sf_{mkey}_eval_d10.jsonl")
        sf_nov = load_jsonl_by_id(args.site_dir / f"sf_{mkey}_nov2026_d10.jsonl")
        results[mkey] = analyze_model(
            mkey, maia_fit, maia_eval, maia_nov, sf_fit, sf_eval, sf_nov, args.n_boot, args.seed
        )
        print(f"=== {mkey} ===", flush=True)
        print(json.dumps(results[mkey]["chosen"], indent=2), flush=True)
        print("Nov check raw top1:", results[mkey]["nov_check"]["raw"]["top1"]["mean"], flush=True)
        print("Nov check rerank top1:", results[mkey]["nov_check"]["rerank"]["top1"]["mean"], flush=True)

    (args.site_dir / "site_results_summary.json").write_text(
        json.dumps(results, indent=2), encoding="utf-8"
    )
    write_report(results, args.report)
    write_ts(results, args.ts_out)
    print(f"Wrote {args.report} and {args.ts_out}", flush=True)


if __name__ == "__main__":
    main()
