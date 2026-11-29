"""Pure math helpers for Stockfish re-ranking of Maia-3 policy probabilities."""

from __future__ import annotations

import math

MATE_SCORE_BASE = 10000.0
MIN_PROB = 1e-9


def score_to_effective_cp(kind: str, val: int) -> float:
    """Convert a UCI score ('cp' or 'mate', side-to-move perspective) to effective centipawns."""
    if kind == "cp":
        return float(val)
    if kind == "mate":
        if val > 0:
            return MATE_SCORE_BASE - float(val)
        if val < 0:
            return -MATE_SCORE_BASE - float(val)
        return 0.0
    raise ValueError(f"Unknown UCI score kind: {kind!r}")


def compute_dcp(scores_by_move: dict[str, float]) -> dict[str, float]:
    """Compute centipawn loss dcp(m) >= 0 relative to the best candidate in the set."""
    if not scores_by_move:
        return {}
    best = max(scores_by_move.values())
    return {m: max(0.0, best - s) for m, s in scores_by_move.items()}


def transform_dcp(dcp: float, kind: str = "tanh", scale: float = 100.0) -> float:
    """Bounded non-negative penalty transform f(dcp) >= 0."""
    if dcp <= 0.0:
        return 0.0
    if kind == "tanh":
        return math.tanh(dcp / scale)
    if kind == "clip":
        return min(dcp, scale) / scale
    raise ValueError(f"Unknown transform kind: {kind!r}")


def rerank_topk(
    topk_probs: list[tuple[str, float]],
    sf_scores: dict[str, tuple[str, int]],
    w: float,
    transform: str = "tanh",
    scale: float = 100.0,
    phase: float | None = None,
    w_phase: float = 0.0,
    min_prob: float = MIN_PROB,
) -> dict[str, float]:
    """Re-rank top-K Maia moves using Stockfish scores and preserve top-K total mass.

    Moves outside top-K keep their original Maia probability. Since the full
    distribution sums to 1.0, the top-K moves are renormalized to sum to
    sum_{m in topK} p_maia(m).
    """
    if not topk_probs:
        return {}

    eff_scores: dict[str, float] = {}
    for uci, _ in topk_probs:
        if uci in sf_scores:
            kind, val = sf_scores[uci]
            eff_scores[uci] = score_to_effective_cp(kind, val)

    if len(eff_scores) == len(topk_probs):
        dcp_map = compute_dcp(eff_scores)
    elif eff_scores:
        best_avail = max(eff_scores.values())
        dcp_map = {
            uci: max(0.0, best_avail - eff_scores[uci]) if uci in eff_scores else 0.0
            for uci, _ in topk_probs
        }
    else:
        dcp_map = {uci: 0.0 for uci, _ in topk_probs}

    w_eff = w
    if phase is not None and w_phase != 0.0:
        # material_phase() returns [0, 1]; center at 0.5 and scale to [-1, 1].
        w_eff = w + w_phase * ((phase - 0.5) / 0.5)

    s_topk = sum(p for _, p in topk_probs)
    log_u: dict[str, float] = {}
    for uci, p in topk_probs:
        lp = math.log(max(p, min_prob))
        pen = transform_dcp(dcp_map[uci], kind=transform, scale=scale)
        log_u[uci] = lp + w_eff * pen

    max_lu = max(log_u.values())
    exps = {uci: math.exp(lu - max_lu) for uci, lu in log_u.items()}
    sum_exps = sum(exps.values())
    if sum_exps <= 0.0:
        return {uci: p for uci, p in topk_probs}
    return {uci: s_topk * exps[uci] / sum_exps for uci, _ in topk_probs}


def evaluate_position_rerank(
    played_uci: str,
    maia_top_moves: list[tuple[str, float]],
    p_played_maia: float,
    sf_scores: dict[str, tuple[str, int]],
    k: int,
    w: float,
    transform: str = "tanh",
    scale: float = 100.0,
    phase: float | None = None,
    w_phase: float = 0.0,
    min_prob: float = MIN_PROB,
) -> tuple[int, int, float]:
    """Return (top1, top3, log_prob) after re-ranking Maia's top-K moves.

    `maia_top_moves` should contain at least top-(K+3) moves (or all legal moves)
    sorted descending by Maia probability so global top-1/top-3 remain exact
    even if a top-K move is heavily penalized below rank K+1.
    """
    topk = maia_top_moves[:k]
    outside = maia_top_moves[k:]
    p_new_topk = rerank_topk(
        topk,
        sf_scores=sf_scores,
        w=w,
        transform=transform,
        scale=scale,
        phase=phase,
        w_phase=w_phase,
        min_prob=min_prob,
    )

    combined: list[tuple[str, float]] = list(p_new_topk.items()) + list(outside)
    combined.sort(key=lambda x: x[1], reverse=True)

    top1 = 1 if combined and combined[0][0] == played_uci else 0
    top3_moves = [u for u, _ in combined[:3]]
    top3 = 1 if played_uci in top3_moves else 0

    if played_uci in p_new_topk:
        p_played = max(p_new_topk[played_uci], min_prob)
    else:
        p_played = max(p_played_maia, min_prob)
    return top1, top3, math.log(p_played)
