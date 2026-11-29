#!/usr/bin/env python3
"""Models (a)-(d) for listwise softmax re-ranking with an 'other moves' bucket."""

from __future__ import annotations

import math
import sys
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from scipy.optimize import minimize

REPO_ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(REPO_ROOT / "scripts/maia/stockfish_rerank"))

from rerank_math import MIN_PROB, evaluate_position_rerank  # noqa: E402

from features import FEATURE_NAMES, PositionData  # noqa: E402

# SIG-1538 baseline per-band weights for Maia-3 23M int8 (tanh, scale=150, k=5)
BASELINE_W_BY_BAND: dict[int, float] = {
    1800: -1.4079,
    2000: -1.9477,
    2200: -2.3578,
    2400: -2.9833,
    2600: -3.0043,
}


@dataclass
class PackedBatch:
    """Padded [N, max_k, F] representation for fast vectorized training/inference."""
    X: np.ndarray            # [N, max_k, F] float64
    cand_log_p: np.ndarray   # [N, max_k] float64
    mask: np.ndarray         # [N, max_k] bool
    other_log_p: np.ndarray  # [N] float64
    target_idx: np.ndarray   # [N] int64 (0..max_k-1 or max_k for 'other')
    max_k: int


def pack_positions(
    positions: list[PositionData],
    feature_indices: list[int] | None = None,
    mean: np.ndarray | None = None,
    std: np.ndarray | None = None,
) -> PackedBatch:
    n = len(positions)
    max_k = max((len(p.candidates) for p in positions), default=6)
    f_idx = feature_indices if feature_indices is not None else list(range(len(FEATURE_NAMES)))
    f_dim = len(f_idx)

    X = np.zeros((n, max_k, f_dim), dtype=np.float64)
    cand_log_p = np.full((n, max_k), -1e9, dtype=np.float64)
    mask = np.zeros((n, max_k), dtype=bool)
    other_log_p = np.zeros(n, dtype=np.float64)
    target_idx = np.zeros(n, dtype=np.int64)

    for i, p in enumerate(positions):
        k = len(p.candidates)
        X[i, :k, :] = p.cand_features[:, f_idx]
        cand_log_p[i, :k] = p.cand_log_p
        mask[i, :k] = True
        other_log_p[i] = p.other_log_p
        target_idx[i] = p.target_idx if p.target_idx < k else max_k

    if mean is not None and std is not None:
        X = np.where(mask[:, :, None], (X - mean) / std, 0.0)

    return PackedBatch(
        X=X,
        cand_log_p=cand_log_p,
        mask=mask,
        other_log_p=other_log_p,
        target_idx=target_idx,
        max_k=max_k,
    )


def compute_norm_stats(
    positions: list[PositionData], feature_indices: list[int] | None = None
) -> tuple[np.ndarray, np.ndarray]:
    f_idx = feature_indices if feature_indices is not None else list(range(len(FEATURE_NAMES)))
    stacked = np.vstack([p.cand_features[:, f_idx] for p in positions]).astype(np.float64)
    mean = stacked.mean(axis=0)
    std = stacked.std(axis=0)
    std = np.where(std < 1e-6, 1.0, std)
    return mean, std


def listwise_softmax_probs(
    cand_scores: np.ndarray,
    cand_log_p: np.ndarray,
    mask: np.ndarray,
    other_log_p: np.ndarray,
) -> np.ndarray:
    """Return [N, max_k + 1] probabilities over candidates + 'other' bucket."""
    cand_logits = np.where(mask, cand_log_p + cand_scores, -1e9)
    logits = np.concatenate([cand_logits, other_log_p[:, None]], axis=1)
    m = np.max(logits, axis=1, keepdims=True)
    exps = np.exp(logits - m)
    return exps / np.sum(exps, axis=1, keepdims=True)


def grouped_kfold_indices(
    cluster_ids: list[str], n_folds: int = 5, seed: int = 1540
) -> list[tuple[np.ndarray, np.ndarray]]:
    """Deterministic GroupKFold split by cluster_id."""
    clusters: dict[str, list[int]] = {}
    for i, cid in enumerate(cluster_ids):
        clusters.setdefault(cid, []).append(i)
    keys = sorted(clusters.keys())
    rng = np.random.default_rng(seed)
    rng.shuffle(keys)

    fold_buckets: list[list[int]] = [[] for _ in range(n_folds)]
    for idx, k in enumerate(keys):
        fold_buckets[idx % n_folds].extend(clusters[k])

    folds: list[tuple[np.ndarray, np.ndarray]] = []
    for f in range(n_folds):
        val_idx = np.array(sorted(fold_buckets[f]), dtype=np.int64)
        tr_list = [i for j in range(n_folds) if j != f for i in fold_buckets[j]]
        tr_idx = np.array(sorted(tr_list), dtype=np.int64)
        folds.append((tr_idx, val_idx))
    return folds


def evaluate_from_probs(
    positions: list[PositionData], probs: np.ndarray
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Compute per-position (top1, top3, log_prob) arrays from [N, max_k+1] probabilities."""
    n = len(positions)
    t1 = np.zeros(n, dtype=np.float64)
    t3 = np.zeros(n, dtype=np.float64)
    lp = np.zeros(n, dtype=np.float64)
    max_k = probs.shape[1] - 1

    for i, pos in enumerate(positions):
        k = len(pos.candidates)
        cand_set = set(pos.candidates)
        p_other = float(probs[i, max_k])
        scale_other = p_other / max(pos.other_mass, MIN_PROB)

        combined: list[tuple[str, float]] = [
            (pos.candidates[j], float(probs[i, j])) for j in range(k)
        ]
        for u, p_m in pos.all_maia_moves:
            if u not in cand_set:
                combined.append((u, p_m * scale_other))
        combined.sort(key=lambda x: x[1], reverse=True)

        t1[i] = 1.0 if combined[0][0] == pos.played_uci else 0.0
        t3[i] = 1.0 if pos.played_uci in (combined[0][0], combined[1][0], combined[2][0] if len(combined) > 2 else "") else 0.0
        if pos.target_idx < k:
            lp[i] = math.log(max(float(probs[i, pos.target_idx]), MIN_PROB))
        else:
            lp[i] = (
                math.log(max(p_other, MIN_PROB))
                + math.log(max(pos.played_maia_p, MIN_PROB))
                - math.log(max(pos.other_mass, MIN_PROB))
            )
    return t1, t3, lp


def evaluate_baseline(
    positions: list[PositionData],
    sf_by_id: dict[str, dict],
    w_by_band: dict[int, float] = BASELINE_W_BY_BAND,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Evaluate SIG-1538 per-band baseline (k=5, tanh, scale=150)."""
    n = len(positions)
    t1 = np.zeros(n, dtype=np.float64)
    t3 = np.zeros(n, dtype=np.float64)
    lp = np.zeros(n, dtype=np.float64)
    for i, pos in enumerate(positions):
        sr = sf_by_id[pos.pos_id]
        sf_scores = {u: (v[0], int(v[1])) for u, v in sr["scores_d10"].items()}
        w = w_by_band[pos.band]
        a, b, c = evaluate_position_rerank(
            played_uci=pos.played_uci,
            maia_top_moves=pos.all_maia_moves,
            p_played_maia=pos.played_maia_p,
            sf_scores=sf_scores,
            k=5,
            w=w,
            transform="tanh",
            scale=150.0,
        )
        t1[i] = float(a)
        t3[i] = float(b)
        lp[i] = float(c)
    return t1, t3, lp


@dataclass
class LinearReranker:
    weights: np.ndarray      # [F]
    bias: float              # scalar shift vs 'other' bucket
    mean: np.ndarray         # [F]
    std: np.ndarray          # [F]
    feature_indices: list[int]
    l2: float

    def predict_scores(self, batch: PackedBatch) -> np.ndarray:
        return batch.X @ self.weights + self.bias

    def predict_probs(self, positions: list[PositionData]) -> np.ndarray:
        batch = pack_positions(positions, self.feature_indices, self.mean, self.std)
        return listwise_softmax_probs(
            self.predict_scores(batch), batch.cand_log_p, batch.mask, batch.other_log_p
        )


def fit_linear_reranker(
    positions: list[PositionData],
    l2: float = 1e-3,
    feature_indices: list[int] | None = None,
) -> LinearReranker:
    f_idx = feature_indices if feature_indices is not None else list(range(len(FEATURE_NAMES)))
    mean, std = compute_norm_stats(positions, f_idx)
    batch = pack_positions(positions, f_idx, mean, std)
    n, max_k, f_dim = batch.X.shape
    rows = np.arange(n)

    def loss_and_grad(params: np.ndarray) -> tuple[float, np.ndarray]:
        w = params[:f_dim]
        b = params[f_dim]
        scores = batch.X @ w + b
        probs = listwise_softmax_probs(scores, batch.cand_log_p, batch.mask, batch.other_log_p)
        nll = -np.mean(np.log(np.maximum(probs[rows, batch.target_idx], MIN_PROB)))
        reg = 0.5 * l2 * float(np.sum(w * w))

        # d(nll)/d(cand_logits) = (probs[:, :max_k] - one_hot[:, :max_k]) / n
        grad_logits = probs[:, :max_k].copy()
        in_cand = batch.target_idx < max_k
        grad_logits[rows[in_cand], batch.target_idx[in_cand]] -= 1.0
        grad_logits = np.where(batch.mask, grad_logits / n, 0.0)

        grad_w = np.einsum("nkf,nk->f", batch.X, grad_logits) + l2 * w
        grad_b = float(np.sum(grad_logits))
        return float(nll + reg), np.concatenate([grad_w, [grad_b]])

    init = np.zeros(f_dim + 1, dtype=np.float64)
    res = minimize(loss_and_grad, init, jac=True, method="L-BFGS-B")
    return LinearReranker(
        weights=res.x[:f_dim],
        bias=float(res.x[f_dim]),
        mean=mean,
        std=std,
        feature_indices=f_idx,
        l2=l2,
    )


@dataclass
class MLPReranker:
    W1: np.ndarray           # [F, H]
    b1: np.ndarray           # [H]
    W2: np.ndarray           # [H, H]
    b2: np.ndarray           # [H]
    W3: np.ndarray           # [H]
    b3: float
    mean: np.ndarray         # [F]
    std: np.ndarray          # [F]
    feature_indices: list[int]
    hidden: int
    l2: float

    def predict_scores(self, batch: PackedBatch) -> np.ndarray:
        n, k, f = batch.X.shape
        x_flat = batch.X.reshape(n * k, f)
        h1 = np.tanh(x_flat @ self.W1 + self.b1)
        h2 = np.tanh(h1 @ self.W2 + self.b2)
        out = (h2 @ self.W3 + self.b3).reshape(n, k)
        return out

    def predict_probs(self, positions: list[PositionData]) -> np.ndarray:
        batch = pack_positions(positions, self.feature_indices, self.mean, self.std)
        return listwise_softmax_probs(
            self.predict_scores(batch), batch.cand_log_p, batch.mask, batch.other_log_p
        )


def fit_mlp_reranker(
    positions: list[PositionData],
    hidden: int = 64,
    l2: float = 1e-3,
    lr: float = 3e-3,
    epochs: int = 35,
    batch_size: int = 512,
    seed: int = 1540,
    feature_indices: list[int] | None = None,
) -> MLPReranker:
    f_idx = feature_indices if feature_indices is not None else list(range(len(FEATURE_NAMES)))
    mean, std = compute_norm_stats(positions, f_idx)
    batch = pack_positions(positions, f_idx, mean, std)
    n, max_k, f_dim = batch.X.shape

    rng = np.random.default_rng(seed)
    W1 = rng.normal(0.0, math.sqrt(1.0 / f_dim), size=(f_dim, hidden))
    b1 = np.zeros(hidden, dtype=np.float64)
    W2 = rng.normal(0.0, math.sqrt(1.0 / hidden), size=(hidden, hidden))
    b2 = np.zeros(hidden, dtype=np.float64)
    W3 = np.zeros(hidden, dtype=np.float64)
    b3 = 0.0

    params = [W1, b1, W2, b2, W3]
    m_adam = [np.zeros_like(p) for p in params]
    v_adam = [np.zeros_like(p) for p in params]
    m_b3 = 0.0
    v_b3 = 0.0
    step = 0

    order = np.arange(n)
    for _epoch in range(epochs):
        rng.shuffle(order)
        for start in range(0, n, batch_size):
            idx = order[start : start + batch_size]
            bs = len(idx)
            Xb = batch.X[idx]
            lp_b = batch.cand_log_p[idx]
            mask_b = batch.mask[idx]
            olp_b = batch.other_log_p[idx]
            tgt_b = batch.target_idx[idx]

            x_flat = Xb.reshape(bs * max_k, f_dim)
            h1 = np.tanh(x_flat @ W1 + b1)
            h2 = np.tanh(h1 @ W2 + b2)
            scores = (h2 @ W3 + b3).reshape(bs, max_k)

            probs = listwise_softmax_probs(scores, lp_b, mask_b, olp_b)
            rows = np.arange(bs)
            grad_s = probs[:, :max_k].copy()
            in_cand = tgt_b < max_k
            grad_s[rows[in_cand], tgt_b[in_cand]] -= 1.0
            grad_s = np.where(mask_b, grad_s / bs, 0.0).reshape(bs * max_k)

            gW3 = h2.T @ grad_s + l2 * W3
            gb3 = float(np.sum(grad_s))
            dh2 = np.outer(grad_s, W3) * (1.0 - h2 * h2)
            gW2 = h1.T @ dh2 + l2 * W2
            gb2 = np.sum(dh2, axis=0)
            dh1 = (dh2 @ W2.T) * (1.0 - h1 * h1)
            gW1 = x_flat.T @ dh1 + l2 * W1
            gb1 = np.sum(dh1, axis=0)

            step += 1
            bc1 = 1.0 - 0.9 ** step
            bc2 = 1.0 - 0.999 ** step
            grads = [gW1, gb1, gW2, gb2, gW3]
            for j, (p, g) in enumerate(zip(params, grads)):
                m_adam[j] = 0.9 * m_adam[j] + 0.1 * g
                v_adam[j] = 0.999 * v_adam[j] + 0.001 * (g * g)
                m_hat = m_adam[j] / bc1
                v_hat = v_adam[j] / bc2
                p -= lr * m_hat / (np.sqrt(v_hat) + 1e-8)

            m_b3 = 0.9 * m_b3 + 0.1 * gb3
            v_b3 = 0.999 * v_b3 + 0.001 * (gb3 * gb3)
            b3 -= lr * (m_b3 / bc1) / (math.sqrt(v_b3 / bc2) + 1e-8)

    return MLPReranker(
        W1=W1,
        b1=b1,
        W2=W2,
        b2=b2,
        W3=W3,
        b3=b3,
        mean=mean,
        std=std,
        feature_indices=f_idx,
        hidden=hidden,
        l2=l2,
    )


@dataclass
class LightGBMReranker:
    booster: object
    feature_indices: list[int]

    def predict_probs(self, positions: list[PositionData]) -> np.ndarray:
        f_idx = self.feature_indices
        X_flat = np.vstack([p.cand_features[:, f_idx] for p in positions]).astype(np.float64)
        preds_flat = self.booster.predict(X_flat)  # type: ignore[attr-defined]

        n = len(positions)
        max_k = max((len(p.candidates) for p in positions), default=6)
        scores = np.zeros((n, max_k), dtype=np.float64)
        cand_log_p = np.full((n, max_k), -1e9, dtype=np.float64)
        mask = np.zeros((n, max_k), dtype=bool)
        other_log_p = np.zeros(n, dtype=np.float64)

        offset = 0
        for i, p in enumerate(positions):
            k = len(p.candidates)
            scores[i, :k] = preds_flat[offset : offset + k]
            cand_log_p[i, :k] = p.cand_log_p
            mask[i, :k] = True
            other_log_p[i] = p.other_log_p
            offset += k

        return listwise_softmax_probs(scores, cand_log_p, mask, other_log_p)


def fit_lightgbm_reranker(
    positions: list[PositionData],
    num_leaves: int = 31,
    learning_rate: float = 0.05,
    num_boost_round: int = 200,
    min_child_samples: int = 50,
    reg_lambda: float = 1.0,
    feature_indices: list[int] | None = None,
    seed: int = 1540,
) -> LightGBMReranker:
    import lightgbm as lgb

    f_idx = feature_indices if feature_indices is not None else list(range(len(FEATURE_NAMES)))
    batch = pack_positions(positions, f_idx)
    n, max_k, _ = batch.X.shape

    X_list = [p.cand_features[:, f_idx] for p in positions]
    X_flat = np.vstack(X_list).astype(np.float64)
    flat_pos_idx: list[int] = []
    flat_cand_idx: list[int] = []
    for i, p in enumerate(positions):
        for j in range(len(p.candidates)):
            flat_pos_idx.append(i)
            flat_cand_idx.append(j)
    flat_pos_arr = np.array(flat_pos_idx, dtype=np.int64)
    flat_cand_arr = np.array(flat_cand_idx, dtype=np.int64)
    rows = np.arange(n)
    in_cand = batch.target_idx < max_k

    def listwise_obj(preds: np.ndarray, _dataset: lgb.Dataset) -> tuple[np.ndarray, np.ndarray]:
        scores = np.zeros((n, max_k), dtype=np.float64)
        scores[flat_pos_arr, flat_cand_arr] = preds
        probs = listwise_softmax_probs(scores, batch.cand_log_p, batch.mask, batch.other_log_p)
        grad_mat = probs[:, :max_k].copy()
        grad_mat[rows[in_cand], batch.target_idx[in_cand]] -= 1.0
        hess_mat = np.maximum(probs[:, :max_k] * (1.0 - probs[:, :max_k]), 1e-6)
        return grad_mat[flat_pos_arr, flat_cand_arr], hess_mat[flat_pos_arr, flat_cand_arr]

    y_dummy = np.zeros(len(X_flat), dtype=np.float64)
    ds = lgb.Dataset(X_flat, label=y_dummy, free_raw_data=False)
    params = {
        "objective": listwise_obj,
        "num_leaves": num_leaves,
        "learning_rate": learning_rate,
        "min_child_samples": min_child_samples,
        "lambda_l2": reg_lambda,
        "subsample": 0.8,
        "subsample_freq": 1,
        "colsample_bytree": 0.8,
        "n_jobs": 4,
        "seed": seed,
        "verbose": -1,
    }
    booster = lgb.train(params, ds, num_boost_round=num_boost_round)
    return LightGBMReranker(booster=booster, feature_indices=f_idx)
