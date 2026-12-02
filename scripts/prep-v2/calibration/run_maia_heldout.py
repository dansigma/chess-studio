#!/usr/bin/env python3
"""Run Maia-3 23M INT8 ONNX on sampled held-out games (8 consecutive plies per game)."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
import sys
from time import monotonic

import chess
import numpy as np
import onnxruntime as ort

THIS_DIR = Path(__file__).resolve().parent
REPO_ROOT = THIS_DIR.parents[2]
sys.path.insert(0, str(REPO_ROOT / "scripts/maia"))
sys.path.insert(0, str(THIS_DIR))

import calibrate  # noqa: E402
from stack import calibrate_wdl_classical  # noqa: E402


def softmax_1d(x: np.ndarray) -> np.ndarray:
    m = np.max(x)
    e = np.exp(x - m)
    return e / np.sum(e)


def encode_game_positions(game_row: dict) -> list[dict]:
    """Replay a game once and emit 8 consecutive positions starting at p0."""
    board = chess.Board()
    history = [calibrate.board_channels(board)]
    moves = game_row["moves_uci"]
    p0 = int(game_row["p0"])
    white_elo = int(game_row["white_elo"])
    black_elo = int(game_row["black_elo"])
    band = int(game_row["band"])

    positions: list[dict] = []
    prev_uci: str | None = None
    for ply, uci in enumerate(moves):
        if ply >= p0:
            legal = sorted(board.legal_moves, key=lambda m: m.uci())
            legal_ucis = [m.uci() for m in legal]
            legal_indices = [calibrate.move_index(m, board.turn) for m in legal]
            tokens = calibrate.encode_history(history[-calibrate.HISTORY :]).astype(np.float32)
            self_elo = white_elo if board.turn == chess.WHITE else black_elo
            oppo_elo = black_elo if board.turn == chess.WHITE else white_elo
            positions.append(
                {
                    "id": f"{game_row['game_id']}_{ply}",
                    "game_id": game_row["game_id"],
                    "band": band,
                    "event_key": game_row["event_key"],
                    "ply": ply,
                    "p0": p0,
                    "side": "white" if board.turn == chess.WHITE else "black",
                    "fen": board.fen(),
                    "previous_uci": prev_uci,
                    "played_uci": uci,
                    "tokens": tokens,
                    "legal_ucis": legal_ucis,
                    "legal_indices": legal_indices,
                    "self_elo": self_elo,
                    "oppo_elo": oppo_elo,
                }
            )
        board.push(chess.Move.from_uci(uci))
        history.append(calibrate.board_channels(board))
        prev_uci = uci
    return positions


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--games", type=Path, required=True)
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--batch-size", type=int, default=256)
    parser.add_argument("--device", choices=("auto", "cuda", "cpu"), default="auto")
    args = parser.parse_args()

    calibrate.verify_encoder()

    providers = (
        ["CUDAExecutionProvider", "CPUExecutionProvider"]
        if args.device in ("auto", "cuda")
        else ["CPUExecutionProvider"]
    )
    opts = ort.SessionOptions()
    if args.device == "cpu":
        opts.intra_op_num_threads = 8
        opts.inter_op_num_threads = 1
    session = ort.InferenceSession(str(args.model), opts, providers=providers)
    print(f"ONNX providers: {session.get_providers()}", flush=True)

    positions: list[dict] = []
    with args.games.open("r", encoding="utf-8") as f:
        for line in f:
            if line.strip():
                positions.extend(encode_game_positions(json.loads(line)))
    print(f"Encoded {len(positions)} positions", flush=True)

    args.out.parent.mkdir(parents=True, exist_ok=True)
    t0 = monotonic()
    with args.out.open("w", encoding="utf-8") as out_f:
        for start in range(0, len(positions), args.batch_size):
            batch = positions[start : start + args.batch_size]
            tokens = np.stack([p["tokens"] for p in batch]).astype(np.float32)
            self_elos = np.array([p["self_elo"] for p in batch], dtype=np.int64)
            oppo_elos = np.array([p["oppo_elo"] for p in batch], dtype=np.int64)

            logits_move, logits_val = session.run(
                ["move_logits", "value_logits"],
                {"tokens": tokens, "self_elo": self_elos, "oppo_elo": oppo_elos},
            )

            for i, pos in enumerate(batch):
                legal_ucis = pos["legal_ucis"]
                legal_idx = pos["legal_indices"]
                probs_arr = softmax_1d(logits_move[i, legal_idx].astype(np.float64))
                sorted_pairs = sorted(
                    zip(legal_ucis, probs_arr.tolist()),
                    key=lambda kv: (-kv[1], kv[0]),
                )
                wdl_raw = softmax_1d(logits_val[i].astype(np.float64))
                chances = calibrate_wdl_classical(
                    wdl_raw.tolist(), chess.Board(pos["fen"]), pos["band"]
                )
                rec = {
                    "id": pos["id"],
                    "game_id": pos["game_id"],
                    "band": pos["band"],
                    "event_key": pos["event_key"],
                    "ply": pos["ply"],
                    "p0": pos["p0"],
                    "side": pos["side"],
                    "fen": pos["fen"],
                    "previous_uci": pos["previous_uci"],
                    "played_uci": pos["played_uci"],
                    "top5": [u for u, _ in sorted_pairs[:5]],
                    "legal_probs": {u: round(p, 8) for u, p in sorted_pairs},
                    "chances": {k: round(v, 8) for k, v in chances.items()},
                }
                out_f.write(json.dumps(rec, separators=(",", ":")) + "\n")

            done = min(start + len(batch), len(positions))
            if done % 10000 < args.batch_size or done == len(positions):
                dt = monotonic() - t0
                print(f"Maia: {done}/{len(positions)} ({done / max(dt, 1e-6):.0f} pos/s)", flush=True)


if __name__ == "__main__":
    main()
