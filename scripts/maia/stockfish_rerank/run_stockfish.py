#!/usr/bin/env python3
"""Evaluate Maia's top-5 candidate moves with Stockfish (Lite WASM or native) and cache as resumable JSONL."""

from __future__ import annotations

import argparse
import json
import os
import random
import re
import shutil
import subprocess
import time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[3]
SF_WORKER = Path(__file__).resolve().parent / "sf_worker.cjs"
LITE_JS = REPO_ROOT / "public/engine/stockfish.js"
LITE_WASM = REPO_ROOT / "public/engine/stockfish.wasm"
NATIVE_SF = Path("/home/danilo/data/stockfish/stockfish-19")

_SCORE_RE = re.compile(r"\bscore\s+(cp|mate)\s+(-?\d+)")
_PV_RE = re.compile(r"\bpv\s+([a-h][1-8][a-h][1-8][qrbn]?)")
_DEPTH_RE = re.compile(r"\bdepth\s+(\d+)")
_NODES_RE = re.compile(r"\bnodes\s+(\d+)")


class UCIEngine:
    def __init__(self, engine_kind: str = "lite", hash_mb: int = 16) -> None:
        if engine_kind == "lite":
            node_bin = shutil.which("node") or "/home/danilo/.nvm/versions/node/v22.23.3/bin/node"
            cmd = [node_bin, str(SF_WORKER), str(LITE_JS), str(LITE_WASM)]
        elif engine_kind == "native":
            cmd = [str(NATIVE_SF)]
        else:
            raise ValueError(f"Unknown engine_kind: {engine_kind!r}")

        self.proc = subprocess.Popen(
            cmd,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            bufsize=1,
        )
        self._send("uci")
        self._wait_for("uciok")
        if engine_kind == "native":
            self._send("setoption name Threads value 1")
        self._send(f"setoption name Hash value {hash_mb}")
        self._send("setoption name MultiPV value 5")
        self._send("isready")
        self._wait_for("readyok")

    def _send(self, cmd: str) -> None:
        assert self.proc.stdin is not None
        self.proc.stdin.write(cmd + "\n")
        self.proc.stdin.flush()

    def _wait_for(self, prefix: str) -> list[str]:
        assert self.proc.stdout is not None
        lines: list[str] = []
        while True:
            line = self.proc.stdout.readline()
            if not line:
                raise RuntimeError(f"Engine exited unexpectedly while waiting for {prefix}")
            s = line.strip()
            lines.append(s)
            if s.startswith(prefix):
                return lines

    def eval_candidates(
        self,
        fen: str,
        candidates: list[str],
        depth: int | None = None,
        nodes: int | None = None,
    ) -> tuple[dict[str, list], float, int]:
        if (depth is None) == (nodes is None):
            raise ValueError("Specify exactly one of depth or nodes")
        if not candidates:
            return {}, 0.0, 0

        t0 = time.monotonic()
        self._send(f"position fen {fen}")
        go_limit = f"depth {depth}" if depth is not None else f"nodes {nodes}"
        self._send(f"go {go_limit} searchmoves " + " ".join(candidates))
        lines = self._wait_for("bestmove")

        scores: dict[str, list] = {}
        best_depth_seen: dict[str, int] = {}
        total_nodes = 0

        for line in lines:
            if not line.startswith("info "):
                continue
            nm = _NODES_RE.search(line)
            if nm:
                total_nodes = max(total_nodes, int(nm.group(1)))
            sm = _SCORE_RE.search(line)
            pm = _PV_RE.search(line)
            dm = _DEPTH_RE.search(line)
            if not (sm and pm):
                continue
            move = pm.group(1)
            if move not in candidates:
                continue
            d_val = int(dm.group(1)) if dm else 0
            # Skip bound-only lines if we already have an exact score at this depth
            is_bound = "lowerbound" in line or "upperbound" in line
            prev_d = best_depth_seen.get(move, -1)
            if d_val > prev_d or (d_val == prev_d and not is_bound):
                best_depth_seen[move] = d_val
                scores[move] = [sm.group(1), int(sm.group(2))]

        # Fallback for any candidate omitted from MultiPV output
        missing = [m for m in candidates if m not in scores]
        for m in missing:
            self._send(f"go {go_limit} searchmoves {m}")
            sub_lines = self._wait_for("bestmove")
            for line in sub_lines:
                if not line.startswith("info "):
                    continue
                sm = _SCORE_RE.search(line)
                pm = _PV_RE.search(line)
                if sm and pm and pm.group(1) == m:
                    scores[m] = [sm.group(1), int(sm.group(2))]

        elapsed = time.monotonic() - t0
        return scores, elapsed, total_nodes

    def close(self) -> None:
        try:
            self._send("quit")
            self.proc.wait(timeout=5)
        except Exception:
            self.proc.kill()


_WORKER_ENGINE: UCIEngine | None = None
_WORKER_DEPTH: int | None = None
_WORKER_NODES: int | None = None


def _init_worker(engine_kind: str, hash_mb: int, depth: int | None, nodes: int | None) -> None:
    global _WORKER_ENGINE, _WORKER_DEPTH, _WORKER_NODES
    _WORKER_ENGINE = UCIEngine(engine_kind=engine_kind, hash_mb=hash_mb)
    _WORKER_DEPTH = depth
    _WORKER_NODES = nodes


def _eval_one(task: tuple[str, str, list[str]]) -> dict:
    assert _WORKER_ENGINE is not None
    pos_id, fen, candidates = task
    scores, elapsed, total_nodes = _WORKER_ENGINE.eval_candidates(
        fen=fen,
        candidates=candidates,
        depth=_WORKER_DEPTH,
        nodes=_WORKER_NODES,
    )
    return {
        "id": pos_id,
        "scores": scores,
        "elapsed_s": round(elapsed, 4),
        "nodes": total_nodes,
    }


def load_done_ids(path: Path) -> set[str]:
    done: set[str] = set()
    if not path.exists():
        return done
    with path.open("r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            try:
                done.add(json.loads(line)["id"])
            except Exception:
                continue
    return done


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--maia-cache", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--engine", choices=("lite", "native"), default="lite")
    parser.add_argument("--depth", type=int, default=None)
    parser.add_argument("--nodes", type=int, default=None)
    parser.add_argument("--top-k", type=int, default=5)
    parser.add_argument("--hash-mb", type=int, default=16)
    parser.add_argument("--workers", type=int, default=min(8, os.cpu_count() or 4))
    parser.add_argument("--limit", type=int, default=None)
    parser.add_argument("--shuffle-seed", type=int, default=None)
    args = parser.parse_args()

    if (args.depth is None) == (args.nodes is None):
        raise SystemExit("Provide exactly one of --depth or --nodes")

    rows = [
        json.loads(line)
        for line in args.maia_cache.read_text(encoding="utf-8").splitlines()
        if line.strip()
    ]
    if args.shuffle_seed is not None:
        random.Random(args.shuffle_seed).shuffle(rows)
    if args.limit is not None:
        rows = rows[: args.limit]

    done_ids = load_done_ids(args.out)
    pending = [
        (r["id"], r["fen"], [m[0] for m in r["top_moves"][: args.top_k]])
        for r in rows
        if r["id"] not in done_ids
    ]
    print(
        f"[{args.out.name}] total={len(rows)} cached={len(done_ids)} pending={len(pending)} "
        f"engine={args.engine} depth={args.depth} nodes={args.nodes} workers={args.workers}",
        flush=True,
    )
    if not pending:
        return

    args.out.parent.mkdir(parents=True, exist_ok=True)
    t_start = time.monotonic()
    written = 0

    with args.out.open("a", encoding="utf-8") as out_f:
        if args.workers <= 1:
            _init_worker(args.engine, args.hash_mb, args.depth, args.nodes)
            try:
                for task in pending:
                    res = _eval_one(task)
                    out_f.write(json.dumps(res) + "\n")
                    written += 1
                    if written % 50 == 0 or written == len(pending):
                        out_f.flush()
                        dt = time.monotonic() - t_start
                        rate = written / max(dt, 1e-6)
                        eta = (len(pending) - written) / max(rate, 1e-6)
                        print(
                            f"  {written}/{len(pending)} ({rate:.2f} pos/s, ETA {eta:.0f}s)",
                            flush=True,
                        )
            finally:
                if _WORKER_ENGINE is not None:
                    _WORKER_ENGINE.close()
        else:
            with ProcessPoolExecutor(
                max_workers=args.workers,
                initializer=_init_worker,
                initargs=(args.engine, args.hash_mb, args.depth, args.nodes),
            ) as ex:
                for res in ex.map(_eval_one, pending, chunksize=8):
                    out_f.write(json.dumps(res) + "\n")
                    written += 1
                    if written % 100 == 0 or written == len(pending):
                        out_f.flush()
                        dt = time.monotonic() - t_start
                        rate = written / max(dt, 1e-6)
                        eta = (len(pending) - written) / max(rate, 1e-6)
                        print(
                            f"  {written}/{len(pending)} ({rate:.2f} pos/s, ETA {eta:.0f}s)",
                            flush=True,
                        )


if __name__ == "__main__":
    main()
