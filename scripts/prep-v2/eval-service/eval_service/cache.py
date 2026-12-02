"""Position key normalization (matching src/chess/opening-book.ts bookKey) and SQLite WAL cache."""

from __future__ import annotations

import hashlib
import json
import sqlite3
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import chess

FNV_OFFSET_BASIS = 0xCBF29CE484222325
FNV_PRIME = 0x100000001B3
MASK64 = 0xFFFFFFFFFFFFFFFF


def normalize_fen_core(fen: str) -> str:
    """Normalize FEN to 4 core fields with en passant square only when legal.

    Matches `new Chess(fen).fen()` + `fnv1a64PositionHash` in `src/chess/position-hash.ts`:
    piece placement, side to move, castling rights, legal en passant square (or '-').
    Halfmove clock and fullmove number are excluded.
    """
    board = chess.Board(fen)
    # python-chess Board.fen(en_passant="legal") is the default and clears illegal EP squares.
    return " ".join(board.fen(en_passant="legal").split()[:4])


def book_key_int(fen: str) -> int:
    """Compute unsigned 64-bit FNV-1a position hash matching `bookKey` in src/chess/opening-book.ts."""
    core = normalize_fen_core(fen)
    h = FNV_OFFSET_BASIS
    for ch in core:
        h ^= ord(ch)
        h = (h * FNV_PRIME) & MASK64
    return h


def book_key_hex(fen: str) -> str:
    """Hex representation of `book_key_int(fen)`."""
    return f"{book_key_int(fen):016x}"


@dataclass(frozen=True)
class CacheKeyParts:
    position_key: str
    sf_binary_sha256: str
    sf_version: str
    sf_net: str
    budget: str
    depth: int
    nodes: int | None
    multipv: int
    maia_sha256: str
    rerank_sha256: str
    elo: int
    oppo_elo: int
    temperature: float

    def to_hash(self) -> str:
        payload = json.dumps(
            {
                "position_key": self.position_key,
                "sf_binary_sha256": self.sf_binary_sha256,
                "sf_version": self.sf_version,
                "sf_net": self.sf_net,
                "budget": self.budget,
                "depth": self.depth,
                "nodes": self.nodes,
                "multipv": self.multipv,
                "maia_sha256": self.maia_sha256,
                "rerank_sha256": self.rerank_sha256,
                "elo": self.elo,
                "oppo_elo": self.oppo_elo,
                "temperature": round(float(self.temperature), 8),
            },
            sort_keys=True,
            separators=(",", ":"),
        )
        return hashlib.sha256(payload.encode("utf-8")).hexdigest()


class EvalCache:
    """SQLite WAL-mode persistent cache safe across threads and multiple worker processes."""

    def __init__(self, db_path: Path) -> None:
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._local = threading.local()
        self._init_schema()

    def _connect(self) -> sqlite3.Connection:
        conn = getattr(self._local, "conn", None)
        if conn is None:
            conn = sqlite3.connect(
                str(self.db_path),
                timeout=30.0,
                isolation_level=None,  # autocommit / explicit transactions
                check_same_thread=False,
            )
            conn.execute("PRAGMA journal_mode=WAL;")
            conn.execute("PRAGMA synchronous=NORMAL;")
            conn.execute("PRAGMA busy_timeout=30000;")
            self._local.conn = conn
        return conn

    def _init_schema(self) -> None:
        conn = self._connect()
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS eval_cache (
                cache_key TEXT PRIMARY KEY,
                position_key TEXT NOT NULL,
                budget TEXT NOT NULL,
                depth INTEGER NOT NULL,
                nodes INTEGER,
                multipv INTEGER NOT NULL,
                sf_version TEXT NOT NULL,
                sf_net TEXT NOT NULL,
                maia_sha256 TEXT NOT NULL,
                elo INTEGER NOT NULL,
                oppo_elo INTEGER NOT NULL,
                temperature REAL NOT NULL,
                response_json TEXT NOT NULL,
                created_at REAL NOT NULL
            )
            """
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_eval_cache_pos ON eval_cache (position_key, budget, depth)"
        )

    def get(self, key: CacheKeyParts) -> dict[str, Any] | None:
        cache_key = key.to_hash()
        conn = self._connect()
        row = conn.execute(
            "SELECT response_json FROM eval_cache WHERE cache_key = ?",
            (cache_key,),
        ).fetchone()
        if row is None:
            return None
        return json.loads(row[0])

    def put(self, key: CacheKeyParts, response: dict[str, Any]) -> None:
        cache_key = key.to_hash()
        conn = self._connect()
        payload = json.dumps(response, separators=(",", ":"), allow_nan=False)
        conn.execute("BEGIN IMMEDIATE")
        try:
            conn.execute(
                """
                INSERT INTO eval_cache (
                    cache_key, position_key, budget, depth, nodes, multipv,
                    sf_version, sf_net, maia_sha256, elo, oppo_elo, temperature,
                    response_json, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(cache_key) DO UPDATE SET
                    response_json = excluded.response_json,
                    created_at = excluded.created_at
                """,
                (
                    cache_key,
                    key.position_key,
                    key.budget,
                    key.depth,
                    key.nodes,
                    key.multipv,
                    key.sf_version,
                    key.sf_net,
                    key.maia_sha256,
                    key.elo,
                    key.oppo_elo,
                    float(key.temperature),
                    payload,
                    time.time(),
                ),
            )
            conn.execute("COMMIT")
        except Exception:
            conn.execute("ROLLBACK")
            raise

    def count(self) -> int:
        conn = self._connect()
        row = conn.execute("SELECT COUNT(*) FROM eval_cache").fetchone()
        return int(row[0]) if row else 0

    def close(self) -> None:
        conn = getattr(self._local, "conn", None)
        if conn is not None:
            conn.close()
            self._local.conn = None
