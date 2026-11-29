#!/usr/bin/env python3
"""Unit tests for scripts/maia/rerank_v2/."""

from __future__ import annotations

import json
import math
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import chess
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))

from eval_v2 import export_model_json  # noqa: E402
from features import FEATURE_NAMES, PositionData, cp_to_wp, extract_position_features  # noqa: E402
from models import (  # noqa: E402
    evaluate_from_probs,
    fit_linear_reranker,
    fit_mlp_reranker,
    grouped_kfold_indices,
    listwise_softmax_probs,
    pack_positions,
)


def _make_synthetic_pos(
    pos_id: str,
    cluster_id: str,
    band: int,
    fen: str,
    played_uci: str,
    prev_move_uci: str | None = None,
    sf_best: str | None = None,
) -> tuple[dict, dict]:
    board = chess.Board(fen)
    legal = [m.uci() for m in board.legal_moves]
    assert played_uci in legal
    probs = {}
    rem = 1.0
    for i, u in enumerate(legal):
        if i == len(legal) - 1:
            probs[u] = rem
        else:
            p = rem * 0.35
            probs[u] = p
            rem -= p
    sorted_m = sorted(probs.items(), key=lambda x: x[1], reverse=True)
    if sf_best is None:
        sf_best = sorted_m[0][0]
    cands = list(dict.fromkeys([u for u, _ in sorted_m[:5]] + [sf_best]))
    scores_d10 = {u: ["cp", 50 - 40 * idx] for idx, u in enumerate(cands)}
    scores_d6 = {u: ["cp", 30 - 20 * idx] for idx, u in enumerate(cands)}
    maia_rec = {
        "id": pos_id,
        "game_id": cluster_id,
        "event_key": cluster_id,
        "fen": fen,
        "played_uci": played_uci,
        "p_played": probs[played_uci],
        "log_prob": math.log(max(probs[played_uci], 1e-9)),
        "top1": 1 if sorted_m[0][0] == played_uci else 0,
        "top3": 1 if played_uci in [u for u, _ in sorted_m[:3]] else 0,
        "top_moves": [[u, p] for u, p in sorted_m[:10]],
        "legal_probs": probs,
        "policy_entropy": 1.2,
        "value_wdl": [0.2, 0.3, 0.5],
        "maia_wp": 0.65,
        "band": band,
        "phase": 0.75,
        "ply": 20,
        "prev_move_uci": prev_move_uci,
    }
    sf_rec = {
        "id": pos_id,
        "sf_best": sf_best,
        "sf_best_d6": cands[1] if len(cands) > 1 else sf_best,
        "candidates": cands,
        "scores_d6": scores_d6,
        "scores_d10": scores_d10,
    }
    return maia_rec, sf_rec


class RerankV2Tests(unittest.TestCase):
    def test_cp_to_wp_properties(self) -> None:
        self.assertAlmostEqual(cp_to_wp(0.0), 0.5, places=12)
        self.assertAlmostEqual(cp_to_wp(170.0) + cp_to_wp(-170.0), 1.0, places=12)
        self.assertGreater(cp_to_wp(5000.0), 0.999)
        self.assertLess(cp_to_wp(-5000.0), 0.001)

    def test_feature_extraction_move_types_and_outside_top5(self) -> None:
        # Position where white can recapture on d4 with Qxd4+ (check + queen capture = 9? no, pawn capture on d4 = 1)
        board = chess.Board()
        for u in ["e2e4", "d7d5", "e4d5"]:
            board.push_uci(u)
        # Black to move, plays d8d5 (recapture of pawn on d5? Let's test white recapture after d8d5)
        board.push_uci("d8d5")
        fen = board.fen()
        # White's b1c3 attacks d5, or let's test e1e2 (king move) and d1h5 (check? no, f1b5+ check)
        mr, sr = _make_synthetic_pos(
            "p1", "ev1", 2200, fen, played_uci="f1b5", prev_move_uci="d8d5", sf_best="e1e2"
        )
        pd = extract_position_features(mr, sr)
        self.assertEqual(pd.cand_features.shape[1], len(FEATURE_NAMES))
        idx_map = {name: i for i, name in enumerate(FEATURE_NAMES)}

        if "f1b5" in pd.candidates:
            r = pd.candidates.index("f1b5")
            self.assertEqual(pd.cand_features[r, idx_map["is_check"]], 1.0)
        if "e1e2" in pd.candidates:
            r = pd.candidates.index("e1e2")
            self.assertEqual(pd.cand_features[r, idx_map["is_king_move"]], 1.0)
        self.assertEqual(pd.cand_features[0, idx_map["best_move_changed"]], 1.0)

    def test_listwise_softmax_identity_and_sum(self) -> None:
        mr, sr = _make_synthetic_pos(
            "p1", "ev1", 2200, chess.STARTING_FEN, played_uci="e2e4", prev_move_uci=None
        )
        pd = extract_position_features(mr, sr)
        batch = pack_positions([pd])
        zeros = np.zeros((1, batch.max_k), dtype=np.float64)
        probs = listwise_softmax_probs(zeros, batch.cand_log_p, batch.mask, batch.other_log_p)
        self.assertAlmostEqual(float(probs.sum()), 1.0, places=10)
        for j, u in enumerate(pd.candidates):
            self.assertAlmostEqual(float(probs[0, j]), mr["legal_probs"][u], places=6)
        _, _, lp = evaluate_from_probs([pd], probs)
        self.assertAlmostEqual(float(lp[0]), pd.raw_log_prob, places=5)

    def test_top_five_ablation_moves_target_into_other_bucket(self) -> None:
        legal = list(chess.Board().legal_moves)
        played = legal[5].uci()
        mr, sr = _make_synthetic_pos("p1", "ev1", 2200, chess.STARTING_FEN, played, sf_best=played)
        full = extract_position_features(mr, sr)
        top5 = extract_position_features(mr, sr, include_sf_best=False)
        self.assertEqual(full.candidates[5], played)
        self.assertEqual(full.target_idx, 5)
        self.assertNotIn(played, top5.candidates)
        self.assertEqual(top5.target_idx, len(top5.candidates))
        self.assertAlmostEqual(top5.other_mass - full.other_mass, mr["p_played"])

    def test_evaluating_a_forced_move(self) -> None:
        fen = "8/8/8/8/8/8/r1k5/K7 w - - 0 1"
        legal = list(chess.Board(fen).legal_moves)
        self.assertEqual(len(legal), 1)
        mr, sr = _make_synthetic_pos("p1", "ev1", 2200, fen, legal[0].uci())
        position = extract_position_features(mr, sr)
        top1, top3, _ = evaluate_from_probs([position], np.array([[1.0, 0.0]]))
        self.assertEqual(top1[0], 1.0)
        self.assertEqual(top3[0], 1.0)

    def test_grouped_kfold_disjoint(self) -> None:
        cids = [f"ev_{i // 3}" for i in range(30)]
        folds = grouped_kfold_indices(cids, n_folds=5, seed=42)
        for tr, val in folds:
            tr_c = {cids[i] for i in tr}
            val_c = {cids[i] for i in val}
            self.assertTrue(tr_c.isdisjoint(val_c))

    def test_linear_mlp_fit_and_js_parity(self) -> None:
        dataset: list[PositionData] = []
        board = chess.Board()
        legal = [m.uci() for m in board.legal_moves]
        for i in range(40):
            played = legal[i % 2]
            mr, sr = _make_synthetic_pos(
                f"p{i}", f"ev{i % 5}", 2000 + 200 * (i % 3), chess.STARTING_FEN, played_uci=played
            )
            dataset.append(extract_position_features(mr, sr))

        lin = fit_linear_reranker(dataset, l2=1e-2)
        mlp = fit_mlp_reranker(dataset, hidden=16, l2=1e-2, epochs=15, batch_size=16)

        probs_lin = lin.predict_probs(dataset[:2])
        probs_mlp = mlp.predict_probs(dataset[:2])
        self.assertAlmostEqual(float(probs_lin[0].sum()), 1.0, places=6)
        self.assertAlmostEqual(float(probs_mlp[0].sum()), 1.0, places=6)

        # Verify JS inference matches Python MLP output
        js_path = Path(__file__).resolve().parent / "rerank_v2.mjs"
        with tempfile.TemporaryDirectory() as td:
            w_path = Path(td) / "weights.json"
            export_model_json(mlp, w_path)
            p0 = dataset[0]
            script = f"""
import fs from "node:fs";
import {{ rerankV2Probs }} from {json.dumps(str(js_path))};
const m = JSON.parse(fs.readFileSync({json.dumps(str(w_path))}, "utf8"));
const res = rerankV2Probs(m, {json.dumps(p0.cand_features.tolist())}, {json.dumps(p0.cand_log_p.tolist())}, {p0.other_mass});
console.log(JSON.stringify(res));
"""
            out = subprocess.check_output(["node", "--input-type=module", "-e", script], text=True)
            js_res = json.loads(out.strip())
            for j in range(len(p0.candidates)):
                self.assertAlmostEqual(js_res["candProbs"][j], float(probs_mlp[0, j]), places=5)
            self.assertAlmostEqual(js_res["otherProb"], float(probs_mlp[0, -1]), places=5)


if __name__ == "__main__":
    unittest.main(verbosity=2)
