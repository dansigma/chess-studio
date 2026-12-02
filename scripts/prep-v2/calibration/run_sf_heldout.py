#!/usr/bin/env python3
"""Run native Stockfish depth-10 (unconstrained + candidate MultiPV) on Maia held-out JSONL."""

from __future__ import annotations

import argparse
from concurrent.futures import ProcessPoolExecutor
import json
from pathlib import Path
import subprocess
import sys
from time import monotonic

REPO_ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(REPO_ROOT / "scripts/maia/rerank_v2"))

from run_stockfish_v2 import _BESTMOVE_RE, _DEPTH_RE, _PV_RE, _parse_info_scores  # noqa: E402


class NativeUCIEngine:
    def __init__(self, sf_bin: Path, hash_mb: int = 16) -> None:
        self.proc = subprocess.Popen(
            [str(sf_bin)],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            bufsize=1,
        )
        self._multipv = -1
        self._send("uci")
        self._wait_for("uciok")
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
                raise RuntimeError(f"Stockfish exited unexpectedly while waiting for {prefix}")
            s = line.strip()
            lines.append(s)
            if s.startswith(prefix):
                return lines

    def eval_position(self, fen: str, top5: list[str], depth: int = 10) -> dict:
        self._set_multipv(1)
        self._send(f"position fen {fen}")
        self._send(f"go depth {depth}")
        unc_lines = self._wait_for("bestmove")

        sf_best = None
        sf_best_d4 = None
        sf_best_d6 = None
        for line in unc_lines:
            if line.startswith("info "):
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

        candidates = list(dict.fromkeys(top5 + ([sf_best] if sf_best else [])))
        self._set_multipv(max(1, len(candidates)))
        self._send(f"go depth {depth} searchmoves " + " ".join(candidates))
        cand_lines = self._wait_for("bestmove")

        scores_d4, scores_d6, scores_d10, _ = _parse_info_scores(cand_lines, set(candidates))
        missing = [m for m in candidates if m not in scores_d10]
        if missing:
            self._set_multipv(1)
            for m in missing:
                self._send(f"go depth {depth} searchmoves {m}")
                sub_lines = self._wait_for("bestmove")
                s4, s6, s10, _ = _parse_info_scores(sub_lines, {m})
                scores_d4.update(s4)
                scores_d6.update(s6)
                scores_d10.update(s10)

        return {
            "sf_best": sf_best,
            "sf_best_d4": sf_best_d4,
            "sf_best_d6": sf_best_d6,
            "scores_d4": scores_d4,
            "scores_d6": scores_d6,
            "scores_d10": scores_d10,
        }

    def close(self) -> None:
        try:
            self._send("quit")
            self.proc.wait(timeout=5)
        except Exception:
            self.proc.kill()


_WORKER_ENGINE: NativeUCIEngine | None = None
_WORKER_DEPTH: int = 10


def _init_worker(sf_bin_str: str, hash_mb: int, depth: int) -> None:
    global _WORKER_ENGINE, _WORKER_DEPTH
    _WORKER_ENGINE = NativeUCIEngine(Path(sf_bin_str), hash_mb=hash_mb)
    _WORKER_DEPTH = depth


def _eval_one(task: tuple[str, str, list[str]]) -> dict:
    assert _WORKER_ENGINE is not None
    pos_id, fen, top5 = task
    res = _WORKER_ENGINE.eval_position(fen=fen, top5=top5, depth=_WORKER_DEPTH)
    res["id"] = pos_id
    return res


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--maia", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--sf-bin", type=Path, required=True)
    parser.add_argument("--depth", type=int, default=10)
    parser.add_argument("--hash-mb", type=int, default=16)
    parser.add_argument("--workers", type=int, default=12)
    parser.add_argument("--limit", type=int, default=0)
    args = parser.parse_args()

    if args.workers > 12:
        raise ValueError(f"Stockfish workers must be <= 12, got {args.workers}")

    done_ids: set[str] = set()
    if args.out.exists():
        with args.out.open("r", encoding="utf-8") as f:
            for line in f:
                if line.strip():
                    done_ids.add(json.loads(line)["id"])

    tasks: list[tuple[str, str, list[str]]] = []
    with args.maia.open("r", encoding="utf-8") as f:
        for line in f:
            if not line.strip():
                continue
            r = json.loads(line)
            if r["id"] not in done_ids:
                tasks.append((r["id"], r["fen"], r["top5"]))
            if args.limit > 0 and len(tasks) + len(done_ids) >= args.limit:
                break

    print(f"Stockfish todo: {len(tasks)} (already done: {len(done_ids)})", flush=True)
    if not tasks:
        return

    args.out.parent.mkdir(parents=True, exist_ok=True)
    t0 = monotonic()
    with (
        args.out.open("a", encoding="utf-8") as out_f,
        ProcessPoolExecutor(
            max_workers=args.workers,
            initializer=_init_worker,
            initargs=(str(args.sf_bin), args.hash_mb, args.depth),
        ) as pool,
    ):
        for idx, res in enumerate(pool.map(_eval_one, tasks, chunksize=32), 1):
            out_f.write(json.dumps(res, separators=(",", ":")) + "\n")
            if idx % 2000 == 0 or idx == len(tasks):
                out_f.flush()
                dt = monotonic() - t0
                rate = idx / max(dt, 1e-6)
                eta_min = (len(tasks) - idx) / max(rate, 1e-6) / 60.0
                print(
                    f"SF: {idx}/{len(tasks)} ({rate:.1f} pos/s, ETA {eta_min:.1f} min)",
                    flush=True,
                )


if __name__ == "__main__":
    main()
