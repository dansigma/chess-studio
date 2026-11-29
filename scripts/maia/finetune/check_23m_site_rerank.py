#!/usr/bin/env python3
"""Score Nov feature caches using the site JSON and JavaScript re-ranker."""

import argparse
import json
from pathlib import Path
import subprocess
import sys

RERANK_DIR = Path(__file__).resolve().parents[1] / "rerank_v2"
sys.path.insert(0, str(RERANK_DIR))

from features import FEATURE_NAMES, load_dataset
from rerank_math import MIN_PROB


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--weights", required=True, type=Path)
    parser.add_argument("--maia", required=True, type=Path)
    parser.add_argument("--stockfish", required=True, type=Path)
    args = parser.parse_args()
    weights = json.loads(args.weights.read_text())
    if weights["type"] != "mlp" or weights["features"] != FEATURE_NAMES:
        raise ValueError("Unexpected exported MLP feature order")

    positions = load_dataset(args.maia, args.stockfish)
    js = """
        import { readFileSync } from "node:fs";
        import { rerankV2Probs } from "./rerank_v2.mjs";
        const { weights, inputs } = JSON.parse(readFileSync(0, "utf8"));
        console.log(JSON.stringify(inputs.map(input => rerankV2Probs(weights, ...input))));
    """
    inputs = [
        [p.cand_features.tolist(), p.cand_log_p.tolist(), p.other_mass] for p in positions
    ]
    result = subprocess.run(
        ["node", "--input-type=module", "-e", js], cwd=RERANK_DIR,
        input=json.dumps({"weights": weights, "inputs": inputs}),
        capture_output=True, text=True, check=True,
    )

    hits = 0
    for p, scores in zip(positions, json.loads(result.stdout), strict=True):
        probabilities = dict(zip(p.candidates, scores["candProbs"], strict=True))
        scale = scores["otherProb"] / max(p.other_mass, MIN_PROB)
        for move, prob in p.all_maia_moves:
            if move not in probabilities:
                probabilities[move] = prob * scale
        hits += max(probabilities, key=probabilities.__getitem__) == p.played_uci
    print(json.dumps({"n": len(positions), "hits": hits, "top1": hits / len(positions)}))


if __name__ == "__main__":
    main()
