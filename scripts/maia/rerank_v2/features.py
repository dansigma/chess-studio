#!/usr/bin/env python3
"""Feature extraction for Maia-3 Stockfish re-ranker v2."""

from __future__ import annotations

import json
import math
import sys
from dataclasses import dataclass
from pathlib import Path

import chess
import numpy as np

REPO_ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(REPO_ROOT / "scripts/maia/stockfish_rerank"))

from rerank_math import MIN_PROB, compute_dcp, score_to_effective_cp, transform_dcp  # noqa: E402

PIECE_VALUES = {
    chess.PAWN: 1.0,
    chess.KNIGHT: 3.0,
    chess.BISHOP: 3.0,
    chess.ROOK: 5.0,
    chess.QUEEN: 9.0,
    chess.KING: 0.0,
}

FEATURE_NAMES = [
    # Maia group (0..4)
    "maia_log_p",
    "maia_rank",
    "policy_entropy",
    "top1_top2_gap",
    "outside_top5",
    # Stockfish d10 group (5..10)
    "wp_loss",
    "tanh_dcp_100",
    "tanh_dcp_300",
    "wp_best",
    "abs_wp_best_m05",
    "abs_wp_best_m05_x_wp_loss",
    # Shallow vs deep group (11..13)
    "d_wp_shallow_to_d10",
    "best_move_changed",
    "best_changed_x_wp_loss",
    # Move type group (14..19)
    "is_recapture",
    "capture_val",
    "is_check",
    "is_promotion",
    "is_king_move",
    "sf_top2_wp_gap",
    # Context group (20..23)
    "band_norm",
    "phase_m05",
    "ply_norm",
    "maia_wp_minus_sf_wp",
    # Linear interaction terms (24..30)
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

FEATURE_GROUPS: dict[str, list[str]] = {
    "maia_extras": ["maia_rank", "policy_entropy", "top1_top2_gap", "outside_top5", "outside_top5_x_wp_loss"],
    "sf_wp_and_sharpness": ["wp_loss", "wp_best", "abs_wp_best_m05", "abs_wp_best_m05_x_wp_loss", "sf_top2_wp_gap", "sf_top2_gap_x_is_sf_best"],
    "shallow_vs_deep": ["d_wp_shallow_to_d10", "best_move_changed", "best_changed_x_wp_loss", "d_wp_d4_to_d10", "best_move_changed_d4"],
    "move_type": ["is_recapture", "capture_val", "is_check", "is_promotion", "is_king_move", "is_capture"],
    "context": ["band_norm", "phase_m05", "ply_norm", "maia_wp_minus_sf_wp", "band_x_wp_loss", "band_x_tanh100", "phase_x_wp_loss", "entropy_x_wp_loss", "maia_sf_wp_diff_x_wp_loss"],
}


def cp_to_wp(eff_cp: float) -> float:
    """Logistic win-probability wp = 1 / (1 + exp(-cp / 170)), numerically stable."""
    x = eff_cp / 170.0
    if x >= 0:
        z = math.exp(-x)
        return 1.0 / (1.0 + z)
    z = math.exp(x)
    return z / (1.0 + z)


def _score_to_wp(score: list | tuple | None) -> float | None:
    if not score:
        return None
    return cp_to_wp(score_to_effective_cp(score[0], int(score[1])))


@dataclass
class PositionData:
    """Packed per-position data for listwise training & evaluation."""
    pos_id: str
    band: int
    cluster_id: str  # Lumbra event or HumanFish tournament
    candidates: list[str]
    cand_features: np.ndarray  # [K, F] float32
    cand_log_p: np.ndarray     # [K] float32
    other_log_p: float
    other_mass: float
    target_idx: int            # 0..K-1 if played in candidates, else K (other bucket)
    played_uci: str
    played_maia_p: float
    raw_top1: int
    raw_top3: int
    raw_log_prob: float
    all_maia_moves: list[tuple[str, float]]  # sorted descending
    time_control: str | None = None


def extract_position_features(maia_rec: dict, sf_rec: dict, include_sf_best: bool = True) -> PositionData:
    """Extract candidate feature matrix [K, F] and metadata for one position."""
    board = chess.Board(maia_rec["fen"])
    legal_probs: dict[str, float] = maia_rec["legal_probs"]
    sorted_maia = sorted(legal_probs.items(), key=lambda x: x[1], reverse=True)
    rank_by_uci = {u: idx for idx, (u, _) in enumerate(sorted_maia)}

    top5 = [u for u, _ in sorted_maia[:5]]
    sf_best = sf_rec.get("sf_best")
    candidates = top5.copy()
    if include_sf_best and sf_best in legal_probs and sf_best not in top5:
        candidates.append(sf_best)

    scores_d10: dict[str, list] = sf_rec["scores_d10"]
    scores_d6: dict[str, list] = sf_rec.get("scores_d6", {})
    scores_d4: dict[str, list] = sf_rec.get("scores_d4", {})

    eff_d10 = {
        u: score_to_effective_cp(scores_d10[u][0], int(scores_d10[u][1]))
        for u in candidates
        if u in scores_d10
    }
    dcp_map = compute_dcp(eff_d10) if eff_d10 else {u: 0.0 for u in candidates}
    wp_d10_map = {u: cp_to_wp(eff_d10[u]) for u in eff_d10}
    wp_vals_sorted = sorted(wp_d10_map.values(), reverse=True)
    wp_best = wp_vals_sorted[0] if wp_vals_sorted else 0.5
    wp_second = wp_vals_sorted[1] if len(wp_vals_sorted) > 1 else wp_best
    sf_top2_wp_gap = max(0.0, wp_best - wp_second)

    abs_wp_m05 = abs(wp_best - 0.5)

    # Position-level Maia features
    policy_entropy = float(maia_rec["policy_entropy"])
    if len(sorted_maia) >= 2:
        top1_top2_gap = math.log(max(sorted_maia[0][1], MIN_PROB)) - math.log(
            max(sorted_maia[1][1], MIN_PROB)
        )
    else:
        top1_top2_gap = 0.0

    # Shallow vs deep best move change
    sf_best_shallow = sf_rec.get("sf_best_d6") or sf_rec.get("sf_best_d4")
    best_move_changed = 1.0 if (sf_best and sf_best_shallow and sf_best_shallow != sf_best) else 0.0

    # Previous move destination for recapture
    prev_uci = maia_rec.get("prev_move_uci")
    prev_to_sq = chess.Move.from_uci(prev_uci).to_square if prev_uci else None

    # Context
    band = int(maia_rec["band"])
    band_norm = (band - 2200.0) / 400.0
    phase_m05 = float(maia_rec["phase"]) - 0.5
    ply_norm = (float(maia_rec["ply"]) - 40.0) / 40.0
    maia_wp = float(maia_rec["maia_wp"])
    maia_wp_minus_sf_wp = maia_wp - wp_best

    k = len(candidates)
    feats = np.zeros((k, len(FEATURE_NAMES)), dtype=np.float32)
    cand_log_p = np.zeros(k, dtype=np.float32)

    for idx, uci in enumerate(candidates):
        p_m = max(float(legal_probs.get(uci, MIN_PROB)), MIN_PROB)
        lp = math.log(p_m)
        cand_log_p[idx] = lp
        rank = rank_by_uci.get(uci, len(sorted_maia))
        outside_top5 = 1.0 if rank >= 5 else 0.0

        dcp = dcp_map.get(uci, 0.0)
        wp10 = wp_d10_map.get(uci, wp_best)
        wp_loss = max(0.0, wp_best - wp10)
        tanh100 = transform_dcp(dcp, "tanh", 100.0)
        tanh300 = transform_dcp(dcp, "tanh", 300.0)

        wp_sh = _score_to_wp(scores_d6.get(uci))
        wp4 = _score_to_wp(scores_d4.get(uci))
        d_wp_sh = (wp10 - wp_sh) if wp_sh is not None else 0.0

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
            wp10 - wp4 if wp4 is not None else 0.0,
            float(bool(sf_best and sf_rec.get("sf_best_d4") and sf_best != sf_rec["sf_best_d4"])),
            float(is_capture),
        ]

    cand_mass = sum(float(legal_probs.get(u, 0.0)) for u in candidates)
    other_mass = max(1.0 - cand_mass, MIN_PROB)
    other_log_p = math.log(other_mass)

    played = maia_rec["played_uci"]
    target_idx = candidates.index(played) if played in candidates else k
    cluster_id = maia_rec.get("tournament") or maia_rec.get("event_key") or maia_rec["game_id"]

    return PositionData(
        pos_id=maia_rec["id"],
        band=band,
        cluster_id=cluster_id,
        candidates=candidates,
        cand_features=feats,
        cand_log_p=cand_log_p,
        other_log_p=other_log_p,
        other_mass=other_mass,
        target_idx=target_idx,
        played_uci=played,
        played_maia_p=float(maia_rec["p_played"]),
        raw_top1=int(maia_rec["top1"]),
        raw_top3=int(maia_rec["top3"]),
        raw_log_prob=float(maia_rec["log_prob"]),
        all_maia_moves=sorted_maia,
        time_control=maia_rec.get("time_control_class"),
    )


def load_dataset(
    maia_path: Path, sf_path: Path, limit: int = 0, *,
    include_sf_best: bool = True, metadata: dict[str, dict] | None = None,
) -> list[PositionData]:
    """Load and join Maia v2 and Stockfish v2 JSONLs into PositionData list."""
    sf_by_id: dict[str, dict] = {}
    with sf_path.open("r", encoding="utf-8") as f:
        for line in f:
            if line.strip():
                r = json.loads(line)
                sf_by_id[r["id"]] = r

    out: list[PositionData] = []
    with maia_path.open("r", encoding="utf-8") as f:
        for line in f:
            if not line.strip():
                continue
            mr = json.loads(line)
            sr = sf_by_id.get(mr["id"])
            if sr is None:
                raise ValueError(f"Stockfish cache {sf_path} missing {mr['id']}")
            if metadata is not None:
                mr.update(metadata[mr["id"]])
            out.append(extract_position_features(mr, sr, include_sf_best=include_sf_best))
            if limit > 0 and len(out) >= limit:
                break
    return out
