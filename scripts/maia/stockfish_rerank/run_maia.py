#!/usr/bin/env python3
"""Run fine-tuned Maia-3 5M ONNX on test and fit sets and cache top-10 move probabilities."""

from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path

import numpy as np
import onnxruntime as ort

REPO_ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(REPO_ROOT / "scripts/maia"))
sys.path.insert(0, str(REPO_ROOT / "scripts/maia/humanfish_bench"))

import calibrate  # noqa: E402
import calibrate_combined  # noqa: E402
import eval_onnx  # noqa: E402
import move_match  # noqa: E402

DEFAULT_MODEL = Path("/home/danilo/data/maia/finetuned/maia3-5m-otb-v1.onnx")
DEFAULT_NOV_POS = Path("/home/danilo/data/maia/humanfish-nov2026/positions.jsonl")
DEFAULT_FIT_POS = Path("/home/danilo/data/maia/rerank/fit_positions.jsonl")
DEFAULT_OUT_DIR = Path("/home/danilo/data/maia/rerank")


def run_maia_on_positions(
    model_path: Path,
    positions: list[dict],
    out_path: Path,
    top_n: int = 10,
    batch_size: int = 64,
    use_classical_map: bool = False,
    use_band_elo: bool = False,
    classical_table: dict[int, tuple[int, float, float]] | None = None,
) -> dict:
    session = ort.InferenceSession(
        str(model_path), ort.SessionOptions(), providers=["CPUExecutionProvider"]
    )
    encoded = [eval_onnx.encode_position(p["moves_uci"]) for p in positions]
    n = len(positions)
    top1_hits = 0
    top3_hits = 0
    log_prob_sum = 0.0

    out_path.parent.mkdir(parents=True, exist_ok=True)
    with out_path.open("w", encoding="utf-8") as f:
        for start in range(0, n, batch_size):
            end = min(n, start + batch_size)
            batch_pos = positions[start:end]
            batch_enc = encoded[start:end]

            tokens_batch = np.stack([e[0] for e in batch_enc]).astype(np.float32)
            self_elos = []
            oppo_elos = []
            for pos in batch_pos:
                if use_band_elo and "band" in pos:
                    s_elo = o_elo = pos["band"]
                elif pos["side_to_move"] == "white":
                    s_elo, o_elo = pos["white_elo"], pos["black_elo"]
                else:
                    s_elo, o_elo = pos["black_elo"], pos["white_elo"]
                if use_classical_map:
                    assert classical_table is not None
                    s_elo = eval_onnx.classical_map_elo(s_elo, classical_table)
                    o_elo = eval_onnx.classical_map_elo(o_elo, classical_table)
                self_elos.append(s_elo)
                oppo_elos.append(o_elo)

            logits_move = session.run(
                ["move_logits"],
                {
                    "tokens": tokens_batch,
                    "self_elo": np.array(self_elos, dtype=np.int64),
                    "oppo_elo": np.array(oppo_elos, dtype=np.int64),
                },
            )[0]

            for i, pos in enumerate(batch_pos):
                _, legal_ucis, legal_indices = batch_enc[i]
                prob_by_uci, top3 = move_match.decode_policy(
                    logits_move[i], legal_ucis, legal_indices
                )
                sorted_moves = sorted(prob_by_uci.items(), key=lambda x: x[1], reverse=True)
                played = pos["played_uci"]
                p_played = max(float(prob_by_uci[played]), eval_onnx.MIN_PROB)
                lp = math.log(p_played)
                t1 = 1 if top3[0] == played else 0
                t3 = 1 if played in top3 else 0
                top1_hits += t1
                top3_hits += t3
                log_prob_sum += lp

                rec = {
                    "id": pos["id"],
                    "game_id": pos["game_id"],
                    "fen": pos["fen"],
                    "played_uci": played,
                    "p_played": p_played,
                    "log_prob": lp,
                    "top1": t1,
                    "top3": t3,
                    "top_moves": [[u, float(p)] for u, p in sorted_moves[:top_n]],
                }
                for opt_key in ("time_control_class", "phase", "white_elo", "black_elo", "event_key", "band"):
                    if opt_key in pos:
                        rec[opt_key] = pos[opt_key]
                f.write(json.dumps(rec) + "\n")

    return {
        "n": n,
        "top1": top1_hits / n,
        "top3": top3_hits / n,
        "mean_log_prob": log_prob_sum / n,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", type=Path, default=DEFAULT_MODEL)
    parser.add_argument("--nov-pos", type=Path, default=DEFAULT_NOV_POS)
    parser.add_argument("--fit-pos", type=Path, default=DEFAULT_FIT_POS)
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_OUT_DIR)
    parser.add_argument("--positions", type=Path, default=None, help="Single positions JSONL to run instead of nov+fit.")
    parser.add_argument("--out", type=Path, default=None, help="Output JSONL when --positions is specified.")
    parser.add_argument("--classical-map", action="store_true", help="Apply classical_map_elo to self_elo and oppo_elo.")
    parser.add_argument("--use-band-elo", action="store_true", help="Use pos['band'] for both self_elo and oppo_elo when present.")
    parser.add_argument("--skip-fit", action="store_true")
    parser.add_argument("--skip-baseline-check", action="store_true")
    args = parser.parse_args()

    calibrate.verify_encoder()
    move_match.verify_policy_decoding()
    classical_table = calibrate_combined.load_classical_calibration() if args.classical_map else None

    if args.positions is not None:
        if args.out is None:
            raise SystemExit("--out is required when --positions is set")
        positions = eval_onnx.load_positions(args.positions)
        print(f"Running {args.model.name} on {args.positions} ({len(positions)} positions)...", flush=True)
        summary = run_maia_on_positions(
            args.model,
            positions,
            args.out,
            use_classical_map=args.classical_map,
            use_band_elo=args.use_band_elo,
            classical_table=classical_table,
        )
        print(f"Summary: {json.dumps(summary)}", flush=True)
        return

    nov_positions = eval_onnx.load_positions(args.nov_pos)
    print(f"Running Maia on Nov 2026 ({len(nov_positions)} positions)...", flush=True)
    nov_summary = run_maia_on_positions(
        args.model,
        nov_positions,
        args.out_dir / "maia_nov2026.jsonl",
        use_classical_map=args.classical_map,
        use_band_elo=args.use_band_elo,
        classical_table=classical_table,
    )
    print(f"Nov 2026 summary: {json.dumps(nov_summary)}", flush=True)

    # Verify exact SIG-1531 baseline reproduction
    if not args.skip_baseline_check:
        if abs(nov_summary["top1"] - 0.5528786) > 0.0005 or abs(nov_summary["top3"] - 0.839174) > 0.0005:
            raise SystemExit(
                f"Baseline mismatch! Expected 55.29% / 83.92%, got "
                f"{nov_summary['top1']:.4%} / {nov_summary['top3']:.4%}"
            )

    if not args.skip_fit and args.fit_pos.exists():
        fit_positions = eval_onnx.load_positions(args.fit_pos)
        print(f"Running Maia on Lumbra fit ({len(fit_positions)} positions)...", flush=True)
        fit_summary = run_maia_on_positions(
            args.model,
            fit_positions,
            args.out_dir / "maia_fit.jsonl",
            use_classical_map=args.classical_map,
            use_band_elo=args.use_band_elo,
            classical_table=classical_table,
        )
        print(f"Fit summary: {json.dumps(fit_summary)}", flush=True)


if __name__ == "__main__":
    main()
