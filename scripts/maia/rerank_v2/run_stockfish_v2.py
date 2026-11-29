#!/usr/bin/env python3
"""Run unconstrained depth-10 Stockfish + candidate MultiPV search (recording d4, d6, d10)."""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[3]
SF_WORKER = REPO_ROOT / "scripts/maia/stockfish_rerank/sf_worker.mjs"
LITE_JS = REPO_ROOT / "public/engine/stockfish.js"
LITE_WASM = REPO_ROOT / "public/engine/stockfish.wasm"
NATIVE_SF = Path("/home/danilo/data/stockfish/stockfish-19")

_SCORE_RE = re.compile(r"\bscore\s+(cp|mate)\s+(-?\d+)")
_PV_RE = re.compile(r"\bpv\s+([a-h][1-8][a-h][1-8][qrbn]?)")
_DEPTH_RE = re.compile(r"\bdepth\s+(\d+)")
_NODES_RE = re.compile(r"\bnodes\s+(\d+)")
_BESTMOVE_RE = re.compile(r"^bestmove\s+([a-h][1-8][a-h][1-8][qrbn]?)")


def _parse_info_scores(
    lines: list[str],
    candidates: set[str],
) -> tuple[dict[str, list], dict[str, list], dict[str, list], int]:
    """Extract d4, d6, and highest-depth (d10) scores from UCI info lines."""
    scores_d4: dict[str, list] = {}
    exact_d4: set[str] = set()
    scores_d6: dict[str, list] = {}
    exact_d6: set[str] = set()
    scores_d10: dict[str, list] = {}
    best_depth_seen: dict[str, int] = {}
    exact_d10: set[str] = set()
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
        is_bound = "lowerbound" in line or "upperbound" in line
        score = [sm.group(1), int(sm.group(2))]

        if d_val == 4 and (move not in scores_d4 or (not is_bound and move not in exact_d4)):
            scores_d4[move] = score
            if not is_bound:
                exact_d4.add(move)
        if d_val == 6 and (move not in scores_d6 or (not is_bound and move not in exact_d6)):
            scores_d6[move] = score
            if not is_bound:
                exact_d6.add(move)

        prev_d = best_depth_seen.get(move, -1)
        if d_val > prev_d or (d_val == prev_d and not is_bound and move not in exact_d10):
            best_depth_seen[move] = d_val
            scores_d10[move] = score
            if not is_bound:
                exact_d10.add(move)
            else:
                exact_d10.discard(move)

    return scores_d4, scores_d6, scores_d10, total_nodes


class UCIEngineV2:
    def __init__(self, engine_kind: str = "native", hash_mb: int = 16) -> None:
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
        self._multipv: int = -1
        self._send("uci")
        self._wait_for("uciok")
        if engine_kind == "native":
            self._send("setoption name Threads value 1")
        self._send(f"setoption name Hash value {hash_mb}")
        self._set_multipv(1)
        self._send("isready")
        self._wait_for("readyok")

    def _send(self, cmd: str) -> None:
        assert self.proc.stdin is not None
        self.proc.stdin.write(cmd + "\n")
        self.proc.stdin.flush()

    def _set_multipv(self, k: int) -> None:
        if self._multipv != k:
            self._send(f"setoption name MultiPV value {k}")
            self._multipv = k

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

    def eval_position(self, fen: str, top5: list[str], depth: int = 10) -> dict:
        # 1. Unconstrained MultiPV 1 search at depth 10
        self._set_multipv(1)
        self._send(f"position fen {fen}")
        t0 = time.monotonic()
        self._send(f"go depth {depth}")
        unc_lines = self._wait_for("bestmove")
        unc_elapsed = time.monotonic() - t0

        sf_best = None
        sf_best_d4 = None
        sf_best_d6 = None
        unc_nodes = 0
        for line in unc_lines:
            if line.startswith("info "):
                nm = _NODES_RE.search(line)
                if nm:
                    unc_nodes = max(unc_nodes, int(nm.group(1)))
                dm = _DEPTH_RE.search(line)
                pm = _PV_RE.search(line)
                if dm and pm:
                    d_val = int(dm.group(1))
                    if d_val == 4:
                        sf_best_d4 = pm.group(1)
                    elif d_val == 6:
                        sf_best_d6 = pm.group(1)
            else:
                bm = _BESTMOVE_RE.match(line)
                if bm:
                    sf_best = bm.group(1)

        # 2. Candidate set: Maia top-5 U {sf_best}
        candidates = list(dict.fromkeys(top5 + ([sf_best] if sf_best else [])))
        self._set_multipv(max(1, len(candidates)))
        t1 = time.monotonic()
        self._send(f"go depth {depth} searchmoves " + " ".join(candidates))
        cand_lines = self._wait_for("bestmove")

        scores_d4, scores_d6, scores_d10, cand_nodes = _parse_info_scores(
            cand_lines, set(candidates)
        )

        # Fallback for any candidate omitted from MultiPV output
        missing = [m for m in candidates if m not in scores_d10]
        if missing:
            self._set_multipv(1)
            for m in missing:
                self._send(f"go depth {depth} searchmoves {m}")
                sub_lines = self._wait_for("bestmove")
                s4, s6, s10, sub_nodes = _parse_info_scores(sub_lines, {m})
                scores_d4.update(s4)
                scores_d6.update(s6)
                scores_d10.update(s10)
                cand_nodes += sub_nodes

        return {
            "sf_best": sf_best,
            "sf_best_d4": sf_best_d4,
            "sf_best_d6": sf_best_d6,
            "candidates": candidates,
            "scores_d4": scores_d4,
            "scores_d6": scores_d6,
            "scores_d10": scores_d10,
            "unc_elapsed_s": unc_elapsed,
            "unc_nodes": unc_nodes,
            "cand_elapsed_s": time.monotonic() - t1,
            "cand_nodes": cand_nodes,
        }

    def close(self) -> None:
        try:
            self._send("quit")
            self.proc.wait(timeout=5)
        except Exception:
            self.proc.kill()


_WORKER_ENGINE: UCIEngineV2 | None = None
_WORKER_DEPTH: int = 10


def _init_worker(engine_kind: str, hash_mb: int, depth: int) -> None:
    global _WORKER_ENGINE, _WORKER_DEPTH
    _WORKER_ENGINE = UCIEngineV2(engine_kind=engine_kind, hash_mb=hash_mb)
    _WORKER_DEPTH = depth


def _eval_one(task: tuple[str, str, list[str]]) -> dict:
    assert _WORKER_ENGINE is not None
    pos_id, fen, top5 = task
    res = _WORKER_ENGINE.eval_position(fen=fen, top5=top5, depth=_WORKER_DEPTH)
    res["id"] = pos_id
    return res


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--maia", type=Path, required=True, help="Input Maia v2 JSONL")
    parser.add_argument("--out", type=Path, required=True, help="Output Stockfish v2 JSONL")
    parser.add_argument("--engine", choices=["native", "lite"], default="lite")
    parser.add_argument("--depth", type=int, default=10)
    parser.add_argument("--hash-mb", type=int, default=16)
    parser.add_argument("--workers", type=int, default=max(1, min(6, (os.cpu_count() or 4) - 2)))
    parser.add_argument("--limit", type=int, default=0, help="If >0, only process first N positions")
    parser.add_argument("--seed-cache", type=Path, help="Same positions, engine, hash and depth with alternate Maia candidates")
    args = parser.parse_args()

    done_ids: set[str] = set()
    if args.out.exists():
        with args.out.open("r", encoding="utf-8") as f:
            for line in f:
                if line.strip():
                    done_ids.add(json.loads(line)["id"])

    seed_by_id = {}
    if args.seed_cache:
        with args.seed_cache.open(encoding="utf-8") as seed_file:
            for line in seed_file:
                row = json.loads(line)
                seed_by_id[row["id"]] = row

    tasks: list[tuple[str, str, list[str]]] = []
    reused = []
    with args.maia.open("r", encoding="utf-8") as f:
        for idx, line in enumerate(f):
            if args.limit > 0 and idx >= args.limit:
                break
            if not line.strip():
                continue
            r = json.loads(line)
            if r["id"] in done_ids:
                continue
            top5 = [u for u, _ in r["top_moves"][:5]]
            seed = seed_by_id.get(r["id"])
            if (
                seed and seed.get("sf_best")
                and set(seed["candidates"]) == set(top5) | {seed["sf_best"]}
                and seed["scores_d10"].keys() == set(seed["candidates"])
            ):
                reused.append(seed)
            else:
                tasks.append((r["id"], r["fen"], top5))

    args.out.parent.mkdir(parents=True, exist_ok=True)
    if reused:
        with args.out.open("a", encoding="utf-8") as out_f:
            for row in reused:
                out_f.write(json.dumps(row) + "\n")
        print(f"Reused {len(reused)} matching candidate sets", flush=True)

    print(
        f"Stockfish v2 ({args.engine}, d{args.depth}, workers={args.workers}): "
        f"{len(tasks)} todo, {len(done_ids)} already done -> {args.out}",
        flush=True,
    )
    if not tasks:
        return

    args.out.parent.mkdir(parents=True, exist_ok=True)
    t_start = time.monotonic()
    completed = 0

    with (
        args.out.open("a", encoding="utf-8") as out_f,
        ProcessPoolExecutor(
            max_workers=args.workers,
            initializer=_init_worker,
            initargs=(args.engine, args.hash_mb, args.depth),
        ) as ex,
    ):
        for res in ex.map(_eval_one, tasks, chunksize=8):
            out_f.write(json.dumps(res) + "\n")
            completed += 1
            if completed % 250 == 0:
                out_f.flush()
                elapsed = time.monotonic() - t_start
                rate = completed / max(elapsed, 1e-6)
                eta_min = (len(tasks) - completed) / max(rate, 1e-6) / 60.0
                print(
                    f"  [{completed}/{len(tasks)}] {rate:.1f} pos/s, ETA {eta_min:.1f}m",
                    flush=True,
                )
        out_f.flush()

    total_s = time.monotonic() - t_start
    print(f"Done {completed} positions in {total_s:.1f}s ({completed/max(total_s,1e-6):.1f} pos/s)", flush=True)


if __name__ == "__main__":
    main()
