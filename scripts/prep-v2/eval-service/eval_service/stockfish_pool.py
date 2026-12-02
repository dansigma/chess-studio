"""Stockfish 19 UCI worker pool with MultiPV, WDL, and rerank-v2 candidate scoring."""

from __future__ import annotations

import queue
import re
import subprocess
import threading
import time
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Iterator, Sequence

from .config import file_sha256
from .rerank_v2 import SfScore

_DEPTH_RE = re.compile(r"\bdepth\s+(\d+)")
_MULTIPV_RE = re.compile(r"\bmultipv\s+(\d+)")
_SCORE_RE = re.compile(r"\bscore\s+(cp|mate)\s+(-?\d+)")
_WDL_RE = re.compile(r"\bwdl\s+(\d+)\s+(\d+)\s+(\d+)")
_NODES_RE = re.compile(r"\bnodes\s+(\d+)")
_PV_RE = re.compile(r"\bpv\s+(.+)$")
_BESTMOVE_RE = re.compile(r"^bestmove\s+([a-h][1-8][a-h][1-8][qrbn]?)")
_EVALFILE_OPT_RE = re.compile(r"^option name EvalFile\b.*\bdefault\s+(\S+)")


@dataclass(frozen=True)
class StockfishLine:
    move: str
    pv: list[str]
    cp: int | None
    mate: int | None
    wdl: list[int] | None  # [win, draw, loss] in per-mille, STM POV
    depth: int
    nodes: int


@dataclass(frozen=True)
class StockfishEvalResult:
    lines: list[StockfishLine]
    best_move: str | None
    best_d4: str | None
    best_d6: str | None
    depth: int
    nodes: int
    elapsed_ms: float


@dataclass(frozen=True)
class RerankStockfishResult:
    best_d4: str | None
    best_d6: str | None
    scores_d4: dict[str, SfScore]
    scores_d6: dict[str, SfScore]
    scores_d10: dict[str, SfScore]


def _parse_multipv_info(info_lines: Sequence[str], requested_multipv: int) -> tuple[
    list[StockfishLine],
    str | None,
    str | None,
    int,
    int,
]:
    """Parse final-depth MultiPV lines plus d4/d6 best moves from UCI info output."""
    by_pv_depth: dict[int, tuple[int, bool, StockfishLine]] = {}
    best_d4: str | None = None
    best_d6: str | None = None
    max_nodes = 0
    max_depth = 0

    for line in info_lines:
        if not line.startswith("info "):
            continue
        nm = _NODES_RE.search(line)
        if nm:
            max_nodes = max(max_nodes, int(nm.group(1)))

        dm = _DEPTH_RE.search(line)
        sm = _SCORE_RE.search(line)
        pm = _PV_RE.search(line)
        if not (dm and sm and pm):
            continue

        d_val = int(dm.group(1))
        mpv_m = _MULTIPV_RE.search(line)
        mpv = int(mpv_m.group(1)) if mpv_m else 1
        pv_moves = pm.group(1).strip().split()
        if not pv_moves:
            continue

        if mpv == 1:
            if d_val == 4:
                best_d4 = pv_moves[0]
            elif d_val == 6:
                best_d6 = pv_moves[0]

        is_bound = "lowerbound" in line or "upperbound" in line
        kind, raw_val = sm.group(1), int(sm.group(2))
        cp = raw_val if kind == "cp" else None
        mate = raw_val if kind == "mate" else None
        wm = _WDL_RE.search(line)
        wdl = [int(wm.group(1)), int(wm.group(2)), int(wm.group(3))] if wm else None
        nodes = int(nm.group(1)) if nm else max_nodes

        sf_line = StockfishLine(
            move=pv_moves[0],
            pv=pv_moves,
            cp=cp,
            mate=mate,
            wdl=wdl,
            depth=d_val,
            nodes=nodes,
        )
        max_depth = max(max_depth, d_val)

        prev = by_pv_depth.get(mpv)
        if prev is None or d_val > prev[0] or (d_val == prev[0] and prev[1] and not is_bound):
            by_pv_depth[mpv] = (d_val, is_bound, sf_line)

    ordered = [
        by_pv_depth[idx][2]
        for idx in sorted(by_pv_depth.keys())
        if idx <= requested_multipv
    ]
    return ordered, best_d4, best_d6, max_depth, max_nodes


def _parse_candidate_scores(
    info_lines: Sequence[str],
    candidates: set[str],
) -> tuple[dict[str, SfScore], dict[str, SfScore], dict[str, SfScore]]:
    scores_d4: dict[str, SfScore] = {}
    exact_d4: set[str] = set()
    scores_d6: dict[str, SfScore] = {}
    exact_d6: set[str] = set()
    scores_d10: dict[str, SfScore] = {}
    best_depth_seen: dict[str, int] = {}
    exact_d10: set[str] = set()

    for line in info_lines:
        if not line.startswith("info "):
            continue
        sm = _SCORE_RE.search(line)
        pm = _PV_RE.search(line)
        dm = _DEPTH_RE.search(line)
        if not (sm and pm):
            continue
        move = pm.group(1).strip().split()[0]
        if move not in candidates:
            continue
        d_val = int(dm.group(1)) if dm else 0
        is_bound = "lowerbound" in line or "upperbound" in line
        score = SfScore(kind=sm.group(1), value=int(sm.group(2)))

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

    return scores_d4, scores_d6, scores_d10


class StockfishWorker:
    """Single persistent Stockfish UCI subprocess."""

    def __init__(self, binary_path: Path, threads: int = 1, hash_mb: int = 64) -> None:
        self.binary_path = Path(binary_path)
        self.threads = threads
        self.hash_mb = hash_mb
        self._multipv = -1
        self._lock = threading.Lock()

        self.proc = subprocess.Popen(
            [str(self.binary_path)],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            text=True,
            bufsize=1,
        )
        self._send("uci")
        uci_lines = self._wait_for("uciok")
        self.version = "Stockfish"
        self.net = "default"
        for line in uci_lines:
            if line.startswith("id name "):
                self.version = line[len("id name ") :].strip()
            else:
                m = _EVALFILE_OPT_RE.match(line)
                if m:
                    self.net = m.group(1)

        self._send(f"setoption name Threads value {threads}")
        self._send(f"setoption name Hash value {hash_mb}")
        self._send("setoption name UCI_ShowWDL value true")
        self._set_multipv(1)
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
                raise RuntimeError(f"Stockfish exited unexpectedly waiting for {prefix}")
            s = line.strip()
            lines.append(s)
            if s.startswith(prefix):
                return lines

    def _set_multipv(self, k: int) -> None:
        if self._multipv != k:
            self._send(f"setoption name MultiPV value {k}")
            self._multipv = k

    def analyse(
        self,
        fen: str,
        depth: int,
        multipv: int,
        nodes: int | None = None,
    ) -> StockfishEvalResult:
        with self._lock:
            t0 = time.monotonic()
            self._send("ucinewgame")
            self._set_multipv(max(1, multipv))
            self._send("isready")
            self._wait_for("readyok")
            self._send(f"position fen {fen}")
            if nodes is not None and nodes > 0:
                self._send(f"go depth {depth} nodes {nodes}")
            else:
                self._send(f"go depth {depth}")
            raw_lines = self._wait_for("bestmove")
            elapsed_ms = (time.monotonic() - t0) * 1000.0

        best_move = None
        if raw_lines:
            bm = _BESTMOVE_RE.match(raw_lines[-1])
            if bm:
                best_move = bm.group(1)

        lines, best_d4, best_d6, max_depth, max_nodes = _parse_multipv_info(raw_lines, multipv)
        if best_move is None and lines:
            best_move = lines[0].move
        return StockfishEvalResult(
            lines=lines,
            best_move=best_move,
            best_d4=best_d4,
            best_d6=best_d6,
            depth=max_depth or depth,
            nodes=max_nodes,
            elapsed_ms=elapsed_ms,
        )

    def score_rerank_candidates(
        self,
        fen: str,
        candidates: Sequence[str],
        depth: int = 10,
    ) -> RerankStockfishResult:
        if not candidates:
            return RerankStockfishResult(None, None, {}, {}, {})
        unique = list(dict.fromkeys(candidates))
        with self._lock:
            self._send(f"position fen {fen}")
            self._set_multipv(len(unique))
            self._send("isready")
            self._wait_for("readyok")
            self._send(f"go depth {depth} searchmoves " + " ".join(unique))
            raw_lines = self._wait_for("bestmove")
            scores_d4, scores_d6, scores_d10 = _parse_candidate_scores(raw_lines, set(unique))

            missing = [m for m in unique if m not in scores_d10]
            if missing:
                self._set_multipv(1)
                for move in missing:
                    self._send(f"go depth {depth} searchmoves {move}")
                    sub = self._wait_for("bestmove")
                    s4, s6, s10 = _parse_candidate_scores(sub, {move})
                    scores_d4.update(s4)
                    scores_d6.update(s6)
                    scores_d10.update(s10)

        return RerankStockfishResult(
            best_d4=None,
            best_d6=None,
            scores_d4=scores_d4,
            scores_d6=scores_d6,
            scores_d10=scores_d10,
        )

    def close(self) -> None:
        try:
            self._send("quit")
            self.proc.wait(timeout=3)
        except Exception:
            self.proc.kill()


class StockfishPool:
    """Thread-safe pool of N StockfishWorker processes, each with T threads."""

    def __init__(
        self,
        binary_path: Path,
        workers: int = 8,
        threads: int = 2,
        hash_mb: int = 64,
    ) -> None:
        self.binary_path = Path(binary_path)
        self.binary_sha256 = file_sha256(self.binary_path)
        self.num_workers = max(1, workers)
        self.threads = max(1, threads)
        self.hash_mb = hash_mb
        self._pool: queue.Queue[StockfishWorker] = queue.Queue()
        self._workers: list[StockfishWorker] = []

        for _ in range(self.num_workers):
            w = StockfishWorker(self.binary_path, threads=self.threads, hash_mb=self.hash_mb)
            self._workers.append(w)
            self._pool.put(w)

        self.version = self._workers[0].version
        self.net = self._workers[0].net

    @contextmanager
    def acquire(self) -> Iterator[StockfishWorker]:
        worker = self._pool.get()
        try:
            yield worker
        finally:
            self._pool.put(worker)

    def close(self) -> None:
        for w in self._workers:
            w.close()
        self._workers.clear()
