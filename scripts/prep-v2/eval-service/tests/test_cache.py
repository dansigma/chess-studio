"""Tests for position key normalization (bookKey parity) and SQLite WAL cache."""

from __future__ import annotations

import json
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import chess

from eval_service.cache import CacheKeyParts, EvalCache, book_key_hex, book_key_int

FIXTURE_PATH = Path(__file__).parent / "fixtures/calibration_parity.json"


def _sample_key(**overrides) -> CacheKeyParts:
    base = dict(
        position_key=book_key_hex(chess.STARTING_FEN),
        sf_binary_sha256="sf_sha",
        sf_version="Stockfish 19",
        sf_net="nn-1234.nnue",
        budget="search",
        depth=20,
        nodes=None,
        multipv=5,
        maia_sha256="maia_sha",
        rerank_sha256="rerank_sha",
        elo=2000,
        oppo_elo=2000,
        temperature=1.0,
    )
    base.update(overrides)
    return CacheKeyParts(**base)


def test_book_key_matches_typescript_fixture() -> None:
    data = json.loads(FIXTURE_PATH.read_text(encoding="utf-8"))
    for case in data["bookKeyCases"]:
        assert str(book_key_int(case["rawFen"])) == case["bookKey"]
        assert str(book_key_int(case["normFen"])) == case["bookKey"]


def test_transpositions_share_position_key() -> None:
    # 1.d4 Nf6 2.c4 vs 1.c4 Nf6 2.d4
    b1 = chess.Board()
    for uci in ("d2d4", "g8f6", "c2c4"):
        b1.push_uci(uci)

    b2 = chess.Board()
    for uci in ("c2c4", "g8f6", "d2d4"):
        b2.push_uci(uci)

    assert book_key_hex(b1.fen()) == book_key_hex(b2.fen())

    # Different halfmove/fullmove clocks also share a key.
    fen_a = "rnbqkb1r/pppppppp/5n2/8/2PP4/8/PP2PPPP/RNBQKBNR b KQkq - 0 2"
    fen_b = "rnbqkb1r/pppppppp/5n2/8/2PP4/8/PP2PPPP/RNBQKBNR b KQkq - 7 15"
    assert book_key_hex(fen_a) == book_key_hex(fen_b)


def test_en_passant_only_when_legal() -> None:
    # After 1.e4, e3 is pseudo-legal EP square in some FENs, but no black pawn can capture on e3.
    fen_with_illegal_ep = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1"
    fen_without_ep = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1"
    assert book_key_hex(fen_with_illegal_ep) == book_key_hex(fen_without_ep)

    # After 1.e4 c5 2.e5 d5, e.p. d6 IS legal for white pawn on e5.
    fen_legal_ep = "rnbqkbnr/pp2pppp/8/2ppP3/8/8/PPPP1PPP/RNBQKBNR w KQkq d6 0 3"
    fen_no_ep = "rnbqkbnr/pp2pppp/8/2ppP3/8/8/PPPP1PPP/RNBQKBNR w KQkq - 0 3"
    assert book_key_hex(fen_legal_ep) != book_key_hex(fen_no_ep)


def test_side_to_move_and_castling_differ() -> None:
    fen_w = "r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1"
    fen_b = "r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 1"
    fen_no_castle = "r3k2r/8/8/8/8/8/8/R3K2R w - - 0 1"
    assert book_key_hex(fen_w) != book_key_hex(fen_b)
    assert book_key_hex(fen_w) != book_key_hex(fen_no_castle)


def test_cache_never_returns_shallow_for_deep(tmp_path: Path) -> None:
    cache = EvalCache(tmp_path / "cache.sqlite3")
    try:
        shallow_key = _sample_key(budget="search", depth=20)
        deep_key = _sample_key(budget="deep_leaf", depth=30)

        cache.put(shallow_key, {"budget": "search", "depth": 20, "tag": "shallow"})
        assert cache.get(shallow_key)["tag"] == "shallow"
        assert cache.get(deep_key) is None

        # Even with same budget string, different depth must miss.
        same_budget_deeper = _sample_key(budget="search", depth=25)
        assert cache.get(same_budget_deeper) is None
    finally:
        cache.close()


def test_cache_temperature_and_wal_concurrency(tmp_path: Path) -> None:
    db_path = tmp_path / "wal_cache.sqlite3"
    cache = EvalCache(db_path)
    try:
        with sqlite3.connect(str(db_path)) as conn:
            mode = conn.execute("PRAGMA journal_mode;").fetchone()[0]
            assert mode.lower() == "wal"

        k1 = _sample_key(temperature=1.0)
        k2 = _sample_key(temperature=1.15)
        cache.put(k1, {"temperature": 1.0})
        assert cache.get(k1)["temperature"] == 1.0
        assert cache.get(k2) is None

        def worker(i: int) -> None:
            k = _sample_key(elo=2100 + i * 10)
            cache.put(k, {"elo": 2100 + i * 10})
            got = cache.get(k)
            assert got is not None and got["elo"] == 2100 + i * 10

        with ThreadPoolExecutor(max_workers=8) as pool:
            list(pool.map(worker, range(32)))

        assert cache.count() == 33
    finally:
        cache.close()
