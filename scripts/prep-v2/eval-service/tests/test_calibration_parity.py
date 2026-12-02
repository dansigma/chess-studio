"""Parity tests comparing Python calibration and rerank-v2 against TypeScript output."""

from __future__ import annotations

import json
from pathlib import Path

import chess
import pytest

from eval_service.calibration import calibrate_chances, combined_chances
from eval_service.rerank_v2 import RerankV2Weights, SfScore, rerank_legal_moves

FIXTURE_PATH = Path(__file__).parent / "fixtures/calibration_parity.json"
WEIGHTS_CANDIDATES = (
    Path(__file__).resolve().parents[1] / "models/rerank-v2-23mft-mlp-v1.json",
    Path("/home/danilo/data/maia/rerank_v2/rerank_v2_23mft_mlp_weights.json"),
)


def _find_weights() -> Path | None:
    for p in WEIGHTS_CANDIDATES:
        if p.exists():
            return p
    return None


def test_classical_and_combined_calibration_parity() -> None:
    data = json.loads(FIXTURE_PATH.read_text(encoding="utf-8"))
    cases = data["calibrationCases"]
    assert len(cases) == 648

    for case in cases:
        if case["kind"] == "classical":
            got = calibrate_chances(case["raw"], case["fen"], case["elo"])
        else:
            got = combined_chances(case["raw"], case["cpWhite"], case["fen"], case["elo"])
        exp = case["expected"]
        assert abs(got["white"] - exp["white"]) < 1e-12
        assert abs(got["draw"] - exp["draw"]) < 1e-12
        assert abs(got["black"] - exp["black"]) < 1e-12
        assert abs((got["white"] + got["draw"] + got["black"]) - 1.0) < 1e-12


def test_rerank_v2_parity_with_typescript() -> None:
    weights_path = _find_weights()
    if weights_path is None:
        pytest.skip("rerank-v2 weights JSON not present on this host")

    data = json.loads(FIXTURE_PATH.read_text(encoding="utf-8"))
    rc = data["rerankCase"]
    weights = RerankV2Weights.from_json(weights_path)
    board = chess.Board(rc["fen"])

    raw_map = {m["uci"]: m["prob"] for m in rc["policy"]}
    legal_ucis = sorted(m.uci() for m in board.legal_moves)
    # Build full legal move distribution matching policy for top-6 and tiny mass for others.
    remaining = [u for u in legal_ucis if u not in raw_map]
    # Note: in the TS fixture, policy has 6 moves summing to 1.0, so otherMass = MIN_PROB.
    raw_moves = [(m["uci"], float(m["prob"])) for m in rc["policy"]] + [(u, 0.0) for u in remaining]

    sf = rc["sf"]
    scores_d4 = {u: SfScore(v["kind"], v["value"]) for u, v in sf["scoresD4"].items()}
    scores_d6 = {u: SfScore(v["kind"], v["value"]) for u, v in sf["scoresD6"].items()}
    scores_d10 = {u: SfScore(v["kind"], v["value"]) for u, v in sf["scoresD10"].items()}

    reranked = dict(
        rerank_legal_moves(
            board=board,
            raw_moves=raw_moves,
            maia_raw_chances=rc["chances"],
            elo=rc["band"],
            previous_uci=None,
            sf_best=sf["best"],
            sf_best_d4=sf["bestD4"],
            sf_best_d6=sf["bestD6"],
            scores_d4=scores_d4,
            scores_d6=scores_d6,
            scores_d10=scores_d10,
            weights=weights,
        )
    )

    assert set(reranked.keys()) == set(legal_ucis)
    assert abs(sum(reranked.values()) - 1.0) < 1e-12
    for uci, expected_p in zip(rc["candidates"], rc["candProbs"]):
        assert abs(reranked[uci] - expected_p) < 1e-6
