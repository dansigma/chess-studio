#!/usr/bin/env python3
"""Split all-bands Lumbra held-out positions per band into fit and eval halves by event."""

from __future__ import annotations

import argparse
import json
import random
from collections import defaultdict
from pathlib import Path

DEFAULT_IN = Path("/home/danilo/data/maia/rerank/site/held_positions.jsonl")
DEFAULT_FIT_OUT = Path("/home/danilo/data/maia/rerank/site/site_fit_positions.jsonl")
DEFAULT_EVAL_OUT = Path("/home/danilo/data/maia/rerank/site/site_eval_positions.jsonl")
DEFAULT_SUMMARY = Path("/home/danilo/data/maia/rerank/site/site_split_summary.json")


def sample_games_up_to(
    positions: list[dict], target_positions: int, rng: random.Random
) -> list[dict]:
    by_game: dict[str, list[dict]] = defaultdict(list)
    for p in positions:
        by_game[p["game_id"]].append(p)
    game_ids = sorted(by_game.keys())
    rng.shuffle(game_ids)
    out: list[dict] = []
    for gid in game_ids:
        out.extend(by_game[gid])
        if len(out) >= target_positions:
            break
    return out


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--in", dest="inp", type=Path, default=DEFAULT_IN)
    parser.add_argument("--fit-out", type=Path, default=DEFAULT_FIT_OUT)
    parser.add_argument("--eval-out", type=Path, default=DEFAULT_EVAL_OUT)
    parser.add_argument("--summary", type=Path, default=DEFAULT_SUMMARY)
    parser.add_argument("--target-per-band", type=int, default=2500)
    parser.add_argument("--seed", type=int, default=1503)
    args = parser.parse_args()

    by_band: dict[int, list[dict]] = defaultdict(list)
    with args.inp.open("r", encoding="utf-8") as f:
        for line in f:
            if line.strip():
                row = json.loads(line)
                by_band[int(row["band"])].append(row)

    rng = random.Random(args.seed)
    fit_all: list[dict] = []
    eval_all: list[dict] = []
    band_stats: dict[str, dict] = {}

    for band in sorted(by_band.keys()):
        rows = by_band[band]
        by_event: dict[str, list[dict]] = defaultdict(list)
        for r in rows:
            by_event[r["event_key"]].append(r)

        events = sorted(by_event.keys())
        if len(events) < 2:
            raise SystemExit(f"Band {band} has fewer than 2 events ({len(events)})")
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
        fit_sample = sample_games_up_to(fit_pool, args.target_per_band, rng)
        eval_sample = sample_games_up_to(eval_pool, args.target_per_band, rng)
        fit_all.extend(fit_sample)
        eval_all.extend(eval_sample)

        band_stats[str(band)] = {
            "total_positions": len(rows),
            "total_events": len(events),
            "fit_pool_positions": len(fit_pool),
            "eval_pool_positions": len(eval_pool),
            "fit_positions": len(fit_sample),
            "eval_positions": len(eval_sample),
            "fit_events": len({r["event_key"] for r in fit_sample}),
            "eval_events": len({r["event_key"] for r in eval_sample}),
            "fit_games": len({r["game_id"] for r in fit_sample}),
            "eval_games": len({r["game_id"] for r in eval_sample}),
        }

    args.fit_out.parent.mkdir(parents=True, exist_ok=True)
    with args.fit_out.open("w", encoding="utf-8") as f:
        for r in fit_all:
            f.write(json.dumps(r) + "\n")
    with args.eval_out.open("w", encoding="utf-8") as f:
        for r in eval_all:
            f.write(json.dumps(r) + "\n")

    summary = {
        "seed": args.seed,
        "target_per_band": args.target_per_band,
        "fit_total": len(fit_all),
        "eval_total": len(eval_all),
        "bands": band_stats,
    }
    args.summary.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    print(json.dumps(summary, indent=2), flush=True)


if __name__ == "__main__":
    main()
