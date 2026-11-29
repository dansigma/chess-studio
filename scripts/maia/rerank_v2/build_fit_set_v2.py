#!/usr/bin/env python3
"""Grow the Lumbra fit set to 40k positions (8k/band) strictly from fit-half events."""

from __future__ import annotations

import argparse
import json
import random
import sys
from collections import defaultdict
from pathlib import Path

import chess
import chess.pgn

REPO_ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(REPO_ROOT / "scripts/maia"))
sys.path.insert(0, str(REPO_ROOT / "scripts/maia/stockfish_rerank"))

import calibrate  # noqa: E402
from build_fit_set import is_date_before_cutoff  # noqa: E402

DEFAULT_HELD = Path("/home/danilo/data/maia/rerank/site/held_positions.jsonl")
DEFAULT_EVAL = Path("/home/danilo/data/maia/rerank/site/site_eval_positions.jsonl")
DEFAULT_PGN = Path("/home/danilo/data/xd-database/source/LumbrasGigabase_OTB_Complete.pgn")
DEFAULT_OUT = Path("/home/danilo/data/maia/rerank_v2/fit_positions_40k.jsonl")
DEFAULT_SUMMARY = Path("/home/danilo/data/maia/rerank_v2/fit_40k_summary.json")


def compute_fit_eval_pools(
    held_path: Path, seed: int = 1503
) -> tuple[dict[int, list[dict]], dict[int, set[str]], dict[int, set[str]]]:
    """Replicate split_site_set.py's event-level 50/50 split per band."""
    by_band: dict[int, list[dict]] = defaultdict(list)
    with held_path.open("r", encoding="utf-8") as f:
        for line in f:
            if line.strip():
                row = json.loads(line)
                by_band[int(row["band"])].append(row)

    rng = random.Random(seed)
    fit_pools: dict[int, list[dict]] = {}
    fit_events_by_band: dict[int, set[str]] = {}
    eval_events_by_band: dict[int, set[str]] = {}

    for band in sorted(by_band.keys()):
        rows = by_band[band]
        by_event: dict[str, list[dict]] = defaultdict(list)
        for r in rows:
            by_event[r["event_key"]].append(r)

        events = sorted(by_event.keys())
        rng.shuffle(events)

        fit_pool: list[dict] = []
        eval_pool: list[dict] = []
        fit_events: set[str] = set()
        eval_events: set[str] = set()
        for i, ev in enumerate(events):
            rem = len(events) - i - 1
            if len(fit_pool) <= len(eval_pool) and (len(eval_pool) > 0 or rem > 0):
                fit_events.add(ev)
                fit_pool.extend(by_event[ev])
            else:
                eval_events.add(ev)
                eval_pool.extend(by_event[ev])

        assert fit_events.isdisjoint(eval_events), f"Event leakage in band {band}"
        # Advance rng identically to split_site_set.py
        for pool in (fit_pool, eval_pool):
            by_g: dict[str, list[dict]] = defaultdict(list)
            for p in pool:
                by_g[p["game_id"]].append(p)
            gids = sorted(by_g.keys())
            rng.shuffle(gids)
        fit_pools[band] = fit_pool
        fit_events_by_band[band] = fit_events
        eval_events_by_band[band] = eval_events

    return fit_pools, fit_events_by_band, eval_events_by_band


def verify_no_eval_leakage(
    eval_path: Path,
    fit_events_by_band: dict[int, set[str]],
    eval_events_by_band: dict[int, set[str]],
) -> set[str]:
    """Assert zero per-band event overlap with site_eval_positions.jsonl and return all eval events."""
    eval_ref_events: set[str] = set()
    with eval_path.open("r", encoding="utf-8") as f:
        for line in f:
            if not line.strip():
                continue
            row = json.loads(line)
            band = int(row["band"])
            ev = row["event_key"]
            eval_ref_events.add(ev)
            assert ev in eval_events_by_band[band], f"Eval event {ev} not in eval_events[{band}]"
            assert ev not in fit_events_by_band[band], f"Eval event {ev} leaked into fit_events[{band}]"
    return eval_ref_events


def grow_band_from_pgn(
    band: int,
    existing_rows: list[dict],
    target: int,
    pgn_stream,
    rng: random.Random,
) -> list[dict]:
    """Keep all existing_rows and sample extra plies from the same fit-half games."""
    out = [r for r in existing_rows if is_date_before_cutoff(r.get("date", ""))]
    if len(out) >= target:
        return out[:target]

    seen_ids = {r["id"] for r in out}
    game_meta: dict[str, dict] = {}
    for r in out:
        gid = r["game_id"]
        if gid not in game_meta:
            game_meta[gid] = {
                "offset": int(gid.split(":")[1]),
                "event_key": r["event_key"],
                "date": r["date"],
                "white_elo": r["white_elo"],
                "black_elo": r["black_elo"],
            }

    gids = sorted(game_meta.keys())
    rng.shuffle(gids)

    for gid in gids:
        if len(out) >= target:
            break
        meta = game_meta[gid]
        pgn_stream.seek(meta["offset"])
        game = chess.pgn.read_game(pgn_stream, Visitor=calibrate.MainlineBuilder)
        if game is None or game.errors:
            continue
        moves = list(game.mainline_moves())
        last_ply = len(moves)
        cand_plies = [p for p in range(16, last_ply, 5) if f"{gid}:{p}" not in seen_ids]
        if not cand_plies:
            continue
        rng.shuffle(cand_plies)
        take_plies = sorted(cand_plies[: min(3, len(cand_plies), target - len(out))])
        take_set = set(take_plies)

        board = game.board()
        moves_uci = [m.uci() for m in moves]
        for ply in range(max(take_set) + 1):
            if ply in take_set:
                pid = f"{gid}:{ply}"
                seen_ids.add(pid)
                out.append(
                    {
                        "id": pid,
                        "game_id": gid,
                        "event_key": meta["event_key"],
                        "date": meta["date"],
                        "band": band,
                        "white_elo": meta["white_elo"],
                        "black_elo": meta["black_elo"],
                        "side_to_move": "white" if board.turn == chess.WHITE else "black",
                        "ply": ply,
                        "moves_uci": moves_uci[:ply],
                        "fen": board.fen(),
                        "played_uci": moves_uci[ply],
                        "phase": calibrate.material_phase(board),
                    }
                )
            board.push(moves[ply])

    return out


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--held", type=Path, default=DEFAULT_HELD)
    parser.add_argument("--eval-ref", type=Path, default=DEFAULT_EVAL)
    parser.add_argument("--pgn", type=Path, default=DEFAULT_PGN)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    parser.add_argument("--summary", type=Path, default=DEFAULT_SUMMARY)
    parser.add_argument("--target-per-band", type=int, default=8000)
    parser.add_argument("--seed", type=int, default=1503)
    args = parser.parse_args()

    fit_pools, fit_events_by_band, eval_events_by_band = compute_fit_eval_pools(args.held, seed=args.seed)
    eval_ref_events = verify_no_eval_leakage(args.eval_ref, fit_events_by_band, eval_events_by_band)
    for band in fit_pools:
        fit_pools[band] = [r for r in fit_pools[band] if r["event_key"] not in eval_ref_events]

    rng = random.Random(args.seed + 1540)
    all_fit: list[dict] = []
    band_stats: dict[str, dict] = {}

    with args.pgn.open(encoding="utf-8-sig", errors="replace") as stream:
        for band in sorted(fit_pools.keys()):
            grown = grow_band_from_pgn(
                band=band,
                existing_rows=fit_pools[band],
                target=args.target_per_band,
                pgn_stream=stream,
                rng=rng,
            )
            all_fit.extend(grown)
            band_stats[str(band)] = {
                "initial_fit_pool": len(fit_pools[band]),
                "final_positions": len(grown),
                "unique_games": len({r["game_id"] for r in grown}),
                "unique_events": len({r["event_key"] for r in grown}),
            }

    args.out.parent.mkdir(parents=True, exist_ok=True)
    with args.out.open("w", encoding="utf-8") as f:
        for r in all_fit:
            f.write(json.dumps(r) + "\n")

    summary = {
        "seed": args.seed,
        "target_per_band": args.target_per_band,
        "total_positions": len(all_fit),
        "total_games": len({r["game_id"] for r in all_fit}),
        "total_events": len({r["event_key"] for r in all_fit}),
        "bands": band_stats,
    }
    args.summary.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    print(json.dumps(summary, indent=2), flush=True)


if __name__ == "__main__":
    main()
