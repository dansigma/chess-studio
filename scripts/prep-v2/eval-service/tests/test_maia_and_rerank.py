"""Integration tests for Full Maia + Stockfish 19 evaluation and cache behavior."""

from __future__ import annotations

from pathlib import Path

import chess
import pytest

from eval_service.config import ServiceConfig
from eval_service.evaluator import EvalService


def _make_service(tmp_path: Path) -> EvalService | None:
    cfg = ServiceConfig.from_env()
    if not (
        cfg.stockfish_path.exists()
        and cfg.maia_model_path.exists()
        and cfg.rerank_weights_path.exists()
    ):
        return None
    local_cfg = ServiceConfig(
        stockfish_path=cfg.stockfish_path,
        maia_model_path=cfg.maia_model_path,
        rerank_weights_path=cfg.rerank_weights_path,
        temperature_path=cfg.temperature_path,
        cache_db_path=tmp_path / "test_eval_cache.sqlite3",
        sf_workers=1,
        sf_threads=2,
        sf_hash_mb=32,
        default_multipv=5,
        maia_device=cfg.maia_device,
    )
    return EvalService(local_cfg)


def test_maia_probabilities_legal_sum_to_one_and_mate_kept_separate(tmp_path: Path) -> None:
    service = _make_service(tmp_path)
    if service is None:
        pytest.skip("Stockfish or Maia model weights not available on this host")

    try:
        # 1. Start position at depth 8 (fast) -> check all legal moves & sum == 1
        res = service.evaluate(fen=chess.STARTING_FEN, elo=2000, depth=8, multipv=5)
        board = chess.Board(chess.STARTING_FEN)
        legal = {m.uci() for m in board.legal_moves}

        maia_moves = res["maia"]["moves"]
        assert {m["uci"] for m in maia_moves} == legal
        assert all(m["prob"] >= 0.0 for m in maia_moves)
        assert abs(sum(m["prob"] for m in maia_moves) - 1.0) < 1e-9

        chances = res["maia"]["chances"]
        assert chances is not None
        assert abs(chances["white"] + chances["draw"] + chances["black"] - 1.0) < 1e-9

        # Stockfish MultiPV fields
        sf_lines = res["stockfish"]["lines"]
        assert len(sf_lines) == 5
        for line in sf_lines:
            assert line["move"] == line["pv"][0]
            assert (line["cp"] is None) != (line["mate"] is None)
            assert line["wdl"] is not None and len(line["wdl"]) == 3
            assert line["depth"] >= 8
            assert line["nodes"] > 0

        # 2. Cache hit on identical call, and cache miss on deeper depth
        res_hit = service.evaluate(fen=chess.STARTING_FEN, elo=2000, depth=8, multipv=5)
        assert res_hit["cache_hit"] is True

        res_deeper = service.evaluate(fen=chess.STARTING_FEN, elo=2000, depth=10, multipv=5)
        assert res_deeper["cache_hit"] is False
        assert res_deeper["stockfish"]["depth"] >= 10

        # 3. Mate-in-1 position: mate must be kept separate from cp
        mate_fen = "6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1"  # Re8#
        mate_res = service.evaluate(fen=mate_fen, elo=2200, depth=8, multipv=3)
        top_line = mate_res["stockfish"]["lines"][0]
        assert top_line["move"] == "e1e8"
        assert top_line["mate"] == 1
        assert top_line["cp"] is None
    finally:
        service.close()
