"""Unit tests for Clássico Maia stack parity, calibration metrics, and temperature scaling."""

from __future__ import annotations

import json
import math
from pathlib import Path
import sys

import chess
import numpy as np
import pytest

THIS_DIR = Path(__file__).resolve().parent
REPO_ROOT = THIS_DIR.parents[2]
sys.path.insert(0, str(THIS_DIR))

from metrics import (  # noqa: E402
    compute_position_metrics,
    compute_reliability_bins,
    compute_sequence_calibration,
    fit_temperature,
)
from stack import (  # noqa: E402
    apply_temperature,
    calibrate_wdl_classical,
    extract_rerank_v2_features_from_record,
    full_policy_from_rerank,
    rerank_v2_probs,
)

FIXTURE_PATH = REPO_ROOT / "src/engine/maia/fixtures/rerank-v2.json"


def test_rerank_v2_parity_against_ts_fixture():
    data = json.loads(FIXTURE_PATH.read_text(encoding="utf-8"))
    weights = data["weights"]
    positions = data["positions"]
    assert len(positions) == 50

    for row in positions:
        sorted_maia = [(m["uci"], float(m["prob"])) for m in row["policy"]]
        sf = row["sf"]
        sf_rec = {
            "sf_best": sf["best"],
            "sf_best_d4": sf.get("bestD4"),
            "sf_best_d6": sf.get("bestD6"),
            "scores_d4": {k: [v["kind"], v["value"]] for k, v in sf["scoresD4"].items()},
            "scores_d6": {k: [v["kind"], v["value"]] for k, v in sf["scoresD6"].items()},
            "scores_d10": {k: [v["kind"], v["value"]] for k, v in sf["scoresD10"].items()},
        }
        cands, feats, cand_log_p, other_mass = extract_rerank_v2_features_from_record(
            fen=row["fen"],
            band=row["band"],
            previous_uci=row["previousUci"],
            sorted_maia=sorted_maia,
            chances=row["chances"],
            sf_rec=sf_rec,
        )
        assert cands == row["candidates"]
        assert abs(other_mass - row["otherMass"]) < 1e-5
        np.testing.assert_allclose(feats, np.asarray(row["features"], dtype=np.float32), atol=1e-5)

        cand_probs, other_prob = rerank_v2_probs(weights, feats, cand_log_p, other_mass)
        np.testing.assert_allclose(cand_probs, np.asarray(row["candProbs"]), atol=1e-5)
        assert abs(other_prob - row["otherProb"]) < 1e-5

        full = full_policy_from_rerank(sorted_maia, cands, cand_probs, other_prob, other_mass)
        assert abs(sum(full.values()) - 1.0) < 1e-6
        assert set(full.keys()) == {u for u, _ in sorted_maia}


def test_classical_wdl_calibration_normalizes():
    board_w = chess.Board()
    chances_w = calibrate_wdl_classical([0.2, 0.3, 0.5], board_w, 2200)
    assert abs(sum(chances_w.values()) - 1.0) < 1e-9
    assert chances_w["white"] > chances_w["black"]

    board_b = chess.Board()
    board_b.push_uci("e2e4")
    chances_b = calibrate_wdl_classical([0.2, 0.3, 0.5], board_b, 2200)
    assert abs(sum(chances_b.values()) - 1.0) < 1e-9
    assert chances_b["black"] > chances_b["white"]


def test_temperature_scaling_and_fit():
    # Overconfident distribution: true frequency is 0.6, model says 0.9.
    probs_list = [{"a": 0.9, "b": 0.1} for _ in range(60)] + [{"a": 0.9, "b": 0.1} for _ in range(40)]
    played_list = ["a"] * 60 + ["b"] * 40

    before = compute_position_metrics(probs_list, played_list)
    temp, nll_after = fit_temperature(probs_list, played_list)
    assert temp > 1.5  # Needs softening
    assert nll_after < before["log_loss"]

    scaled = [apply_temperature(p, temp) for p in probs_list]
    assert abs(sum(scaled[0].values()) - 1.0) < 1e-9
    assert abs(scaled[0]["a"] - 0.6) < 0.02

    with pytest.raises(ValueError):
        apply_temperature({"a": 1.0}, 0.0)


def test_reliability_and_sequence_metrics():
    probs_list = [{"a": 0.8, "b": 0.15, "c": 0.05} for _ in range(4)]
    played_list = ["a", "a", "b", "a"]

    rel = compute_reliability_bins(probs_list, played_list)
    assert rel["total_legal_moves"] == 12
    assert rel["below_20"]["count"] == 8  # b and c across 4 positions
    assert math.isclose(rel["below_20"]["obs_freq"], 1.0 / 8.0, rel_tol=1e-9)

    # Two sequences of length 4 where target is always "a"
    seq1 = [(probs_list[i], "a", "a") for i in range(4)]
    seq2 = [(probs_list[i], "b" if i == 2 else "a", "a") for i in range(4)]
    seq_res = compute_sequence_calibration([seq1, seq2], lengths=(2, 3, 4))
    assert seq_res[2]["obs_freq"] == 1.0
    assert seq_res[3]["obs_freq"] == 0.5
    assert seq_res[4]["obs_freq"] == 0.5
    assert math.isclose(seq_res[2]["mean_pred"], 0.64, rel_tol=1e-9)
