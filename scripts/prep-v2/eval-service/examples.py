"""Generate the 4 required example evaluations (depth 20 & 30, Elo 2000 & 2400, + cache hit)."""

from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor
import json
import sys
from pathlib import Path

import chess
import httpx

from eval_service.config import ServiceConfig
from eval_service.evaluator import EvalService


def replay_fens(ucis: list[str]) -> tuple[str, list[str], str | None]:
    board = chess.Board()
    fens = [board.fen()]
    for uci in ucis:
        board.push_uci(uci)
        fens.append(board.fen())
    return board.fen(), fens[-8:], (ucis[-1] if ucis else None)


POSITIONS = [
    ("Start position", []),
    (
        "Sicilian Najdorf (1.e4 c5 2.Nf3 d6 3.d4 cxd4 4.Nxd4 Nf6 5.Nc3 a6)",
        ["e2e4", "c7c5", "g1f3", "d7d6", "d2d4", "c5d4", "f3d4", "g8f6", "b1c3", "a7a6"],
    ),
    (
        "Queen's Gambit Declined (1.d4 d5 2.c4 e6 3.Nc3 Nf6)",
        ["d2d4", "d7d5", "c2c4", "e7e6", "b1c3", "g8f6"],
    ),
    (
        "Sharp tactical: Traxler / Fried Liver (1.e4 e5 2.Nf3 Nc6 3.Bc4 Nf6 4.Ng5 Bc5 5.Nxf7)",
        ["e2e4", "e7e5", "g1f3", "b8c6", "f1c4", "g8f6", "f3g5", "f8c5", "g5f7"],
    ),
]


def summarize(res: dict) -> dict:
    sf = res["stockfish"]
    maia = res["maia"]
    return {
        "position_key": res["position_key"],
        "budget": res["budget"],
        "cache_hit": res["cache_hit"],
        "elapsed_ms": res["elapsed_ms"],
        "stockfish": {
            "depth": sf["depth"],
            "nodes": sf["nodes"],
            "best_move": sf["best_move"],
            "top_lines": [
                {
                    "move": l["move"],
                    "cp": l["cp"],
                    "mate": l["mate"],
                    "wdl": l["wdl"],
                    "pv": l["pv"][:6],
                }
                for l in sf["lines"][:3]
            ],
        },
        "maia": {
            "elo": maia["elo"],
            "temperature": maia["temperature"],
            "expected_score_stm": round(maia["expected_score_stm"], 4),
            "expected_score_white": round(maia["expected_score_white"], 4),
            "chances": {k: round(v, 4) for k, v in maia["chances"].items()},
            "top_moves": [
                {"uci": m["uci"], "prob": round(m["prob"], 4)}
                for m in maia["moves"][:5]
            ],
            "prob_sum": round(sum(m["prob"] for m in maia["moves"]), 10),
        },
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--url", default=None, help="Live service URL (e.g. http://127.0.0.1:8765)")
    args = parser.parse_args()

    tasks = []
    for idx, (name, ucis) in enumerate(POSITIONS):
        fen, history, prev_uci = replay_fens(ucis)
        for budget in ("search", "deep_leaf"):
            for elo in (2000, 2400):
                tasks.append((idx, name, fen, history, prev_uci, budget, elo))

    if args.url:
        def call_http(item):
            idx, name, fen, history, prev_uci, budget, elo = item
            payload = {
                "fen": fen,
                "history_fens": history,
                "elo": elo,
                "budget": budget,
                "previous_uci": prev_uci,
                "use_cache": False,
            }
            with httpx.Client(timeout=600.0) as client:
                r1 = client.post(f"{args.url}/eval", json=payload).json()
                # Also demonstrate cache hit on search + elo 2000
                r2 = None
                if budget == "search" and elo == 2000:
                    payload["use_cache"] = True
                    # Ensure it's in cache, then hit it
                    client.post(f"{args.url}/eval", json=payload)
                    r2 = client.post(f"{args.url}/eval", json=payload).json()
                return idx, name, fen, summarize(r1), (summarize(r2) if r2 else None)

        with ThreadPoolExecutor(max_workers=16) as pool:
            results = list(pool.map(call_http, tasks))
    else:
        base = ServiceConfig.from_env()
        cfg = ServiceConfig(
            stockfish_path=base.stockfish_path,
            maia_model_path=base.maia_model_path,
            rerank_weights_path=base.rerank_weights_path,
            temperature_path=base.temperature_path,
            cache_db_path=Path("/tmp/prep_v2_examples_cache.sqlite3"),
            sf_workers=8,
            sf_threads=2,
            sf_hash_mb=128,
            default_multipv=5,
            maia_device=base.maia_device,
        )
        service = EvalService(cfg)
        try:
            def call_local(item):
                idx, name, fen, history, prev_uci, budget, elo = item
                r1 = service.evaluate(
                    fen=fen, history_fens=history, elo=elo, budget=budget, previous_uci=prev_uci
                )
                r2 = None
                if budget == "search" and elo == 2000:
                    r2 = service.evaluate(
                        fen=fen, history_fens=history, elo=elo, budget=budget, previous_uci=prev_uci
                    )
                return idx, name, fen, summarize(r1), (summarize(r2) if r2 else None)

            with ThreadPoolExecutor(max_workers=8) as pool:
                results = list(pool.map(call_local, tasks))
        finally:
            service.close()

    by_pos: dict[int, dict] = {}
    for idx, name, fen, s1, s2 in results:
        entry = by_pos.setdefault(idx, {"name": name, "fen": fen, "runs": []})
        entry["runs"].append(s1)
        if s2 is not None:
            entry["cache_hit_demo"] = s2

    out = [by_pos[i] for i in sorted(by_pos.keys())]
    json.dump(out, sys.stdout, indent=2)
    sys.stdout.write("\n")


if __name__ == "__main__":
    main()
