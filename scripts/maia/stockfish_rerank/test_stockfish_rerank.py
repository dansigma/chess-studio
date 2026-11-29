#!/usr/bin/env python3
"""Self-tests for Stockfish re-ranking math, mate handling, and date leakage guard."""

from __future__ import annotations

import math
import unittest

from build_fit_set import is_date_before_cutoff
from rerank_math import (
    compute_dcp,
    evaluate_position_rerank,
    rerank_topk,
    score_to_effective_cp,
    transform_dcp,
)


class StockfishRerankTests(unittest.TestCase):
    def test_mate_handling_and_dcp_ordering(self) -> None:
        s_m1 = score_to_effective_cp("mate", 1)
        s_m5 = score_to_effective_cp("mate", 5)
        s_p500 = score_to_effective_cp("cp", 500)
        s_0 = score_to_effective_cp("cp", 0)
        s_n500 = score_to_effective_cp("cp", -500)
        s_mn5 = score_to_effective_cp("mate", -5)
        s_mn1 = score_to_effective_cp("mate", -1)

        self.assertGreater(s_m1, s_m5)
        self.assertGreater(s_m5, s_p500)
        self.assertGreater(s_p500, s_0)
        self.assertGreater(s_0, s_n500)
        self.assertGreater(s_n500, s_mn5)
        self.assertGreater(s_mn5, s_mn1)

        dcp = compute_dcp({"e2e4": s_m1, "d2d4": s_p500, "g1f3": s_mn1})
        self.assertEqual(dcp["e2e4"], 0.0)
        self.assertGreater(dcp["g1f3"], dcp["d2d4"])
        self.assertGreater(dcp["d2d4"], 0.0)

    def test_rerank_formula_and_renormalisation(self) -> None:
        topk = [("e2e4", 0.50), ("d2d4", 0.30), ("c2c4", 0.10)]
        outside_mass = 0.10
        sf_scores = {
            "e2e4": ("cp", -250),  # blunder
            "d2d4": ("cp", 40),    # best move
            "c2c4": ("cp", 10),    # small loss
        }

        # w = 0.0 must be an exact identity
        p_id = rerank_topk(topk, sf_scores, w=0.0, transform="tanh", scale=100.0)
        for uci, p in topk:
            self.assertAlmostEqual(p_id[uci], p, places=12)

        # Negative w penalizes e2e4 and boosts d2d4 while preserving total top-K mass
        p_new = rerank_topk(topk, sf_scores, w=-3.0, transform="tanh", scale=100.0)
        self.assertAlmostEqual(sum(p_new.values()) + outside_mass, 1.0, places=12)
        self.assertGreater(p_new["d2d4"], p_new["e2e4"])

        # Verify exact log-ratio between d2d4 (dcp=0) and c2c4 (dcp=30)
        expected_ratio = (0.10 / 0.30) * math.exp(-3.0 * transform_dcp(30.0, "tanh", 100.0))
        self.assertAlmostEqual(p_new["c2c4"] / p_new["d2d4"], expected_ratio, places=12)

        # Clip transform check
        self.assertAlmostEqual(transform_dcp(150.0, "clip", 300.0), 0.5)
        self.assertAlmostEqual(transform_dcp(900.0, "clip", 300.0), 1.0)

    def test_evaluate_position_rerank_global_top3(self) -> None:
        # Rank 1 in Maia (0.45) is a blunder; rank 4 (0.08) is outside K=3.
        # Heavy penalty on rank 1 should push it below rank 4 so rank 4 enters top-3.
        maia_top = [
            ("a2a3", 0.45),
            ("e2e4", 0.25),
            ("d2d4", 0.12),
            ("g1f3", 0.08),
            ("c2c4", 0.05),
        ]
        sf_scores = {
            "a2a3": ("cp", -500),
            "e2e4": ("cp", 20),
            "d2d4": ("cp", 15),
        }
        t1, t3, lp = evaluate_position_rerank(
            played_uci="g1f3",
            maia_top_moves=maia_top,
            p_played_maia=0.08,
            sf_scores=sf_scores,
            k=3,
            w=-5.0,
            transform="tanh",
            scale=100.0,
        )
        self.assertEqual(t1, 0)
        self.assertEqual(t3, 1)
        self.assertAlmostEqual(lp, math.log(0.08), places=12)

    def test_date_leakage_guard(self) -> None:
        self.assertTrue(is_date_before_cutoff("2026.10.31"))
        self.assertTrue(is_date_before_cutoff("2026.10.??"))
        self.assertTrue(is_date_before_cutoff("2025.01.15"))
        self.assertFalse(is_date_before_cutoff("2026.11.01"))
        self.assertFalse(is_date_before_cutoff("2026.11.??"))
        self.assertFalse(is_date_before_cutoff("2026.12.05"))
        self.assertFalse(is_date_before_cutoff("2027.01.01"))
        self.assertFalse(is_date_before_cutoff("2026.??.??"))
        self.assertFalse(is_date_before_cutoff("????.??.??"))
        self.assertFalse(is_date_before_cutoff(""))

    def test_phase_centering_unit_interval(self) -> None:
        topk = [("e2e4", 0.50), ("d2d4", 0.30)]
        sf_scores = {"e2e4": ("cp", 0), "d2d4": ("cp", 100)}
        p_mid = rerank_topk(topk, sf_scores, w=-2.0, transform="tanh", scale=100.0, phase=0.5, w_phase=1.0)
        p_no_phase = rerank_topk(topk, sf_scores, w=-2.0, transform="tanh", scale=100.0)
        self.assertAlmostEqual(p_mid["e2e4"], p_no_phase["e2e4"], places=12)

        p_open = rerank_topk(topk, sf_scores, w=-2.0, transform="tanh", scale=100.0, phase=1.0, w_phase=1.0)
        p_open_ref = rerank_topk(topk, sf_scores, w=-1.0, transform="tanh", scale=100.0)
        self.assertAlmostEqual(p_open["e2e4"], p_open_ref["e2e4"], places=12)

        p_end = rerank_topk(topk, sf_scores, w=-2.0, transform="tanh", scale=100.0, phase=0.0, w_phase=1.0)
        p_end_ref = rerank_topk(topk, sf_scores, w=-3.0, transform="tanh", scale=100.0)
        self.assertAlmostEqual(p_end["e2e4"], p_end_ref["e2e4"], places=12)


if __name__ == "__main__":
    unittest.main(verbosity=2)
