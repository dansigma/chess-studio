"""Maia3-23M Stockfish re-ranker v2, matching src/engine/maia/rerank-v2.ts."""

from __future__ import annotations

import json
import math
from dataclasses import dataclass
from pathlib import Path
from typing import Mapping, Sequence

import chess
import numpy as np

from .calibration import clamp_maia_elo, material_phase

MATE_SCORE_BASE = 10000
MIN_PROB = 1e-9
V2_TOP_K = 5

CAPTURE_VALUE: dict[int, float] = {
    chess.PAWN: 1.0,
    chess.KNIGHT: 3.0,
    chess.BISHOP: 3.0,
    chess.ROOK: 5.0,
    chess.QUEEN: 9.0,
    chess.KING: 0.0,
}

EXPECTED_FEATURES = [
    "maia_log_p",
    "maia_rank",
    "policy_entropy",
    "top1_top2_gap",
    "outside_top5",
    "wp_loss",
    "tanh_dcp_100",
    "tanh_dcp_300",
    "wp_best",
    "abs_wp_best_m05",
    "abs_wp_best_m05_x_wp_loss",
    "d_wp_shallow_to_d10",
    "best_move_changed",
    "best_changed_x_wp_loss",
    "is_recapture",
    "capture_val",
    "is_check",
    "is_promotion",
    "is_king_move",
    "sf_top2_wp_gap",
    "band_norm",
    "phase_m05",
    "ply_norm",
    "maia_wp_minus_sf_wp",
    "band_x_wp_loss",
    "band_x_tanh100",
    "phase_x_wp_loss",
    "entropy_x_wp_loss",
    "outside_top5_x_wp_loss",
    "sf_top2_gap_x_is_sf_best",
    "maia_sf_wp_diff_x_wp_loss",
    "d_wp_d4_to_d10",
    "best_move_changed_d4",
    "is_capture",
]


@dataclass(frozen=True)
class SfScore:
    kind: str  # "cp" | "mate"
    value: int

    def to_effective_cp(self) -> float:
        if self.kind == "cp":
            return float(self.value)
        if self.value > 0:
            return float(MATE_SCORE_BASE - self.value)
        if self.value < 0:
            return float(-MATE_SCORE_BASE - self.value)
        return 0.0


@dataclass(frozen=True)
class RerankV2Weights:
    mean: np.ndarray  # (34,) float64
    std: np.ndarray   # (34,) float64
    W1: np.ndarray    # (34, 64) float64
    b1: np.ndarray    # (64,) float64
    W2: np.ndarray    # (64, 64) float64
    b2: np.ndarray    # (64,) float64
    W3: np.ndarray    # (64,) float64
    b3: float

    @classmethod
    def from_json(cls, path: Path) -> "RerankV2Weights":
        raw = json.loads(path.read_text(encoding="utf-8"))
        if raw.get("type") != "mlp" or raw.get("features") != EXPECTED_FEATURES:
            raise ValueError(f"Invalid rerank-v2 weights file: {path}")
        return cls(
            mean=np.asarray(raw["mean"], dtype=np.float64),
            std=np.asarray(raw["std"], dtype=np.float64),
            W1=np.asarray(raw["W1"], dtype=np.float64),
            b1=np.asarray(raw["b1"], dtype=np.float64),
            W2=np.asarray(raw["W2"], dtype=np.float64),
            b2=np.asarray(raw["b2"], dtype=np.float64),
            W3=np.asarray(raw["W3"], dtype=np.float64),
            b3=float(raw["b3"]),
        )


def _log_prob(p: float) -> float:
    return math.log(max(p, MIN_PROB))


def _win_probability(cp: float) -> float:
    x = cp / 170.0
    z = math.exp(-abs(x))
    return 1.0 / (1.0 + z) if x >= 0.0 else z / (1.0 + z)


def _transform_dcp(dcp: float, scale: float = 100.0) -> float:
    if dcp <= 0.0:
        return 0.0
    return math.tanh(dcp / scale)


def rerank_legal_moves(
    board: chess.Board,
    raw_moves: Sequence[tuple[str, float]],
    maia_raw_chances: Mapping[str, float],
    elo: int,
    previous_uci: str | None,
    sf_best: str | None,
    sf_best_d4: str | None,
    sf_best_d6: str | None,
    scores_d4: Mapping[str, SfScore],
    scores_d6: Mapping[str, SfScore],
    scores_d10: Mapping[str, SfScore],
    weights: RerankV2Weights,
) -> list[tuple[str, float]]:
    """Apply rerank-v2 MLP over top-5 + sf_best and return all legal moves summing to 1.0."""
    if not raw_moves:
        return []

    sorted_raw = sorted(raw_moves, key=lambda x: (-x[1], x[0]))
    rank_by_uci = {uci: idx for idx, (uci, _) in enumerate(sorted_raw)}
    prob_by_uci = {uci: prob for uci, prob in sorted_raw}

    candidates: list[tuple[str, float]] = list(sorted_raw[:V2_TOP_K])
    if sf_best and sf_best in prob_by_uci and all(u != sf_best for u, _ in candidates):
        candidates.append((sf_best, prob_by_uci[sf_best]))

    eff_cp = {
        uci: scores_d10[uci].to_effective_cp()
        for uci, _ in candidates
        if uci in scores_d10
    }
    if eff_cp:
        best_eff = max(eff_cp.values())
        dcp = {u: max(0.0, best_eff - v) for u, v in eff_cp.items()}
    else:
        dcp = {}
    wp = {u: _win_probability(v) for u, v in eff_cp.items()}
    wp_sorted = sorted(wp.values(), reverse=True)
    best_wp = wp_sorted[0] if wp_sorted else 0.5
    second_wp = wp_sorted[1] if len(wp_sorted) > 1 else best_wp
    sf_gap = best_wp - second_wp
    dist_from_equal = abs(best_wp - 0.5)

    entropy = -sum(p * math.log(max(p, 1e-12)) for _, p in sorted_raw)
    gap = _log_prob(sorted_raw[0][1]) - _log_prob(sorted_raw[1][1]) if len(sorted_raw) > 1 else 0.0
    shallow_best = sf_best_d6 or sf_best_d4
    best_changed = float(bool(shallow_best and sf_best and shallow_best != sf_best))
    best_changed_d4 = float(bool(sf_best_d4 and sf_best and sf_best_d4 != sf_best))
    previous_to = previous_uci[2:4] if previous_uci and len(previous_uci) >= 4 else None

    band = clamp_maia_elo(elo)
    band_norm = (band - 2200.0) / 400.0
    fen = board.fen()
    phase = material_phase(fen) - 0.5
    ply = (board.fullmove_number - 1) * 2 + (0 if board.turn == chess.WHITE else 1)
    ply_norm = (ply - 40.0) / 40.0
    win = float(maia_raw_chances["white"] if board.turn == chess.WHITE else maia_raw_chances["black"])
    wp_diff = win + 0.5 * float(maia_raw_chances["draw"]) - best_wp

    feature_rows: list[np.ndarray] = []
    for uci, prob in candidates:
        rank = rank_by_uci[uci]
        outside = float(rank >= V2_TOP_K)
        wp10 = wp.get(uci, best_wp)
        loss = best_wp - wp10
        tanh100 = _transform_dcp(dcp.get(uci, 0.0), 100.0)
        tanh300 = _transform_dcp(dcp.get(uci, 0.0), 300.0)

        def _dwp(score: SfScore | None) -> float:
            if score is None:
                return 0.0
            return wp10 - _win_probability(score.to_effective_cp())

        move = chess.Move.from_uci(uci)
        piece = board.piece_at(move.from_square)
        captured_piece = board.piece_at(move.to_square)
        is_ep_capture = board.is_en_passant(move)
        capture = float(captured_piece is not None or is_ep_capture)
        recapture = float(bool(capture) and previous_to == chess.square_name(move.to_square))
        if is_ep_capture:
            capture_val = 1.0 / 9.0
        elif captured_piece is not None:
            capture_val = CAPTURE_VALUE.get(captured_piece.piece_type, 0.0) / 9.0
        else:
            capture_val = 0.0
        gives_check = float(board.gives_check(move))
        is_promo = float(move.promotion is not None)
        is_king = float(piece is not None and piece.piece_type == chess.KING)

        row = np.array(
            [
                _log_prob(prob),
                rank / 5.0,
                entropy,
                gap,
                outside,
                loss,
                tanh100,
                tanh300,
                best_wp,
                dist_from_equal,
                dist_from_equal * loss,
                _dwp(scores_d6.get(uci)),
                best_changed,
                best_changed * loss,
                recapture,
                capture_val,
                gives_check,
                is_promo,
                is_king,
                sf_gap,
                band_norm,
                phase,
                ply_norm,
                wp_diff,
                band_norm * loss,
                band_norm * tanh100,
                phase * loss,
                (entropy - 1.5) * loss,
                outside * loss,
                sf_gap * float(uci == sf_best),
                wp_diff * loss,
                _dwp(scores_d4.get(uci)),
                best_changed_d4,
                capture,
            ],
            dtype=np.float32,
        )
        feature_rows.append(row)

    other_moves = [(u, p) for u, p in sorted_raw if all(u != cu for cu, _ in candidates)]
    other_mass = max(1.0 - sum(p for _, p in candidates), MIN_PROB)

    logits: list[float] = []
    for i, row in enumerate(feature_rows):
        x = (row.astype(np.float64) - weights.mean) / weights.std
        h1 = np.tanh(x @ weights.W1 + weights.b1)
        h2 = np.tanh(h1 @ weights.W2 + weights.b2)
        score = float(h2 @ weights.W3 + weights.b3)
        prior_f32 = float(np.float32(_log_prob(candidates[i][1])))
        logits.append(prior_f32 + score)
    logits.append(_log_prob(other_mass))

    peak = max(logits)
    exps = [math.exp(l - peak) for l in logits]
    total = sum(exps)
    cand_probs = [e / total for e in exps[:-1]]
    other_prob = exps[-1] / total

    out: dict[str, float] = {}
    if other_moves:
        for (u, _), p in zip(candidates, cand_probs):
            out[u] = p
        raw_other_sum = sum(p for _, p in other_moves)
        if raw_other_sum > 0.0:
            scale = other_prob / raw_other_sum
            for u, p in other_moves:
                out[u] = p * scale
        else:
            uniform = other_prob / len(other_moves)
            for u, _ in other_moves:
                out[u] = uniform
    else:
        # All legal moves are inside candidates: renormalize candidate probs to sum to 1.0.
        cand_sum = sum(cand_probs)
        for (u, _), p in zip(candidates, cand_probs):
            out[u] = p / cand_sum if cand_sum > 0.0 else 1.0 / len(candidates)

    # Final normalization guard for exact sum == 1.0.
    norm = sum(out.values())
    if norm > 0.0:
        for u in out:
            out[u] /= norm

    return sorted(out.items(), key=lambda x: (-x[1], x[0]))
