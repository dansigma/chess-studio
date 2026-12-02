"""CLI (`eval-position`) for single-position evaluation and testing."""

from __future__ import annotations

import argparse
import json
import sys

from .config import ServiceConfig
from .evaluator import EvalService


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="eval-position",
        description="Evaluate a chess position with Stockfish 19 + Full Maia3-23M.",
    )
    parser.add_argument("--fen", required=True, help="FEN of the position to evaluate.")
    parser.add_argument(
        "--history-fens",
        nargs="*",
        default=None,
        help="Optional history FENs (oldest to newest, up to 8 plies).",
    )
    parser.add_argument("--elo", type=int, default=2000, help="Player FIDE Elo (default: 2000).")
    parser.add_argument(
        "--oppo-elo",
        type=int,
        default=None,
        help="Opponent FIDE Elo (defaults to --elo).",
    )
    parser.add_argument(
        "--budget",
        default="search",
        choices=["search", "deep_leaf", "deep"],
        help="Search budget (default: search=d20, deep_leaf=d30).",
    )
    parser.add_argument("--depth", type=int, default=None, help="Explicit depth override.")
    parser.add_argument("--nodes", type=int, default=None, help="Optional Stockfish node limit.")
    parser.add_argument("--multipv", type=int, default=None, help="Stockfish MultiPV count.")
    parser.add_argument("--previous-uci", default=None, help="Previous move UCI for recapture feature.")
    parser.add_argument("--no-cache", action="store_true", help="Bypass SQLite cache.")
    parser.add_argument("--workers", type=int, default=1, help="Stockfish worker count (default: 1).")
    parser.add_argument("--threads", type=int, default=2, help="Stockfish threads per worker (default: 2).")
    parser.add_argument("--pretty", action="store_true", help="Pretty-print JSON output.")
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    base = ServiceConfig.from_env()
    cfg = ServiceConfig(
        stockfish_path=base.stockfish_path,
        maia_model_path=base.maia_model_path,
        rerank_weights_path=base.rerank_weights_path,
        temperature_path=base.temperature_path,
        cache_db_path=base.cache_db_path,
        sf_workers=args.workers,
        sf_threads=args.threads,
        sf_hash_mb=base.sf_hash_mb,
        default_multipv=base.default_multipv,
        maia_device=base.maia_device,
        host=base.host,
        port=base.port,
    )
    service = EvalService(cfg)
    try:
        res = service.evaluate(
            fen=args.fen,
            history_fens=args.history_fens,
            elo=args.elo,
            oppo_elo=args.oppo_elo,
            budget=args.budget,
            depth=args.depth,
            nodes=args.nodes,
            multipv=args.multipv,
            previous_uci=args.previous_uci,
            use_cache=not args.no_cache,
        )
    finally:
        service.close()

    json.dump(res, sys.stdout, indent=2 if args.pretty else None)
    sys.stdout.write("\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
