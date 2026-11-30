#!/usr/bin/env python3
"""Build the versioned offline opponent-prep table."""

import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
from contextlib import ExitStack, contextmanager
import fcntl
import gzip
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
from threading import Lock, local
from time import monotonic
import zlib

import chess
import chess.engine
import numpy as np
import onnxruntime as ort

from book import merge_path_graph, read_book, select_paths

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts/maia"))
from calibrate import HISTORY, board_channels, encode_history, move_index, verify_encoder

BANDS = {"base": (1200, 1400, 1600), "ft": (1800, 2000, 2200, 2400, 2600)}
MULTIPV = 5
HASH_MB = 16


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def json_line(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False).encode() + b"\n"


@contextmanager
def atomic_output(path, compressed=False):
    temporary = path.with_name(path.name + ".tmp")
    try:
        with temporary.open("wb") as stream:
            if compressed:
                with gzip.GzipFile(filename="", mode="wb", fileobj=stream, mtime=0) as zipped:
                    yield zipped
            else:
                yield stream
        temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)


def sample(items, count):
    return [items[i * len(items) // count] for i in range(count)]


def replay(path):
    board = chess.Board()
    first = max(0, len(path) + 1 - HISTORY)
    history = [board_channels(board)] if first == 0 else []
    for ply, uci in enumerate(path, 1):
        board.push(chess.Move.from_uci(uci))
        if ply >= first:
            history.append(board_channels(board))
    return board, history


def log_softmax(values):
    shifted = values.astype(np.float64) - np.max(values, axis=-1, keepdims=True)
    return shifted - np.log(np.exp(shifted).sum(axis=-1, keepdims=True))


def maia_record(ucis, log_policy, log_value):
    probabilities = np.exp(log_policy)
    ranked = sorted(zip(ucis, probabilities), key=lambda move: (-move[1], move[0]))
    policy = []
    coverage = 0.0
    for uci, probability in ranked[:12]:
        policy.append([uci, round(float(probability), 8)])
        coverage += probability
        if coverage >= 0.95:
            break
    return {
        "policy": policy,
        "coverage": round(float(coverage), 8),
        # ONNX labels are loss/draw/win. The table uses win/draw/loss throughout.
        "wdl": [round(float(p), 8) for p in np.exp(log_value[::-1])],
    }


class Maia:
    def __init__(self, models):
        options = ort.SessionOptions()
        options.intra_op_num_threads = 1
        options.inter_op_num_threads = 1
        self.sessions = {
            name: ort.InferenceSession(str(path), options, providers=["CPUExecutionProvider"])
            for name, path in models.items()
        }

    def predict(self, board, history, matchups=None):
        legal = sorted(board.legal_moves, key=lambda move: move.uci())
        ucis = [move.uci() for move in legal]
        indices = [move_index(move, board.turn) for move in legal]
        tokens = encode_history(history).astype(np.float32)
        results = {}
        if matchups is None:
            matchups = {
                name: {band: (band, band) for band in BANDS[name]} for name in self.sessions
            }
        for name, pairs in matchups.items():
            own, other = np.array(list(pairs.values()), dtype=np.int64).T
            policy, value = self.sessions[name].run(
                ["move_logits", "value_logits"],
                {"tokens": np.repeat(tokens[None], len(pairs), axis=0),
                 "self_elo": own, "oppo_elo": other},
            )
            for band, log_policy, log_value in zip(
                pairs, log_softmax(policy[:, indices]), log_softmax(value)
            ):
                results[band] = (log_policy, log_value)
        return ucis, results


def history_check(models, positions):
    maia = Maia(models)
    scores = {band: [0, 0.0] for bands in BANDS.values() for band in bands}
    for _, path in positions:
        board, history = replay(path)
        _, full = maia.predict(board, history)
        _, single = maia.predict(board, history[-1:])
        for band, (log_path, _) in full.items():
            log_fen, _ = single[band]
            scores[band][0] += int(np.argmax(log_path) == np.argmax(log_fen))
            scores[band][1] += float(np.dot(np.exp(log_path), log_path - log_fen))
    comparisons = len(positions) * len(scores)
    return {
        "positions": len(positions),
        "top1_agreement": sum(hits for hits, _ in scores.values()) / comparisons,
        "mean_kl_path_to_fen": sum(kl for _, kl in scores.values()) / comparisons,
        "per_band": {
            band: {"top1_agreement": hits / len(positions), "mean_kl_path_to_fen": kl / len(positions)}
            for band, (hits, kl) in scores.items()
        },
    }


def stockfish_lines(engine, board, depth, root_moves=None):
    # A new game ID makes python-chess send ucinewgame, clearing Stockfish's
    # transposition table and search heuristics before each position.
    lines = engine.analyse(board, chess.engine.Limit(depth=depth), multipv=MULTIPV,
                           game=object(), root_moves=root_moves)
    records = []
    for line in lines:
        score = line["score"].pov(board.turn)
        wdl = line["wdl"].pov(board.turn)
        records.append({
            "uci": line["pv"][0].uci(),
            "score": {"mate": score.mate()} if score.is_mate() else {"cp": score.score()},
            "wdl": [wdl.wins, wdl.draws, wdl.losses],
        })
    return records


def build_table(args, models, header, positions):
    args.output.parent.mkdir(parents=True, exist_ok=True)
    work = args.output.with_name(args.output.name + ".chunks")
    work.mkdir(exist_ok=True)
    with (work / "lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        return build_locked(args, models, header, positions, work)


def build_locked(args, models, header, positions, work):
    header_bytes = json_line(header)
    fingerprint = hashlib.sha256(header_bytes + str(args.chunk_size).encode()).hexdigest()
    chunks = []
    for start in range(0, len(positions), args.chunk_size):
        target = work / f"{fingerprint}-{start:06d}.jsonl"
        chunks.append((target, positions[start:start + args.chunk_size]))
    pending = [(path, rows) for path, rows in chunks if not path.exists()]
    done = len(positions) - sum(len(rows) for _, rows in pending)
    print(f"Selected {len(positions)} positions, resuming with {done} already complete", flush=True)

    started = monotonic()
    state = local()
    engine_lock = Lock()
    with ExitStack() as engines:
        def init_worker():
            engine = chess.engine.SimpleEngine.popen_uci(str(args.stockfish))
            with engine_lock:
                state.engine = engines.enter_context(engine)
            state.engine.configure({"Threads": 1, "Hash": HASH_MB, "UCI_ShowWDL": True})
            state.maia = Maia(models)

        def write_chunk(target, rows):
            with atomic_output(target) as stream:
                for key, path in rows:
                    board, history = replay(path)
                    lines = stockfish_lines(state.engine, board, args.depth)
                    ucis, predictions = state.maia.predict(board, history)
                    stream.write(json_line({
                        "key": f"{key:016x}",
                        "stockfish": lines,
                        "maia": {band: maia_record(ucis, *prediction) for band, prediction in predictions.items()},
                    }))
            return len(rows)

        if pending:
            with ThreadPoolExecutor(max_workers=args.workers, initializer=init_worker) as executor:
                jobs = [executor.submit(write_chunk, path, rows) for path, rows in pending]
                try:
                    for job in as_completed(jobs):
                        done += job.result()
                        print(f"Progress {done}/{len(positions)}", flush=True)
                finally:
                    for job in jobs:
                        job.cancel()

    print(f"Inference and checkpointing: {monotonic() - started:.2f}s", flush=True)

    with atomic_output(args.output, compressed=True) as stream:
        stream.write(header_bytes)
        for path, _ in chunks:
            with path.open("rb") as chunk:
                shutil.copyfileobj(chunk, stream)


def positive(value):
    number = int(value)
    if number <= 0:
        raise argparse.ArgumentTypeError("must be positive")
    return number


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--book", required=True, type=Path)
    parser.add_argument("--theory-book", type=Path, help="deployed theory book for supplementary paths")
    parser.add_argument("--allow-unreachable", action="store_true", help="explicitly permit a partial full run")
    parser.add_argument("--base-model", required=True, type=Path)
    parser.add_argument("--ft-model", required=True, type=Path)
    parser.add_argument("--stockfish", type=Path)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--depth", type=positive, default=20)
    parser.add_argument("--workers", type=positive, default=1)
    parser.add_argument("--chunk-size", type=positive, default=32)
    parser.add_argument("--limit", type=positive)
    parser.add_argument("--history-check", type=positive)
    args = parser.parse_args()
    if args.history_check and any(value is not None for value in (args.output, args.stockfish, args.limit)):
        parser.error("--history-check is a standalone mode")
    if not args.history_check and (args.output is None or args.stockfish is None):
        parser.error("table generation requires --stockfish and --output")

    started = monotonic()
    models = {"base": args.base_model, "ft": args.ft_model}
    verify_encoder()
    max_ply, positions = read_book(args.book)
    paths = select_paths(positions, max_ply)
    fallback = 0
    if args.theory_book and len(positions) != len(paths):
        theory_max_ply, theory = read_book(args.theory_book, theory=True)
        if theory_max_ply != max_ply:
            parser.error("counts and theory books have different max ply")
        combined = select_paths(merge_path_graph(positions, theory), max_ply)
        recovered = {key: combined[key] for key in positions.keys() - paths.keys() if key in combined}
        fallback = len(recovered)
        paths.update(recovered)
        print(f"Theory recovered {fallback} counts paths from {len(theory)} theory keys", flush=True)
    missing = len(positions) - len(paths)
    print(f"Book: {len(positions)} keys, max ply {max_ply}, {missing} unreachable", flush=True)
    if missing and not (args.limit or args.history_check or args.allow_unreachable):
        parser.error("some counts keys lack a book path; provide --theory-book or allow partial output with --allow-unreachable")

    rows = sorted(paths.items())
    if args.history_check:
        if len(rows) < args.history_check:
            parser.error("--history-check exceeds the reachable book size")
        print(json_line(history_check(models, sample(rows, args.history_check))).decode().strip())
    else:
        if args.limit:
            rows = sample(rows, min(args.limit, len(rows)))
        manifest = (ROOT / "src/chess/opening-book-manifest.ts").read_text()
        counts_file = re.search(r'"countsFile": "([^"]+)"', manifest)[1]
        if args.book.name != counts_file:
            parser.error(f"expected the deployed counts filename {counts_file}")
        with chess.engine.SimpleEngine.popen_uci(str(args.stockfish)) as engine:
            stockfish_version = engine.id["name"]
        header = {
            "format": "opening-prep-v1",
            "book": {
                "file": counts_file, "sha256": digest(args.book), "max_ply": max_ply,
                "manifest_version": int(re.search(r'"version": (\d+)', manifest)[1]),
                "keys": len(positions), "unreachable": missing, "theory_paths": fallback,
                "theory_sha256": digest(args.theory_book) if args.theory_book else None,
            },
            "records": len(rows),
            "stockfish": {
                "version": stockfish_version, "sha256": digest(args.stockfish),
                "depth": args.depth, "multipv": MULTIPV, "hash_mb": HASH_MB, "threads": 1,
            },
            "maia": {name: {"sha256": digest(path), "bands": BANDS[name]} for name, path in models.items()},
            "runtime": {
                "python": sys.version.split()[0], "chess": chess.__version__, "numpy": np.__version__,
                "onnxruntime": ort.__version__, "zlib": zlib.ZLIB_RUNTIME_VERSION,
            },
            "script_commit": subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip(),
        }
        build_table(args, models, header, rows)
        print(f"Wrote {args.output} ({args.output.stat().st_size} bytes)")
    print(f"Elapsed {monotonic() - started:.2f}s", flush=True)


if __name__ == "__main__":
    main()
