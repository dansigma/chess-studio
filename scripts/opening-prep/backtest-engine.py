#!/usr/bin/env python3
"""Evaluate position-only jobs on the machine with Stockfish and Maia."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
import fcntl
import hashlib
from itertools import batched
import json
from pathlib import Path
from threading import Lock, local

import chess.engine

from backtest import BANDS, key_of
from precompute import (
    HASH_MB, MULTIPV, Maia, atomic_output, digest, json_line, maia_record,
    positive, replay, stockfish_lines, verify_encoder,
)


def evaluate(job, engine, maia):
    board, history = replay(job["path"])
    if key_of(board) != job["key"]:
        raise ValueError(f"Path does not match {job['key']}")
    result = {"key": job["key"]}
    lines = job["stockfish"]
    if lines is None:
        lines = stockfish_lines(engine, board, 18)
        result["stockfish"] = lines
    if job["risk"]:
        # MultiPV 5 estimates the unrestricted top five. Complete the legal
        # support in deterministic batches, each at the same depth.
        known = {line["uci"] for line in lines}
        remaining = sorted(move.uci() for move in board.legal_moves if move.uci() not in known)
        result["extra"] = [
            line for batch in batched(remaining, MULTIPV)
            for line in stockfish_lines(engine, board, 18, [chess.Move.from_uci(move) for move in batch])
        ]
    pairs = {}
    if job["stockfish"] is None:
        pairs.update({str(band): (band, band) for band in BANDS})
    for own, other in job["pairs"]:
        pairs[f"{own}/{own}"] = (own, own)
        pairs[f"{own}/{other}"] = (own, other)
    if pairs:
        ucis, predictions = maia.predict(board, history, {"ft": pairs})
        result["maia"] = {name: maia_record(ucis, *prediction) for name, prediction in predictions.items()}
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jobs", type=Path, required=True)
    parser.add_argument("--ft", type=Path, required=True)
    parser.add_argument("--stockfish", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--workers", type=positive, default=1)
    args = parser.parse_args()
    jobs = json.loads(args.jobs.read_text())
    verify_encoder()
    if digest(args.ft) != jobs["ft"] or digest(args.stockfish) != jobs["stockfish"]:
        raise ValueError("Engine and model hashes must match the precompute table")

    work = args.output.with_name(args.output.name + ".cache")
    work.mkdir(parents=True, exist_ok=True)
    fingerprint = hashlib.sha256()
    for path in (Path(__file__), Path(__file__).with_name("precompute.py")):
        fingerprint.update(path.read_bytes())
    fingerprint.update(json_line({name: jobs[name] for name in ("stockfish", "ft")}))
    state = local()
    lock = Lock()
    with (work / "lock").open("a") as exclusive, ExitStack() as stack:
        fcntl.flock(exclusive, fcntl.LOCK_EX | fcntl.LOCK_NB)

        def solve(job):
            cache_key = fingerprint.copy()
            cache_key.update(json_line(job))
            path = work / f"{cache_key.hexdigest()}.json"
            if not path.exists():
                if not hasattr(state, "engine"):
                    engine = chess.engine.SimpleEngine.popen_uci(str(args.stockfish), timeout=180)
                    with lock:
                        state.engine = stack.enter_context(engine)
                    engine.configure({"Threads": 1, "Hash": HASH_MB, "UCI_ShowWDL": True})
                    state.maia = Maia({"ft": args.ft})
                with atomic_output(path) as stream:
                    stream.write(json_line(evaluate(job, state.engine, state.maia)))
            return path

        # Expensive jobs go first to reduce the tail, and cache entries are
        # committed as soon as each worker finishes them.
        positions = sorted(jobs["positions"], key=lambda job: (job["risk"], len(job["path"])), reverse=True)
        with ThreadPoolExecutor(max_workers=args.workers) as pool, atomic_output(args.output) as output:
            output.write(json_line({"jobs_sha256": digest(args.jobs)}))
            for completed, path in enumerate(pool.map(solve, positions), 1):
                output.write(path.read_bytes())
                if completed % 25 == 0 or completed == len(positions):
                    print(f"{completed}/{len(positions)} jobs written", flush=True)


if __name__ == "__main__":
    main()
