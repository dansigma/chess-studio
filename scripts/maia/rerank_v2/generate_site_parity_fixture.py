#!/usr/bin/env python3
"""Replay 50 Nov positions with the release ONNX, lite Stockfish and Python MLP."""

import argparse
import json
from pathlib import Path
import random
from tempfile import TemporaryDirectory

import numpy as np

from features import FEATURE_NAMES, REPO_ROOT, extract_position_features
from models import MLPReranker
from run_maia_v2 import run_maia_v2_on_positions
from run_stockfish_v2 import UCIEngineV2


def read_rows(path):
    with path.open() as source:
        return {row["id"]: row for row in map(json.loads, source)}


def scores(raw):
    return {uci: {"kind": kind, "value": value} for uci, (kind, value) in raw.items()}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, default=Path("/home/danilo/data/maia"))
    parser.add_argument("--out", type=Path, default=REPO_ROOT / "src/engine/maia/fixtures/rerank-v2.json")
    args = parser.parse_args()

    work = args.data / "rerank_v2"
    site = args.data / "23m-ft/site"
    nov = read_rows(args.data / "humanfish-nov2026/positions.jsonl")
    cache = read_rows(work / "sf_23mft_int8_nov2026_v2.jsonl")
    sampled = random.Random(1545).sample(sorted(cache.keys() & nov.keys()), 50)
    positions = [nov[position_id] for position_id in sampled]
    # Replay with the selected site band as both Elo inputs.
    for pos in positions:
        elo = pos["white_elo"] if pos["side_to_move"] == "white" else pos["black_elo"]
        pos["band"] = max(1800, min(2600, ((elo + 100) // 200) * 200))
    with TemporaryDirectory() as directory:
        policy_path = Path(directory) / "maia.jsonl"
        run_maia_v2_on_positions(
            site / "maia3-23m-ft-int8-v1.onnx", positions, policy_path,
            use_band_elo=True, classical_table={}, raw_fide=True, batch_size=1,
        )
        maia = read_rows(policy_path)

    weights = json.loads((site / "rerank-v2-23mft-mlp-v1.json").read_text())
    assert weights["type"] == "mlp" and weights["features"] == FEATURE_NAMES
    model = MLPReranker(
        **{name: np.asarray(weights[name]) for name in ("W1", "W2", "W3", "b1", "b2", "mean", "std")},
        b3=weights["b3"], feature_indices=list(range(len(FEATURE_NAMES))), hidden=64, l2=0,
    )

    engine = UCIEngineV2("lite")
    cases = []
    try:
        for pos in positions:
            row = maia[pos["id"]]
            top5 = [uci for uci, _ in row["top_moves"][:5]]
            sf = cache[pos["id"]]
            if sf["candidates"] != list(dict.fromkeys(top5 + [sf["sf_best"]])):
                sf = engine.eval_position(row["fen"], top5)
            extracted = extract_position_features(row, sf)
            probs = model.predict_probs([extracted])[0].tolist()
            loss, draw, win = row["value_wdl"]
            white, black = (win, loss) if pos["side_to_move"] == "white" else (loss, win)
            cases.append({
                "id": row["id"], "fen": row["fen"], "band": row["band"], "previousUci": row["prev_move_uci"],
                "policy": [{"uci": uci, "prob": prob} for uci, prob in row["legal_probs"].items()],
                "chances": {"white": white, "draw": draw, "black": black},
                "sf": {
                    "best": sf["sf_best"],
                    **{f"bestD{d}": sf[f"sf_best_d{d}"] for d in (4, 6) if sf[f"sf_best_d{d}"]},
                    **{f"scoresD{d}": scores(sf[f"scores_d{d}"]) for d in (4, 6, 10)},
                },
                "candidates": extracted.candidates, "features": extracted.cand_features.tolist(),
                "otherMass": extracted.other_mass, "candProbs": probs[:-1], "otherProb": probs[-1],
            })
    finally:
        engine.close()

    with args.out.open("w") as output:
        output.write('{"weights":' + json.dumps(weights, separators=(",", ":")) + ',"positions":[\n')
        output.write(",\n".join(json.dumps(case, separators=(",", ":")) for case in cases))
        output.write("\n]}\n")


if __name__ == "__main__":
    main()
