#!/usr/bin/env python3
"""Run Maia-3 23M (FP32 and INT8) on Lumbra site fit/eval and Nov 2026, and fit/eval Stockfish d10 re-rank."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(REPO_ROOT / "scripts/maia"))
sys.path.insert(0, str(REPO_ROOT / "scripts/maia/humanfish_bench"))
sys.path.insert(0, str(REPO_ROOT / "scripts/maia/stockfish_rerank"))

import calibrate  # noqa: E402
import calibrate_combined  # noqa: E402
import eval_onnx  # noqa: E402
import fit_site  # noqa: E402
import move_match  # noqa: E402
import run_maia  # noqa: E402
from fit_and_eval import load_jsonl_by_id  # noqa: E402

DEFAULT_SITE_DIR = Path("/home/danilo/data/maia/rerank/site")
DEFAULT_NOV_POS = Path("/home/danilo/data/maia/humanfish-nov2026/positions.jsonl")
DEFAULT_MODEL_DIR = Path("/home/danilo/data/maia/23m")
DEFAULT_OUT_DIR = Path("/home/danilo/data/maia/23m/rerank")


def run_maia_caches(
    fp32_model: Path,
    int8_model: Path,
    site_dir: Path,
    nov_pos_path: Path,
    out_dir: Path,
    force: bool = False,
) -> None:
    calibrate.verify_encoder()
    move_match.verify_policy_decoding()
    classical_table = calibrate_combined.load_classical_calibration()
    out_dir.mkdir(parents=True, exist_ok=True)

    datasets = [
        ("fit", site_dir / "site_fit_positions.jsonl", True),
        ("eval", site_dir / "site_eval_positions.jsonl", True),
        ("nov2026", nov_pos_path, False),
    ]
    loaded_ds = {name: (eval_onnx.load_positions(path), use_band) for name, path, use_band in datasets}

    for model_key, model_path in [("23m_fp32", fp32_model), ("23m_int8", int8_model)]:
        for ds_name, (positions, use_band) in loaded_ds.items():
            out_path = out_dir / f"maia_{model_key}_{ds_name}.jsonl"
            if out_path.exists() and not force:
                print(f"Skipping existing {out_path}", flush=True)
                continue
            print(f"Running {model_key} on {ds_name} ({len(positions)} positions)...", flush=True)
            summary = run_maia.run_maia_on_positions(
                model_path=model_path,
                positions=positions,
                out_path=out_path,
                use_classical_map=True,
                use_band_elo=use_band,
                classical_table=classical_table,
            )
            print(f"  -> {json.dumps(summary)}", flush=True)


def run_fit_and_eval(
    out_dir: Path,
    site_dir: Path,
    n_boot: int = 1000,
    seed: int = 1503,
) -> dict:
    results = {}
    for model_key in ("23m_fp32", "23m_int8"):
        maia_fit = fit_site.load_jsonl(out_dir / f"maia_{model_key}_fit.jsonl")
        maia_eval = fit_site.load_jsonl(out_dir / f"maia_{model_key}_eval.jsonl")
        maia_nov = fit_site.load_jsonl(out_dir / f"maia_{model_key}_nov2026.jsonl")
        sf_fit = load_jsonl_by_id(out_dir / f"sf_{model_key}_fit_d10.jsonl")
        sf_eval = load_jsonl_by_id(out_dir / f"sf_{model_key}_eval_d10.jsonl")
        sf_nov = load_jsonl_by_id(out_dir / f"sf_{model_key}_nov2026_d10.jsonl")
        results[model_key] = fit_site.analyze_model(
            model_key=model_key,
            maia_fit=maia_fit,
            maia_eval=maia_eval,
            maia_nov=maia_nov,
            sf_fit=sf_fit,
            sf_eval=sf_eval,
            sf_nov=sf_nov,
            n_boot=n_boot,
            seed=seed,
        )

    site_5m_summary_path = site_dir / "site_results_summary.json"
    if site_5m_summary_path.exists():
        site_5m = json.loads(site_5m_summary_path.read_text(encoding="utf-8"))
        results["site_5m_base"] = site_5m.get("base")

    summary_path = out_dir / "rerank_23m_summary.json"
    summary_path.write_text(json.dumps(results, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote {summary_path}", flush=True)
    return results


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--step", choices=["maia", "fit"], required=True)
    parser.add_argument("--fp32-model", type=Path, default=DEFAULT_MODEL_DIR / "maia3-23m-fp32.onnx")
    parser.add_argument("--int8-model", type=Path, default=DEFAULT_MODEL_DIR / "maia3-23m-int8-per-channel.onnx")
    parser.add_argument("--site-dir", type=Path, default=DEFAULT_SITE_DIR)
    parser.add_argument("--nov-pos", type=Path, default=DEFAULT_NOV_POS)
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_OUT_DIR)
    parser.add_argument("--n-boot", type=int, default=1000)
    parser.add_argument("--seed", type=int, default=1503)
    parser.add_argument("--force", action="store_true")
    args = parser.parse_args()

    if args.step == "maia":
        run_maia_caches(
            fp32_model=args.fp32_model,
            int8_model=args.int8_model,
            site_dir=args.site_dir,
            nov_pos_path=args.nov_pos,
            out_dir=args.out_dir,
            force=args.force,
        )
    else:
        run_fit_and_eval(
            out_dir=args.out_dir,
            site_dir=args.site_dir,
            n_boot=args.n_boot,
            seed=args.seed,
        )


if __name__ == "__main__":
    main()
