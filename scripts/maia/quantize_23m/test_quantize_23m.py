#!/usr/bin/env python3
"""Unit tests for scripts/maia/quantize_23m."""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np

THIS_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(THIS_DIR))

import eval_nov  # noqa: E402
import quantize_models  # noqa: E402
import select_int8  # noqa: E402


class TestQuantize23m(unittest.TestCase):
    def test_file_size_info(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "dummy.bin"
            p.write_bytes(b"x" * 2_500_000)
            info = quantize_models.file_size_info(p)
            self.assertEqual(info["bytes"], 2_500_000)
            self.assertEqual(info["mb"], 2.5)
            self.assertEqual(info["mib"], 2.38)

    def test_sample_positions_striding(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "pos.jsonl"
            p.write_text("\n".join(json.dumps({"id": i}) for i in range(10)) + "\n", encoding="utf-8")
            sampled = select_int8.sample_positions(p, 4)
            self.assertEqual([r["id"] for r in sampled], [0, 2, 5, 7])
            all_rows = select_int8.sample_positions(p, 20)
            self.assertEqual(len(all_rows), 10)

    def test_compute_parity(self) -> None:
        pos_ids = ["a", "b"]
        pt = {
            "a": {"top1": 1, "log_prob": -0.5, "pred_top3": ["e2e4", "d2d4", "c2c4"]},
            "b": {"top1": 0, "log_prob": -1.5, "pred_top3": ["g1f3", "e2e4", "d2d4"]},
        }
        ox = {
            "a": {"top1": 1, "log_prob": -0.5001, "pred_top3": ["e2e4", "d2d4", "c2c4"]},
            "b": {"top1": 0, "log_prob": -1.4998, "pred_top3": ["g1f3", "e2e4", "d2d4"]},
        }
        parity = eval_nov.compute_parity(pos_ids, ox, pt)
        self.assertEqual(parity["n"], 2)
        self.assertEqual(parity["top1_agreement"], 1.0)
        self.assertAlmostEqual(parity["top1_diff_pp"], 0.0)
        self.assertAlmostEqual(parity["max_abs_log_prob_diff"], 0.0002, places=6)

    def test_bootstrap_against_baselines(self) -> None:
        rows_by_game = {"g1": [0, 1], "g2": [2, 3]}
        arrays = {
            "m1:top1": np.array([1.0, 0.0, 1.0, 1.0]),
            "m1:top3": np.array([1.0, 1.0, 1.0, 1.0]),
            "m1:log_prob": np.array([-0.5, -1.0, -0.4, -0.6]),
            "m2:top1": np.array([0.0, 0.0, 1.0, 1.0]),
            "m2:top3": np.array([1.0, 0.0, 1.0, 1.0]),
            "m2:log_prob": np.array([-1.0, -1.2, -0.4, -0.6]),
        }
        res = eval_nov.bootstrap_against_baselines(
            rows_by_game=rows_by_game,
            arrays=arrays,
            model_keys=["m1", "m2"],
            baselines=["m1"],
            n_boot=100,
            seed=1503,
        )
        self.assertEqual(res["n_positions"], 4)
        self.assertEqual(res["n_games"], 2)
        self.assertAlmostEqual(res["point"]["m1:top1"], 0.75)
        self.assertAlmostEqual(res["diffs"]["m1"]["point"]["m2:top1"], -0.25)
        self.assertEqual(res["diffs"]["m1"]["ci95"]["m1:top1"], [0.0, 0.0])


if __name__ == "__main__":
    unittest.main()
