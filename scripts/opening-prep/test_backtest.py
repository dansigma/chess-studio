from datetime import date
import json
from pathlib import Path
import unittest

import chess

from backtest import blend, empirical, maia_policy, matched_lift, risk_row, sample_games


class BacktestTest(unittest.TestCase):
    def test_counts_include_only_own_pre_cutoff_moves(self):
        def game(game_id, day, split, moves):
            return {"id": game_id, "date": day, "split": split, "san": moves,
                    "color": 1, "elo": 2200, "other": 2100}

        roster = [{"id": "0-1", "volume": "10–29", "games": [
            game(1, "2022-12-31", "train", ["e4", "c5", "Nf3", "d6"]),
            game(2, "2024-02-15", "validation", ["e4", "e5"]),
            game(3, "2025-04-01", "test", ["e4", "c5"]),
        ]}]
        validation, test = sample_games(roster, date(2023, 12, 31), "fixture", 0, 0, 0, 0)
        self.assertFalse(validation["risk"])
        self.assertTrue(test["risk"])
        self.assertTrue(test["paired"])
        self.assertEqual(test["ply"], 2)
        self.assertEqual(test["move"], "c7c5")
        self.assertEqual(set(test["own"]["12"]), {"c7c5"})
        self.assertAlmostEqual(test["own"]["12"]["c7c5"], 0.5, places=3)
        self.assertGreater(test["own"]["18"]["c7c5"], 0.5)

    def test_truncated_maia_and_blend_preserve_probability_mass(self):
        maia = maia_policy({"policy": [["a", 0.8]], "coverage": 0.8}, ["a", "b", "c"])
        self.assertAlmostEqual(maia["b"], 0.1)
        blended = blend({"b": 2}, 2, 0.5, {"a": 1, "b": 0, "c": 0}, maia)
        self.assertAlmostEqual(blended["a"], 0.45)
        self.assertAlmostEqual(blended["b"], 0.525)
        self.assertAlmostEqual(sum(blended.values()), 1)

    def test_shared_opponent_model_fixture(self):
        path = Path(__file__).with_name("fixtures") / "opponent-model.json"
        fixture = json.loads(path.read_text())
        legal = sorted(move.uci() for move in chess.Board(fixture["fen"]).legal_moves)
        maia = maia_policy(fixture["maia"], legal)
        policy = blend(fixture["own"], 1, 0.5, empirical(fixture["book"], legal), maia)
        for move, probability in policy.items():
            self.assertAlmostEqual(probability, fixture["policy"][move])
        row = {"player": "p", "ply": 1, "volume": "fixture", "elo": 2200,
               "move": "a8b7", "legal": legal, "key": "fixture", "own": {"18": fixture["own"]}}
        result = risk_row(row, fixture["stockfish"], [], maia, policy, 18)
        self.assertAlmostEqual(result["blend"], fixture["lambda"])

    def test_matching_standardizes_control_and_handles_ties(self):
        rows = [
            {"stratum": ("late",), "score": 0, "error": index < 5}
            for index in range(10)
        ] + [
            {"stratum": ("early",), "score": index, "error": index == 9}
            for index in range(20)
        ]
        result = matched_lift(rows, "score")
        self.assertAlmostEqual(result["exposed"], 3)
        self.assertAlmostEqual(result["rate"], 1 / 6)
        self.assertAlmostEqual(result["matched_control"], (0.5 + 2 / 18) / 3)
        self.assertAlmostEqual(matched_lift(rows, "score", 1)["lift"], 0)

    def test_realised_error_for_move_outside_top_five(self):
        row = {"player": "p", "ply": 8, "volume": "10–29", "elo": 2200,
               "move": "b", "legal": ["a", "b"], "key": "key", "own": {"12": {"a": 1}}}
        base = [{"uci": "a", "wdl": [300, 600, 100]}]
        extra = [{"uci": "b", "wdl": [100, 800, 100]}]
        maia = {"a": 0.7, "b": 0.3}
        result = risk_row(row, base, extra, maia, {"a": 0.8, "b": 0.2}, 12)
        self.assertEqual(result["realised"], 0.1)
        self.assertTrue(result["error"])
        self.assertAlmostEqual(result["maia"], 0.03)
        self.assertAlmostEqual(result["blend"], 0.02)
        with self.assertRaisesRegex(ValueError, "Incomplete"):
            risk_row(row, base, [], maia, maia, 12)


if __name__ == "__main__":
    unittest.main()
