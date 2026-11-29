#!/usr/bin/env python3
"""Report the paired Nov precision gate and verify the release ONNX contract."""

import argparse
import json
from pathlib import Path

import onnx

from evaluate_23m import eval_onnx, load_jsonl_by_id, summarize


def contract(path):
    graph = onnx.load(path).graph
    return [
        [(value.name, value.type.SerializeToString()) for value in values]
        for values in (graph.input, graph.output)
    ]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--positions", required=True, type=Path)
    parser.add_argument("--site-model", required=True, type=Path)
    parser.add_argument(
        "--candidate", action="append", nargs=3, required=True, metavar=("LABEL", "ONNX", "PREDICTIONS"),
        help="Repeat for fp32 and each quantized candidate",
    )
    args = parser.parse_args()

    positions = eval_onnx.load_positions(args.positions)
    predictions = {
        label: load_jsonl_by_id(Path(preds)) for label, _, preds in args.candidate
    }
    result = summarize("nov2026", positions, predictions, baseline="fp32")["overall"]
    site_contract = contract(args.site_model)
    print(json.dumps(result, indent=2))
    for label, path, _ in args.candidate:
        model = Path(path)
        print(json.dumps({
            "label": label, "bytes": model.stat().st_size,
            "matches_site_contract": contract(model) == site_contract,
        }))


if __name__ == "__main__":
    main()
