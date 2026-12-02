"""Benchmark Stockfish (N processes x T threads) + Full Maia throughput for search & deep_leaf."""

from __future__ import annotations

import argparse
import json
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import chess

from eval_service.config import ServiceConfig
from eval_service.evaluator import EvalService

# Diverse set of opening/middlegame/tactical positions for benchmarking.
BENCH_FENS = [
    "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
    "rnbqkb1r/1p2pppp/p2p1n2/8/3NP3/2N5/PPP2PPP/R1BQKB1R w KQkq - 0 6",  # Najdorf
    "rnbqkb1r/ppp2ppp/4pn2/3p4/2PP4/2N5/PP2PPPP/R1BQKBNR w KQkq - 2 4",  # QGD
    "r1bq1rk1/2p1bppp/p1np1n2/1p2p3/4P3/1BP2N1P/PP1P1PP1/RNBQR1K1 w - - 0 10",  # Ruy Lopez
    "r2q1rk1/pp2ppbp/2np1np1/2p5/2PP4/2N2NP1/PP2PPBP/R1BQ1RK1 w - - 0 8",  # Catalan/KID
    "r1bqk2r/pp1nbppp/2p1pn2/3p4/2PP4/2N2NP1/PP2PPBP/R1BQ1RK1 b kq - 2 7",
    "r2qk2r/pb1pbppp/1pn1pn2/8/2PP4/2N1PN2/PP2BPPP/R1BQ1RK1 w kq - 2 8",
    "r1b2rk1/2qnbppp/p2ppn2/1p6/3NPP2/2N1B3/PPPQ2PP/2KR1B1R w - - 0 11",
    "r1bqk2r/1p2bppp/p1nppn2/8/3NP3/2N1BP2/PPPQ2PP/R3KB1R w KQkq - 1 9",
    "r2q1rk1/1p1nbppp/p2ppn2/8/3NP1b1/2N1B3/PPPQBPPP/R3K2R w KQ - 4 10",
    "r3k2r/pp1qnppp/2n1p3/2bpP3/3P4/2PB1N2/PP3PPP/R1BQ1RK1 b kq - 0 10",
    "r1bq1rk1/pp2bppp/2n1pn2/2pp4/3P4/2PBPN2/PP1N1PPP/R1BQ1RK1 w - - 0 8",
]


def run_split(
    base_cfg: ServiceConfig,
    workers: int,
    threads: int,
    budget: str,
    count: int,
    tmp_db: Path,
) -> dict:
    if tmp_db.exists():
        tmp_db.unlink()
    cfg = ServiceConfig(
        stockfish_path=base_cfg.stockfish_path,
        maia_model_path=base_cfg.maia_model_path,
        rerank_weights_path=base_cfg.rerank_weights_path,
        temperature_path=base_cfg.temperature_path,
        cache_db_path=tmp_db,
        sf_workers=workers,
        sf_threads=threads,
        sf_hash_mb=base_cfg.sf_hash_mb,
        default_multipv=base_cfg.default_multipv,
        maia_device=base_cfg.maia_device,
    )
    service = EvalService(cfg)
    fens = [BENCH_FENS[i % len(BENCH_FENS)] for i in range(count)]
    try:
        # Warmup 1 position (uncached)
        service.evaluate(fen=chess.STARTING_FEN, elo=2000, budget=budget, use_cache=False)

        t0 = time.monotonic()
        with ThreadPoolExecutor(max_workers=workers) as pool:
            list(
                pool.map(
                    lambda f: service.evaluate(fen=f, elo=2000, budget=budget, use_cache=False),
                    fens,
                )
            )
        elapsed = time.monotonic() - t0
        pos_per_s = count / elapsed
        pos_per_h = pos_per_s * 3600.0
        return {
            "budget": budget,
            "workers": workers,
            "threads": threads,
            "cores_used": workers * threads,
            "positions": count,
            "elapsed_s": round(elapsed, 3),
            "pos_per_sec": round(pos_per_s, 3),
            "pos_per_hour": round(pos_per_h, 1),
            "maia_provider": service.maia.provider,
        }
    finally:
        service.close()


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--budget", choices=["search", "deep_leaf"], default="search")
    parser.add_argument("--count", type=int, default=12)
    parser.add_argument(
        "--splits",
        default="24x1,12x2,8x3,6x4",
        help="Comma-separated NxT splits",
    )
    args = parser.parse_args()

    base = ServiceConfig.from_env()
    tmp_db = Path("/tmp/prep_v2_bench_cache.sqlite3")
    results = []
    for item in args.splits.split(","):
        n_str, t_str = item.strip().lower().split("x")
        res = run_split(base, int(n_str), int(t_str), args.budget, args.count, tmp_db)
        results.append(res)
        print(json.dumps(res), flush=True)


if __name__ == "__main__":
    main()
