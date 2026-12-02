"""Calibration metrics, reliability curves, sequence analysis, and temperature fitting."""

from __future__ import annotations

import math
from typing import Callable, Iterable

import numpy as np
from scipy.optimize import minimize_scalar

MIN_PROB = 1e-9

RELIABILITY_BINS: list[tuple[float, float, str]] = [
    (0.00, 0.01, "0-1%"),
    (0.01, 0.02, "1-2%"),
    (0.02, 0.05, "2-5%"),
    (0.05, 0.10, "5-10%"),
    (0.10, 0.20, "10-20%"),
    (0.20, 0.30, "20-30%"),
    (0.30, 0.50, "30-50%"),
    (0.50, 0.70, "50-70%"),
    (0.70, 1.01, "70-100%"),
]

SEQ_BINS: list[tuple[float, float, str]] = [
    (0.00, 0.05, "0-5%"),
    (0.05, 0.10, "5-10%"),
    (0.10, 0.20, "10-20%"),
    (0.20, 0.40, "20-40%"),
    (0.40, 0.70, "40-70%"),
    (0.70, 1.01, "70-100%"),
]


def compute_position_metrics(probs_list: list[dict[str, float]], played_list: list[str]) -> dict:
    """Compute log loss, top-1, top-3 across positions."""
    n = len(played_list)
    if n == 0:
        return {"n": 0, "log_loss": float("nan"), "top1": float("nan"), "top3": float("nan")}
    nll_sum = 0.0
    top1_hits = 0
    top3_hits = 0
    for probs, played in zip(probs_list, played_list):
        p_played = max(float(probs.get(played, MIN_PROB)), MIN_PROB)
        nll_sum -= math.log(p_played)
        ranked = sorted(probs.items(), key=lambda kv: (-kv[1], kv[0]))
        if ranked[0][0] == played:
            top1_hits += 1
        if any(u == played for u, _ in ranked[:3]):
            top3_hits += 1
    return {
        "n": n,
        "log_loss": nll_sum / n,
        "top1": top1_hits / n,
        "top3": top3_hits / n,
    }


def compute_reliability_bins(
    probs_list: list[dict[str, float]],
    played_list: list[str],
    bins: list[tuple[float, float, str]] = RELIABILITY_BINS,
) -> dict:
    """Compute reliability curve over all legal moves across all positions."""
    edges = np.array([b[0] for b in bins] + [bins[-1][1]], dtype=np.float64)
    n_bins = len(bins)
    counts = np.zeros(n_bins, dtype=np.int64)
    pred_sums = np.zeros(n_bins, dtype=np.float64)
    obs_sums = np.zeros(n_bins, dtype=np.float64)

    for probs, played in zip(probs_list, played_list):
        if not probs:
            continue
        ps = np.fromiter(probs.values(), dtype=np.float64, count=len(probs))
        ys = np.fromiter((1.0 if u == played else 0.0 for u in probs), dtype=np.float64, count=len(probs))
        idx = np.clip(np.searchsorted(edges, ps, side="right") - 1, 0, n_bins - 1)
        counts += np.bincount(idx, minlength=n_bins)
        pred_sums += np.bincount(idx, weights=ps, minlength=n_bins)
        obs_sums += np.bincount(idx, weights=ys, minlength=n_bins)

    total_moves = int(counts.sum())
    rows = []
    ece = 0.0
    below20_count = 0
    below20_pred = 0.0
    below20_obs = 0.0

    for i, (lo, hi, label) in enumerate(bins):
        c = int(counts[i])
        if c > 0:
            mp = float(pred_sums[i] / c)
            of = float(obs_sums[i] / c)
            ece += (c / max(total_moves, 1)) * abs(of - mp)
        else:
            mp = 0.0
            of = 0.0
        if hi <= 0.200001:
            below20_count += c
            below20_pred += float(pred_sums[i])
            below20_obs += float(obs_sums[i])
        rows.append(
            {
                "label": label,
                "lo": lo,
                "hi": hi,
                "count": c,
                "mean_pred": mp,
                "obs_freq": of,
                "diff": of - mp,
                "ratio": (of / mp) if mp > 0 else float("nan"),
            }
        )

    return {
        "total_legal_moves": total_moves,
        "ece": ece,
        "below_20": {
            "count": below20_count,
            "mean_pred": (below20_pred / below20_count) if below20_count > 0 else 0.0,
            "obs_freq": (below20_obs / below20_count) if below20_count > 0 else 0.0,
        },
        "bins": rows,
    }


def compute_sequence_calibration(
    sequences: list[list[tuple[dict[str, float], str, str]]],
    lengths: Iterable[int] = (2, 3, 4),
) -> dict[int, dict]:
    """Evaluate sequence probability prod_t p(target_t) vs observed frequency prod_t 1{played_t == target_t}.

    Each element of `sequences` is a list of >=4 consecutive same-side steps:
    (probs_dict, played_uci, target_uci).
    """
    results: dict[int, dict] = {}
    for L in lengths:
        preds: list[float] = []
        obs: list[float] = []
        for seq in sequences:
            if len(seq) < L:
                continue
            p_prod = 1.0
            hit = 1.0
            for probs, played, target in seq[:L]:
                p_prod *= max(float(probs.get(target, MIN_PROB)), MIN_PROB)
                if played != target:
                    hit = 0.0
            preds.append(p_prod)
            obs.append(hit)

        n = len(preds)
        if n == 0:
            results[L] = {"n": 0, "mean_pred": 0.0, "obs_freq": 0.0, "ratio": float("nan"), "bins": []}
            continue

        preds_arr = np.asarray(preds, dtype=np.float64)
        obs_arr = np.asarray(obs, dtype=np.float64)
        mp = float(preds_arr.mean())
        of = float(obs_arr.mean())

        bin_rows = []
        for lo, hi, label in SEQ_BINS:
            mask = (preds_arr >= lo) & (preds_arr < hi)
            c = int(mask.sum())
            if c > 0:
                bmp = float(preds_arr[mask].mean())
                bof = float(obs_arr[mask].mean())
            else:
                bmp = 0.0
                bof = 0.0
            bin_rows.append(
                {
                    "label": label,
                    "count": c,
                    "mean_pred": bmp,
                    "obs_freq": bof,
                    "diff": bof - bmp,
                    "ratio": (bof / bmp) if bmp > 0 else float("nan"),
                }
            )

        results[L] = {
            "n": n,
            "mean_pred": mp,
            "obs_freq": of,
            "diff": of - mp,
            "ratio": (of / mp) if mp > 0 else float("nan"),
            "bins": bin_rows,
        }
    return results


def fit_temperature(
    probs_list: list[dict[str, float]],
    played_list: list[str],
    bounds: tuple[float, float] = (0.2, 10.0),
) -> tuple[float, float]:
    """Fit scalar temperature T > 0 minimizing NLL of p_i^(1/T) / Z. Returns (T, mean_nll)."""
    log_probs_rows: list[np.ndarray] = []
    target_indices: list[int] = []

    for probs, played in zip(probs_list, played_list):
        ucis = list(probs.keys())
        lp = np.array([math.log(max(probs[u], MIN_PROB)) for u in ucis], dtype=np.float64)
        log_probs_rows.append(lp)
        target_indices.append(ucis.index(played))

    def nll(temp: float) -> float:
        total = 0.0
        inv_t = 1.0 / temp
        for lp, tidx in zip(log_probs_rows, target_indices):
            scaled = lp * inv_t
            m = float(np.max(scaled))
            lse = m + math.log(float(np.sum(np.exp(scaled - m))))
            total -= float(scaled[tidx]) - lse
        return total / len(log_probs_rows)

    res = minimize_scalar(nll, bounds=bounds, method="bounded")
    return float(res.x), float(res.fun)
