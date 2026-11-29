#!/usr/bin/env python3
"""Run Maia-3 23M INT8 ONNX with value head + full legal policy on fit, eval, and Nov 2026."""

from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path

import chess
import numpy as np
import onnxruntime as ort

REPO_ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(REPO_ROOT / "scripts/maia"))
sys.path.insert(0, str(REPO_ROOT / "scripts/maia/humanfish_bench"))

import calibrate  # noqa: E402
import calibrate_combined  # noqa: E402
import eval_onnx  # noqa: E402
import move_match  # noqa: E402

DEFAULT_MODEL = Path("/home/danilo/data/maia/23m/maia3-23m-int8-per-channel.onnx")
DEFAULT_FIT_POS = Path("/home/danilo/data/maia/rerank_v2/fit_positions_40k.jsonl")
DEFAULT_EVAL_POS = Path("/home/danilo/data/maia/rerank/site/site_eval_positions.jsonl")
DEFAULT_NOV_POS = Path("/home/danilo/data/maia/humanfish-nov2026/positions.jsonl")
DEFAULT_OUT_DIR = Path("/home/danilo/data/maia/rerank_v2")


def softmax_1d(x: np.ndarray) -> np.ndarray:
    m = np.max(x)
    e = np.exp(x - m)
    return e / np.sum(e)


def run_maia_v2_on_positions(
    model_path: Path,
    positions: list[dict],
    out_path: Path,
    use_band_elo: bool,
    classical_table: dict[int, tuple[int, float, float]],
    raw_fide: bool = False,
    batch_size: int = 64,
    threads: int = 4,
    force: bool = False,
) -> dict:
    done_ids: set[str] = set()
    if out_path.exists() and not force:
        with out_path.open("r", encoding="utf-8") as f:
            for line in f:
                if line.strip():
                    done_ids.add(json.loads(line)["id"])
        if len(done_ids) >= len(positions):
            print(f"Skipping complete {out_path} ({len(done_ids)}/{len(positions)})", flush=True)
            return {"n": len(done_ids), "skipped": True}

    todo = [p for p in positions if p["id"] not in done_ids]
    print(f"Running Maia 23M int8 on {len(todo)}/{len(positions)} positions -> {out_path}", flush=True)

    opts = ort.SessionOptions()
    if threads > 0:
        opts.intra_op_num_threads = threads
        opts.inter_op_num_threads = 1
    session = ort.InferenceSession(str(model_path), opts, providers=["CPUExecutionProvider"])

    out_path.parent.mkdir(parents=True, exist_ok=True)
    mode = "w" if (force or not done_ids) else "a"

    top1_hits = 0
    top3_hits = 0
    log_prob_sum = 0.0

    with out_path.open(mode, encoding="utf-8") as f:
        for start in range(0, len(todo), batch_size):
            batch_pos = todo[start : start + batch_size]
            batch_enc = [eval_onnx.encode_position(p["moves_uci"]) for p in batch_pos]
            tokens_batch = np.stack([e[0] for e in batch_enc]).astype(np.float32)

            self_elos: list[int] = []
            oppo_elos: list[int] = []
            bands: list[int] = []
            for pos in batch_pos:
                if use_band_elo and "band" in pos:
                    s_raw = o_raw = int(pos["band"])
                elif pos["side_to_move"] == "white":
                    s_raw, o_raw = int(pos["white_elo"]), int(pos["black_elo"])
                else:
                    s_raw, o_raw = int(pos["black_elo"]), int(pos["white_elo"])
                band = int(pos["band"]) if "band" in pos else max(1800, min(2600, (s_raw // 200) * 200))
                bands.append(band)
                if raw_fide:
                    self_elos.append(s_raw)
                    oppo_elos.append(s_raw)
                else:
                    self_elos.append(eval_onnx.classical_map_elo(s_raw, classical_table))
                    oppo_elos.append(eval_onnx.classical_map_elo(o_raw, classical_table))

            logits_move, logits_val = session.run(
                ["move_logits", "value_logits"],
                {
                    "tokens": tokens_batch,
                    "self_elo": np.array(self_elos, dtype=np.int64),
                    "oppo_elo": np.array(oppo_elos, dtype=np.int64),
                },
            )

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

                probs_arr = np.array([p for _, p in sorted_moves], dtype=np.float64)
                entropy = float(-np.sum(probs_arr * np.log(np.maximum(probs_arr, 1e-12))))

                wdl = softmax_1d(logits_val[i].astype(np.float64))
                maia_wp = float(wdl[2] + 0.5 * wdl[1])

                phase = pos.get("phase")
                if phase is None:
                    phase = calibrate.material_phase(chess.Board(pos["fen"]))

                moves_uci = pos.get("moves_uci", [])
                ply = int(pos.get("ply", len(moves_uci)))
                prev_move_uci = moves_uci[-1] if moves_uci else None

                rec = {
                    "id": pos["id"],
                    "game_id": pos["game_id"],
                    "fen": pos["fen"],
                    "played_uci": played,
                    "p_played": p_played,
                    "log_prob": lp,
                    "top1": t1,
                    "top3": t3,
                    "top_moves": [[u, float(p)] for u, p in sorted_moves[:10]],
                    "legal_probs": {u: float(p) for u, p in sorted_moves},
                    "policy_entropy": entropy,
                    "value_wdl": [float(wdl[0]), float(wdl[1]), float(wdl[2])],
                    "maia_wp": maia_wp,
                    "band": bands[i],
                    "phase": float(phase),
                    "ply": ply,
                    "prev_move_uci": prev_move_uci,
                    "white_elo": int(pos["white_elo"]),
                    "black_elo": int(pos["black_elo"]),
                }
                if "event_key" in pos:
                    rec["event_key"] = pos["event_key"]
                for field in ("tournament", "time_control_class"):
                    if field in pos:
                        rec[field] = pos[field]
                f.write(json.dumps(rec) + "\n")

            if (start // batch_size) % 25 == 0 and start > 0:
                f.flush()

    n = len(todo)
    return {
        "n": n,
        "top1": top1_hits / max(1, n),
        "top3": top3_hits / max(1, n),
        "mean_log_prob": log_prob_sum / max(1, n),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", type=Path, default=DEFAULT_MODEL)
    parser.add_argument("--elo-mode", choices=["mapped", "raw-fide"], default="mapped")
    parser.add_argument("--fit-pos", type=Path, default=DEFAULT_FIT_POS)
    parser.add_argument("--eval-pos", type=Path, default=DEFAULT_EVAL_POS)
    parser.add_argument("--nov-pos", type=Path, default=DEFAULT_NOV_POS)
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_OUT_DIR)
    parser.add_argument("--only", choices=["all", "fit", "eval", "nov2026"], default="all")
    parser.add_argument("--batch-size", type=int, default=64)
    parser.add_argument("--threads", type=int, default=4)
    parser.add_argument("--force", action="store_true")
    args = parser.parse_args()

    calibrate.verify_encoder()
    move_match.verify_policy_decoding()
    classical_table = calibrate_combined.load_classical_calibration()

    raw_fide = args.elo_mode == "raw-fide"
    model_tag = "23mft" if raw_fide else "23m"
    datasets = [
        ("fit", args.fit_pos, True),
        ("eval", args.eval_pos, True),
        ("nov2026", args.nov_pos, False),
    ]
    for name, pos_path, use_band in datasets:
        if args.only != "all" and args.only != name:
            continue
        positions = eval_onnx.load_positions(pos_path)
        out_path = args.out_dir / f"maia_{model_tag}_int8_{name}_v2.jsonl"
        summary = run_maia_v2_on_positions(
            model_path=args.model,
            positions=positions,
            out_path=out_path,
            use_band_elo=use_band and (not raw_fide or name == "fit"),
            raw_fide=raw_fide,
            classical_table=classical_table,
            batch_size=args.batch_size,
            threads=args.threads,
            force=args.force,
        )
        print(f"  {name}: {json.dumps(summary)}", flush=True)


if __name__ == "__main__":
    main()
