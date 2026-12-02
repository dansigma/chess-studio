#!/usr/bin/env python3
"""Sample held-out classical games (excluded from fine-tuning and rerank_v2 fit) per Elo band."""

from __future__ import annotations

import argparse
from collections import Counter
import json
from pathlib import Path
import random
import sys

import chess.pgn

REPO_ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(REPO_ROOT / "scripts/maia"))

import calibrate  # noqa: E402
import calibrate_combined  # noqa: E402

TARGET_BANDS = (2000, 2200, 2400, 2600)


def sample_heldout_games(
    pgn_path: Path,
    test_events_path: Path,
    exclude_events_path: Path | None,
    out_path: Path,
    games_per_band: int = 2500,
    seq_plies: int = 8,
    min_plies: int = 16,
    seed: int = 1622,
) -> dict:
    test_meta = json.loads(test_events_path.read_text(encoding="utf-8"))
    held_events = set(test_meta["held_events"])
    excluded_events: set[str] = set()
    if exclude_events_path and exclude_events_path.exists():
        excluded_events = set(json.loads(exclude_events_path.read_text(encoding="utf-8")))
    allowed_events = held_events - excluded_events

    rng = random.Random(seed)
    oversample = int(games_per_band * 1.2) + 50
    seen_by_band: Counter[int] = Counter()
    reservoirs: dict[int, list[tuple[int, int, int, str, str]]] = {b: [] for b in TARGET_BANDS}

    for offset, tags in calibrate.headers(pgn_path):
        band = calibrate.rating_band(tags)
        if band not in reservoirs:
            continue
        white = int(tags[b"WhiteElo"])
        black = int(tags[b"BlackElo"])
        if not (1600 <= white <= 2900 and 1600 <= black <= 2900):
            continue
        ek = calibrate_combined.event_key_from_tags(tags)
        if ek not in allowed_events:
            continue

        seen_by_band[band] += 1
        result = tags[b"Result"].decode("ascii")
        item = (offset, white, black, ek, result)
        res = reservoirs[band]
        if len(res) < oversample:
            res.append(item)
        else:
            idx = rng.randrange(seen_by_band[band])
            if idx < oversample:
                res[idx] = item

    # Shuffle each band's reservoir deterministically, then sort by file offset for sequential I/O.
    candidates: list[tuple[int, int, int, int, str, str]] = []
    for band in TARGET_BANDS:
        res = reservoirs[band]
        rng.shuffle(res)
        for offset, white, black, ek, result in res:
            candidates.append((offset, band, white, black, ek, result))
    candidates.sort(key=lambda row: row[0])

    kept_by_band: Counter[int] = Counter()
    skipped_short = 0
    rows_by_band: dict[int, list[dict]] = {b: [] for b in TARGET_BANDS}

    with pgn_path.open("rb") as raw:
        for offset, band, white, black, ek, result in candidates:
            if kept_by_band[band] >= games_per_band:
                continue
            raw.seek(offset)
            text_stream = _BinaryTextReader(raw)
            game = chess.pgn.read_game(text_stream)
            if game is None:
                continue
            moves = [m.uci() for m in game.mainline_moves()]
            if len(moves) < min_plies:
                skipped_short += 1
                continue

            max_p0 = min(26, len(moves) - seq_plies)
            if max_p0 < 6:
                skipped_short += 1
                continue
            game_rng = random.Random(f"{seed}:{band}:{offset}")
            p0 = game_rng.randint(6, max_p0)
            idx = kept_by_band[band]
            kept_by_band[band] += 1
            rows_by_band[band].append(
                {
                    "game_id": f"{band}_{idx:05d}",
                    "band": band,
                    "event_key": ek,
                    "white_elo": white,
                    "black_elo": black,
                    "result": result,
                    "p0": p0,
                    "moves_uci": moves[: p0 + seq_plies],
                }
            )

    out_path.parent.mkdir(parents=True, exist_ok=True)
    with out_path.open("w", encoding="utf-8") as f:
        for band in TARGET_BANDS:
            for row in rows_by_band[band]:
                f.write(json.dumps(row, separators=(",", ":")) + "\n")

    summary = {
        "eligible_heldout_games_by_band": dict(seen_by_band),
        "sampled_games_by_band": dict(kept_by_band),
        "skipped_short_games": skipped_short,
        "seq_plies": seq_plies,
        "allowed_events": len(allowed_events),
        "excluded_events": len(excluded_events),
    }
    return summary


class _BinaryTextReader:
    """Minimal line reader over a binary file for chess.pgn.read_game without buffering ahead."""

    def __init__(self, stream) -> None:
        self._stream = stream

    def readline(self, size: int = -1) -> str:
        line = self._stream.readline(size)
        return line.decode("utf-8", errors="replace")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pgn", type=Path, required=True)
    parser.add_argument("--test-events", type=Path, required=True)
    parser.add_argument("--exclude-events", type=Path, default=None)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--games-per-band", type=int, default=2500)
    parser.add_argument("--seq-plies", type=int, default=8)
    parser.add_argument("--min-plies", type=int, default=16)
    parser.add_argument("--seed", type=int, default=1622)
    args = parser.parse_args()

    summary = sample_heldout_games(
        pgn_path=args.pgn,
        test_events_path=args.test_events,
        exclude_events_path=args.exclude_events,
        out_path=args.out,
        games_per_band=args.games_per_band,
        seq_plies=args.seq_plies,
        min_plies=args.min_plies,
        seed=args.seed,
    )
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
