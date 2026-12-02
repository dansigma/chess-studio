"""Core evaluation orchestrator: cache + Stockfish 19 + Maia3-23M + rerank-v2 + calibration."""

from __future__ import annotations

import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict
from typing import Any, Sequence

import chess

from .cache import CacheKeyParts, EvalCache, book_key_hex, normalize_fen_core
from .calibration import (
    clamp_maia_elo,
    expected_score_stm,
    expected_score_white,
    resolve_maia_chances,
)
from .config import (
    BUDGET_DEPTHS,
    ServiceConfig,
    file_sha256,
    load_maia_temperature,
    normalize_budget,
)
from .maia_engine import MaiaEngine
from .rerank_v2 import RerankV2Weights, rerank_legal_moves
from .stockfish_pool import StockfishLine, StockfishPool


def _sf_cp_white(line: StockfishLine | None, turn: bool) -> float | None:
    if line is None:
        return None
    if line.cp is not None:
        val = float(line.cp)
    elif line.mate is not None:
        val = 1000.0 if line.mate > 0 else -1000.0
    else:
        return None
    return val if turn == chess.WHITE else -val


class EvalService:
    """Thread-safe evaluation service combining Stockfish 19 and Full Maia3-23M."""

    def __init__(self, config: ServiceConfig) -> None:
        self.config = config
        self.cache = EvalCache(config.cache_db_path)
        self.maia = MaiaEngine(config.maia_model_path, device=config.maia_device)
        self.rerank_weights = RerankV2Weights.from_json(config.rerank_weights_path)
        self.rerank_sha256 = file_sha256(config.rerank_weights_path)
        self.sf_pool = StockfishPool(
            config.stockfish_path,
            workers=config.sf_workers,
            threads=config.sf_threads,
            hash_mb=config.sf_hash_mb,
        )

    def evaluate(
        self,
        fen: str,
        history_fens: Sequence[str] | None = None,
        elo: int = 2000,
        oppo_elo: int | None = None,
        budget: str = "search",
        depth: int | None = None,
        nodes: int | None = None,
        multipv: int | None = None,
        previous_uci: str | None = None,
        use_cache: bool = True,
    ) -> dict[str, Any]:
        t_start = time.monotonic()
        board = chess.Board(fen)
        norm_budget = normalize_budget(budget)
        if depth is not None:
            resolved_depth = int(depth)
        elif norm_budget in BUDGET_DEPTHS:
            resolved_depth = BUDGET_DEPTHS[norm_budget]
        else:
            raise ValueError(f"Unknown budget {budget!r}; expected 'search' or 'deep_leaf' (or pass depth)")

        resolved_multipv = int(multipv) if multipv is not None else self.config.default_multipv
        resolved_oppo_elo = int(oppo_elo) if oppo_elo is not None else int(elo)
        elo_int = int(elo)
        temperature = load_maia_temperature(self.config.temperature_path, clamp_maia_elo(elo_int))

        pos_key = book_key_hex(fen)
        key_parts = CacheKeyParts(
            position_key=pos_key,
            sf_binary_sha256=self.sf_pool.binary_sha256,
            sf_version=self.sf_pool.version,
            sf_net=self.sf_pool.net,
            budget=norm_budget,
            depth=resolved_depth,
            nodes=nodes,
            multipv=resolved_multipv,
            maia_sha256=self.maia.model_sha256,
            rerank_sha256=self.rerank_sha256,
            elo=elo_int,
            oppo_elo=resolved_oppo_elo,
            temperature=temperature,
        )

        if use_cache:
            cached = self.cache.get(key_parts)
            if cached is not None:
                cached["cache_hit"] = True
                cached["elapsed_ms"] = round((time.monotonic() - t_start) * 1000.0, 3)
                return cached

        legal_count = board.legal_moves.count()
        if legal_count == 0:
            result = {
                "fen": board.fen(),
                "position_key": pos_key,
                "normalized_fen": normalize_fen_core(fen),
                "budget": norm_budget,
                "cache_hit": False,
                "elapsed_ms": round((time.monotonic() - t_start) * 1000.0, 3),
                "stockfish": {
                    "version": self.sf_pool.version,
                    "net": self.sf_pool.net,
                    "depth": 0,
                    "nodes": 0,
                    "multipv": resolved_multipv,
                    "best_move": None,
                    "lines": [],
                },
                "maia": {
                    "model_sha256": self.maia.model_sha256,
                    "provider": self.maia.provider,
                    "elo": elo_int,
                    "oppo_elo": resolved_oppo_elo,
                    "band": clamp_maia_elo(elo_int),
                    "temperature": temperature,
                    "moves": [],
                    "chances": None,
                    "raw_chances": None,
                    "expected_score_white": None,
                    "expected_score_stm": None,
                },
            }
            if use_cache:
                self.cache.put(key_parts, result)
            return result

        maia_raw = self.maia.predict(
            fen=fen,
            history_fens=history_fens,
            elo=elo_int,
            oppo_elo=resolved_oppo_elo,
            temperature=temperature,
        )

        with self.sf_pool.acquire() as worker:
            sf_res = worker.analyse(
                fen=fen,
                depth=resolved_depth,
                multipv=resolved_multipv,
                nodes=nodes,
            )
            top5 = [u for u, _ in maia_raw.raw_moves[:5]]
            candidates = list(dict.fromkeys(top5 + ([sf_res.best_move] if sf_res.best_move else [])))
            rerank_sf = worker.score_rerank_candidates(fen=fen, candidates=candidates, depth=10)

        reranked_moves = rerank_legal_moves(
            board=board,
            raw_moves=maia_raw.raw_moves,
            maia_raw_chances=maia_raw.raw_chances or {"white": 1 / 3, "draw": 1 / 3, "black": 1 / 3},
            elo=elo_int,
            previous_uci=previous_uci,
            sf_best=sf_res.best_move,
            sf_best_d4=sf_res.best_d4,
            sf_best_d6=sf_res.best_d6,
            scores_d4=rerank_sf.scores_d4,
            scores_d6=rerank_sf.scores_d6,
            scores_d10=rerank_sf.scores_d10,
            weights=self.rerank_weights,
        )

        raw_prob_map = dict(maia_raw.raw_moves)
        sf_cp_white = _sf_cp_white(sf_res.lines[0] if sf_res.lines else None, board.turn)
        calibrated = (
            resolve_maia_chances(
                maia_raw=maia_raw.raw_chances,
                fen=fen,
                elo=elo_int,
                sf_cp_white=sf_cp_white,
                sf_depth=sf_res.depth,
            )
            if maia_raw.raw_chances is not None
            else None
        )

        result = {
            "fen": board.fen(),
            "position_key": pos_key,
            "normalized_fen": normalize_fen_core(fen),
            "budget": norm_budget,
            "cache_hit": False,
            "elapsed_ms": round((time.monotonic() - t_start) * 1000.0, 3),
            "stockfish": {
                "version": self.sf_pool.version,
                "net": self.sf_pool.net,
                "depth": sf_res.depth,
                "nodes": sf_res.nodes,
                "multipv": resolved_multipv,
                "best_move": sf_res.best_move,
                "elapsed_ms": round(sf_res.elapsed_ms, 3),
                "lines": [asdict(line) for line in sf_res.lines],
            },
            "maia": {
                "model_sha256": self.maia.model_sha256,
                "provider": self.maia.provider,
                "elo": elo_int,
                "oppo_elo": resolved_oppo_elo,
                "band": clamp_maia_elo(elo_int),
                "temperature": temperature,
                "moves": [
                    {"uci": uci, "prob": prob, "raw_prob": raw_prob_map.get(uci, prob)}
                    for uci, prob in reranked_moves
                ],
                "chances": calibrated,
                "raw_chances": maia_raw.raw_chances,
                "expected_score_white": (
                    expected_score_white(calibrated) if calibrated is not None else None
                ),
                "expected_score_stm": (
                    expected_score_stm(calibrated, board.turn) if calibrated is not None else None
                ),
            },
        }

        if use_cache:
            self.cache.put(key_parts, result)

        return result

    def evaluate_batch(self, requests: Sequence[dict[str, Any]]) -> list[dict[str, Any]]:
        if not requests:
            return []
        max_workers = min(len(requests), self.sf_pool.num_workers)
        with ThreadPoolExecutor(max_workers=max_workers) as pool:
            futures = [pool.submit(self.evaluate, **req) for req in requests]
            return [f.result() for f in futures]

    def health(self) -> dict[str, Any]:
        return {
            "status": "ok",
            "sf_version": self.sf_pool.version,
            "sf_net": self.sf_pool.net,
            "sf_workers": self.sf_pool.num_workers,
            "sf_threads": self.sf_pool.threads,
            "maia_provider": self.maia.provider,
            "maia_sha256": self.maia.model_sha256,
            "temperature_default": load_maia_temperature(self.config.temperature_path),
            "cache_entries": self.cache.count(),
        }

    def close(self) -> None:
        self.sf_pool.close()
        self.cache.close()
