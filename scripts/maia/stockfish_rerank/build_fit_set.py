#!/usr/bin/env python3
"""Build the Lumbra held-out fit set (bands 2400/2600, both >= 2400, date < 2026-11)."""

from __future__ import annotations

import argparse
import json
import random
import re
import sys
from collections import Counter
from pathlib import Path

import chess
import chess.pgn

REPO_ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(REPO_ROOT / "scripts/maia"))

import calibrate  # noqa: E402
import calibrate_combined  # noqa: E402

DEFAULT_PGN = Path("/home/danilo/data/xd-database/source/LumbrasGigabase_OTB_Complete.pgn")
DEFAULT_OUT = Path("/home/danilo/data/maia/rerank/fit_positions.jsonl")
DEFAULT_SUMMARY = Path("/home/danilo/data/maia/rerank/fit_summary.json")
DATE_CUTOFF = (2026, 11)

_DATE_RE = re.compile(r"^(\d{4})\.(\d{2})(?:\.(\d{2}|\?\?))?$")


def is_date_before_cutoff(date_str: str, cutoff: tuple[int, int] = DATE_CUTOFF) -> bool:
    """Return True iff PGN Date is a valid year.month strictly before `cutoff` (2026-11)."""
    m = _DATE_RE.match(date_str.strip())
    if not m:
        return False
    year = int(m.group(1))
    month = int(m.group(2))
    if month < 1 or month > 12:
        return False
    return (year, month) < cutoff


def extract_game_details(stream, offset: int) -> dict | None:
    """Read headers + mainline UCI moves for a game at byte `offset`."""
    stream.seek(offset)
    game = chess.pgn.read_game(stream, Visitor=calibrate.MainlineBuilder)
    if game is None or game.errors:
        return None
    date_str = game.headers.get("Date", "").strip()
    w_raw = game.headers.get("WhiteElo", "").strip()
    b_raw = game.headers.get("BlackElo", "").strip()
    if not (w_raw.isdigit() and b_raw.isdigit()):
        return None
    moves_uci = [m.uci() for m in game.mainline_moves()]
    return {
        "date": date_str,
        "white_elo": int(w_raw),
        "black_elo": int(b_raw),
        "moves_uci": moves_uci,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pgn", type=Path, default=DEFAULT_PGN)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    parser.add_argument("--summary", type=Path, default=DEFAULT_SUMMARY)
    parser.add_argument("--per-band", type=int, default=20000)
    parser.add_argument("--seed", type=int, default=1503)
    parser.add_argument("--min-elo", type=int, default=2400)
    parser.add_argument(
        "--all-bands",
        action="store_true",
        help="Include all rating bands (1800..2600) and disable the 2400+ min-elo filter.",
    )
    args = parser.parse_args()
    min_band = 1800 if args.all_bands else 2400
    min_elo = 0 if args.all_bands else args.min_elo

    print(f"Scanning PGN headers: {args.pgn}", flush=True)
    eligible, sampled = calibrate_combined.sample_games_with_events(
        args.pgn, args.per_band, args.seed
    )
    print(f"Eligible games by band: {dict(sorted(eligible.items()))}", flush=True)

    rng = random.Random(args.seed)
    held_records: list[dict] = []
    stats = Counter()

    with args.pgn.open(encoding="utf-8-sig", errors="replace") as stream:
        for band in calibrate.BANDS:
            fit_items, held_items, n_fit_ev, n_held_ev = calibrate_combined.split_by_event(
                sampled[band], rng
            )
            # Advance rng identically to calibrate_combined.py / prepare_data.py
            calibrate_combined.parse_combined_samples(stream, fit_items, rng)

            if band < min_band:
                calibrate_combined.parse_combined_samples(stream, held_items, rng)
                continue

            # For high bands (2400, 2600), parse held-out samples with exact rng,
            # then attach game metadata & moves_uci and apply filters.
            band_rng_items = sorted(held_items, key=lambda x: x[0])
            for offset, event_key in band_rng_items:
                stream.seek(offset)
                game = chess.pgn.read_game(stream, Visitor=calibrate.MainlineBuilder)
                if game is None or game.errors:
                    stats["skipped_unusable_pgn"] += 1
                    continue
                board = game.board()
                outcome = calibrate.RESULTS.get(game.headers.get("Result", "").encode())
                moves = list(game.mainline_moves())
                if (
                    outcome is None
                    or board.uci_variant != "chess"
                    or board.chess960
                    or any(not m for m in moves)
                ):
                    stats["skipped_unusable_pgn"] += 1
                    continue
                last_ply = len(moves)
                grid_plies = list(range(16, last_ply, 10))
                if not grid_plies:
                    stats["skipped_too_short"] += 1
                    continue

                selected_plies = sorted(rng.sample(grid_plies, min(3, len(grid_plies))))
                date_str = game.headers.get("Date", "").strip()
                w_raw = game.headers.get("WhiteElo", "").strip()
                b_raw = game.headers.get("BlackElo", "").strip()
                if not (w_raw.isdigit() and b_raw.isdigit()):
                    stats["skipped_bad_elo"] += 1
                    continue
                w_elo, b_elo = int(w_raw), int(b_raw)

                if not is_date_before_cutoff(date_str):
                    stats["dropped_date_cutoff"] += 1
                    continue

                stats[f"band_{band}_held_games_before_elo_filter"] += 1
                if w_elo < min_elo or b_elo < min_elo:
                    stats[f"dropped_below_{min_elo}"] += 1
                    continue

                stats[f"band_{band}_kept_games"] += 1
                moves_uci = [m.uci() for m in moves]
                selected_set = set(selected_plies)
                for ply in range(max(selected_set) + 1):
                    if ply in selected_set:
                        held_records.append(
                            {
                                "id": f"lumbra:{offset}:{ply}",
                                "game_id": f"lumbra:{offset}",
                                "event_key": event_key,
                                "date": date_str,
                                "band": band,
                                "white_elo": w_elo,
                                "black_elo": b_elo,
                                "side_to_move": "white" if board.turn == chess.WHITE else "black",
                                "ply": ply,
                                "moves_uci": moves_uci[:ply],
                                "fen": board.fen(),
                                "played_uci": moves_uci[ply],
                                "phase": calibrate.material_phase(board),
                            }
                        )
                        stats[f"band_{band}_kept_positions"] += 1
                    board.push(moves[ply])

    args.out.parent.mkdir(parents=True, exist_ok=True)
    with args.out.open("w", encoding="utf-8") as f:
        for rec in held_records:
            f.write(json.dumps(rec) + "\n")

    summary = {
        "pgn": str(args.pgn),
        "seed": args.seed,
        "per_band": args.per_band,
        "min_elo": args.min_elo,
        "date_cutoff": f"{DATE_CUTOFF[0]:04d}-{DATE_CUTOFF[1]:02d}",
        "total_positions": len(held_records),
        "total_games": len({r["game_id"] for r in held_records}),
        "total_events": len({r["event_key"] for r in held_records}),
        "stats": dict(sorted(stats.items())),
    }
    args.summary.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    print(json.dumps(summary, indent=2), flush=True)


if __name__ == "__main__":
    main()
