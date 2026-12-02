"""Clássico Maia stack helpers: W/D/L calibration, re-rank v2 MLP, and temperature scaling."""

from __future__ import annotations

import math
from pathlib import Path
import sys
from typing import Any

import chess
import numpy as np

REPO_ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(REPO_ROOT / "scripts/maia/stockfish_rerank"))
sys.path.insert(0, str(REPO_ROOT / "scripts/maia/rerank_v2"))

from features import FEATURE_NAMES, PIECE_VALUES, cp_to_wp  # noqa: E402
from rerank_math import MIN_PROB, compute_dcp, score_to_effective_cp, transform_dcp  # noqa: E402

# Mirrors MAIA_CLASSICAL_CALIBRATION_23M_FT in src/engine/maia/classical-23m-ft.ts.
CLASSICAL_CALIBRATION_23M_FT: dict[int, tuple[float, float]] = {
    1800: (-0.069, 0.063),
    2000: (-0.151, 0.107),
    2200: (-0.118, -0.138),
    2400: (-0.162, 0.038),
    2600: (-0.121, -0.153),
}

MATERIAL_WEIGHTS = {
    chess.KNIGHT: 3,
    chess.BISHOP: 3,
    chess.ROOK: 5,
    chess.QUEEN: 9,
}
V2_TOP_K = 5


def clamp_maia_band(elo: int) -> int:
    """Clamp an Elo rating to the nearest calibrated band in {1800, 2000, 2200, 2400, 2600}."""
    clamped = max(1800, min(2600, round(elo / 200) * 200))
    return int(clamped)


def material_phase(board: chess.Board) -> float:
    """Compute material phase in [0, 1], matching src/engine/maia/phase.ts and calibrate.py."""
    total = 0
    for piece_type, weight in MATERIAL_WEIGHTS.items():
        total += weight * (
            len(board.pieces(piece_type, chess.WHITE))
            + len(board.pieces(piece_type, chess.BLACK))
        )
    return min(1.0, total / 62.0)


def calibrate_wdl_classical(
    wdl_raw: tuple[float, float, float] | list[float],
    board: chess.Board,
    band: int,
) -> dict[str, float]:
    """Convert raw ONNX [loss, draw, win] (mover-POV) to calibrated {white, draw, black} chances."""
    p_loss, p_draw, p_win = float(wdl_raw[0]), float(wdl_raw[1]), float(wdl_raw[2])
    if board.turn == chess.WHITE:
        w_raw, d_raw, b_raw = p_win, p_draw, p_loss
    else:
        w_raw, d_raw, b_raw = p_loss, p_draw, p_win

    clamped_band = clamp_maia_band(band)
    draw_bias, draw_slope = CLASSICAL_CALIBRATION_23M_FT[clamped_band]
    if draw_bias != 0.0 or draw_slope != 0.0:
        d_cal = d_raw * math.exp(draw_bias + draw_slope * material_phase(board))
    else:
        d_cal = d_raw
    total = w_raw + d_cal + b_raw
    if total <= 0.0:
        return {"white": 1.0 / 3.0, "draw": 1.0 / 3.0, "black": 1.0 / 3.0}
    return {"white": w_raw / total, "draw": d_cal / total, "black": b_raw / total}


def v2_candidates(sorted_maia: list[tuple[str, float]], sf_best: str | None) -> list[str]:
    """Return top-5 Maia moves plus sf_best if legal and outside top-5 (matching v2Candidates)."""
    cands = [uci for uci, _ in sorted_maia[:V2_TOP_K]]
    if sf_best and sf_best not in cands and any(uci == sf_best for uci, _ in sorted_maia):
        cands.append(sf_best)
    return cands


def _score_to_wp(score: list | tuple | None) -> float | None:
    if not score:
        return None
    return cp_to_wp(score_to_effective_cp(score[0], int(score[1])))


def extract_rerank_v2_features_from_record(
    fen: str,
    band: int,
    previous_uci: str | None,
    sorted_maia: list[tuple[str, float]],
    chances: dict[str, float],
    sf_rec: dict[str, Any],
) -> tuple[list[str], np.ndarray, np.ndarray, float]:
    """Extract [K, 34] float32 features, cand_log_p [K], and other_mass matching rerank-v2.ts."""
    board = chess.Board(fen)
    legal_probs = dict(sorted_maia)
    rank_by_uci = {uci: idx for idx, (uci, _) in enumerate(sorted_maia)}

    sf_best = sf_rec.get("sf_best")
    candidates = v2_candidates(sorted_maia, sf_best)

    scores_d10 = sf_rec["scores_d10"]
    scores_d6 = sf_rec.get("scores_d6", {})
    scores_d4 = sf_rec.get("scores_d4", {})

    eff_d10 = {
        uci: score_to_effective_cp(scores_d10[uci][0], int(scores_d10[uci][1]))
        for uci in candidates
        if uci in scores_d10
    }
    dcp_map = compute_dcp(eff_d10) if eff_d10 else {uci: 0.0 for uci in candidates}
    wp_d10_map = {uci: cp_to_wp(eff_d10[uci]) for uci in eff_d10}
    wp_vals_sorted = sorted(wp_d10_map.values(), reverse=True)
    wp_best = wp_vals_sorted[0] if wp_vals_sorted else 0.5
    wp_second = wp_vals_sorted[1] if len(wp_vals_sorted) > 1 else wp_best
    sf_top2_wp_gap = max(0.0, wp_best - wp_second)
    abs_wp_m05 = abs(wp_best - 0.5)

    policy_entropy = -sum(p * math.log(max(p, 1e-12)) for _, p in sorted_maia)
    if len(sorted_maia) >= 2:
        top1_top2_gap = math.log(max(sorted_maia[0][1], MIN_PROB)) - math.log(
            max(sorted_maia[1][1], MIN_PROB)
        )
    else:
        top1_top2_gap = 0.0

    sf_best_shallow = sf_rec.get("sf_best_d6") or sf_rec.get("sf_best_d4")
    best_move_changed = 1.0 if (sf_best and sf_best_shallow and sf_best_shallow != sf_best) else 0.0
    best_move_changed_d4 = (
        1.0 if (sf_best and sf_rec.get("sf_best_d4") and sf_rec["sf_best_d4"] != sf_best) else 0.0
    )

    prev_to_sq = chess.Move.from_uci(previous_uci).to_square if previous_uci else None

    band_norm = (band - 2200.0) / 400.0
    phase_m05 = material_phase(board) - 0.5
    ply = (board.fullmove_number - 1) * 2 + (1 if board.turn == chess.BLACK else 0)
    ply_norm = (ply - 40.0) / 40.0
    win = chances["white"] if board.turn == chess.WHITE else chances["black"]
    maia_wp = win + 0.5 * chances["draw"]
    maia_wp_minus_sf_wp = maia_wp - wp_best

    k = len(candidates)
    feats = np.zeros((k, len(FEATURE_NAMES)), dtype=np.float32)
    cand_log_p = np.zeros(k, dtype=np.float64)

    for idx, uci in enumerate(candidates):
        p_m = max(float(legal_probs.get(uci, MIN_PROB)), MIN_PROB)
        lp = math.log(p_m)
        cand_log_p[idx] = lp
        rank = rank_by_uci.get(uci, len(sorted_maia))
        outside_top5 = 1.0 if rank >= V2_TOP_K else 0.0

        dcp = dcp_map.get(uci, 0.0)
        wp10 = wp_d10_map.get(uci, wp_best)
        wp_loss = max(0.0, wp_best - wp10)
        tanh100 = transform_dcp(dcp, "tanh", 100.0)
        tanh300 = transform_dcp(dcp, "tanh", 300.0)

        wp_sh = _score_to_wp(scores_d6.get(uci))
        wp4 = _score_to_wp(scores_d4.get(uci))
        d_wp_sh = (wp10 - wp_sh) if wp_sh is not None else 0.0
        d_wp_d4 = (wp10 - wp4) if wp4 is not None else 0.0

        move = chess.Move.from_uci(uci)
        is_capture = board.is_capture(move)
        is_recapture = float(is_capture and move.to_square == prev_to_sq)
        if is_capture:
            if board.is_en_passant(move):
                cap_val = 1.0 / 9.0
            else:
                cap_piece = board.piece_type_at(move.to_square)
                cap_val = PIECE_VALUES.get(cap_piece, 0.0) / 9.0 if cap_piece else 0.0
        else:
            cap_val = 0.0
        is_check = 1.0 if board.gives_check(move) else 0.0
        is_promo = 1.0 if move.promotion is not None else 0.0
        is_king = 1.0 if board.piece_type_at(move.from_square) == chess.KING else 0.0
        is_sf_best = 1.0 if uci == sf_best else 0.0

        feats[idx] = [
            lp,
            rank / 5.0,
            policy_entropy,
            top1_top2_gap,
            outside_top5,
            wp_loss,
            tanh100,
            tanh300,
            wp_best,
            abs_wp_m05,
            abs_wp_m05 * wp_loss,
            d_wp_sh,
            best_move_changed,
            best_move_changed * wp_loss,
            is_recapture,
            cap_val,
            is_check,
            is_promo,
            is_king,
            sf_top2_wp_gap,
            band_norm,
            phase_m05,
            ply_norm,
            maia_wp_minus_sf_wp,
            band_norm * wp_loss,
            band_norm * tanh100,
            phase_m05 * wp_loss,
            (policy_entropy - 1.5) * wp_loss,
            outside_top5 * wp_loss,
            sf_top2_wp_gap * is_sf_best,
            maia_wp_minus_sf_wp * wp_loss,
            d_wp_d4,
            best_move_changed_d4,
            float(is_capture),
        ]

    cand_mass = sum(float(legal_probs.get(uci, 0.0)) for uci in candidates)
    other_mass = max(1.0 - cand_mass, MIN_PROB)
    return candidates, feats, cand_log_p, other_mass


def rerank_v2_probs(
    weights: dict[str, Any],
    feats: np.ndarray,
    cand_log_p: np.ndarray,
    other_mass: float,
) -> tuple[np.ndarray, float]:
    """Run the 2-layer tanh MLP and softmax over candidates + 'other' bucket (matching rerankV2Probs)."""
    mean = np.asarray(weights["mean"], dtype=np.float64)
    std = np.asarray(weights["std"], dtype=np.float64)
    W1 = np.asarray(weights["W1"], dtype=np.float64)
    b1 = np.asarray(weights["b1"], dtype=np.float64)
    W2 = np.asarray(weights["W2"], dtype=np.float64)
    b2 = np.asarray(weights["b2"], dtype=np.float64)
    W3 = np.asarray(weights["W3"], dtype=np.float64)
    b3 = float(weights["b3"])

    x = (feats.astype(np.float64) - mean) / std
    h1 = np.tanh(x @ W1 + b1)
    h2 = np.tanh(h1 @ W2 + b2)
    scores = h2 @ W3 + b3

    logits = np.concatenate([cand_log_p.astype(np.float64) + scores, [math.log(max(other_mass, MIN_PROB))]])
    peak = np.max(logits)
    exps = np.exp(logits - peak)
    probs = exps / np.sum(exps)
    return probs[:-1], float(probs[-1])


def full_policy_from_rerank(
    sorted_maia: list[tuple[str, float]],
    candidates: list[str],
    cand_probs: np.ndarray,
    other_prob: float,
    other_mass: float,
) -> dict[str, float]:
    """Expand candidate + other_prob into a full probability distribution over all legal moves."""
    cand_set = set(candidates)
    scale_other = other_prob / max(other_mass, MIN_PROB)
    out: dict[str, float] = {}
    for idx, uci in enumerate(candidates):
        out[uci] = float(cand_probs[idx])
    for uci, p_m in sorted_maia:
        if uci not in cand_set:
            out[uci] = float(p_m) * scale_other
    return out


def apply_temperature(probs: dict[str, float], temperature: float) -> dict[str, float]:
    """Apply temperature scaling T > 0 to a probability distribution: p'_i proportional to p_i^(1/T)."""
    if temperature <= 0.0:
        raise ValueError(f"Temperature must be > 0, got {temperature}")
    if temperature == 1.0:
        return dict(probs)
    ucis = list(probs.keys())
    logits = np.array([math.log(max(probs[u], MIN_PROB)) / temperature for u in ucis], dtype=np.float64)
    logits -= np.max(logits)
    exps = np.exp(logits)
    exps /= np.sum(exps)
    return {u: float(p) for u, p in zip(ucis, exps)}
