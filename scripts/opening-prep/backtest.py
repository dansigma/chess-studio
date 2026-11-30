#!/usr/bin/env python3
"""Prepare or score the chronological Base XD opponent-prep backtest."""

import argparse
from collections import Counter, defaultdict
from datetime import date
import gzip
import hashlib
from itertools import product
import json
import math
from pathlib import Path
from random import Random
from statistics import mean

import chess

from book import book_key

BANDS = (2000, 2200, 2400, 2600)
HALF_LIVES = (12, 18)
GRID = tuple(product((1, 3, 10, 30), (0, 0.25, 0.5, 0.75, 1), HALF_LIVES))
THRESHOLDS = (0.25, 0.5, 1, 2)


def band(elo):
    return min(BANDS, key=lambda value: abs(elo - value))


def read_rows(path):
    opener = gzip.open if path.suffix == ".gz" else open
    with opener(path, "rt") as stream:
        yield from map(json.loads, stream)


def write(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, allow_nan=False) + "\n")


def key_of(board):
    return f"{book_key(board):016x}"


def game_moves(game):
    board = chess.Board()
    color = chess.BLACK if game["color"] else chess.WHITE
    history = []
    seen = set()
    for ply, san in enumerate(game["san"], 1):
        move = board.parse_san(san)
        if board.turn == color:
            key = key_of(board)
            if key not in seen:
                seen.add(key)
                yield {
                    "ply": ply, "key": key, "move": move.uci(), "path": list(history),
                    "legal": sorted(candidate.uci() for candidate in board.legal_moves),
                }
        history.append(move.uci())
        board.push(move)


def pick(rows, size, seed, name):
    def rank(row):
        token = f"{seed}:{name}:{row['player']}:{row['game']}:{row['ply']}"
        return hashlib.sha256(token.encode()).digest()

    return sorted(rows, key=rank)[:size] if size else rows


def sample_games(roster, cutoff, seed, validation_size, test_size, risk_size, asym_size):
    result = []
    for player in roster:
        groups = defaultdict(list)
        counts = defaultdict(Counter)
        for game in player["games"]:
            rows = list(game_moves(game))
            played_on = date.fromisoformat(game["date"])
            if (played_on <= cutoff) != (game["split"] == "train"):
                raise ValueError(f"Game {game['id']} disagrees with the training cutoff")
            if game["split"] == "train":
                age = (cutoff - played_on).days / (365.2425 / 12)
                for row in rows:
                    for half in HALF_LIVES:
                        counts[row["key"], half][row["move"]] += 2 ** (-age / half)
            else:
                for row in rows:
                    groups[game["split"]].append({
                        **row, "player": player["id"], "volume": player["volume"], "game": game["id"],
                        "elo": game["elo"], "other": game["other"], "split": game["split"],
                    })
        validation = pick(groups["validation"], validation_size, seed, "validation")
        test = pick(groups["test"], test_size, seed, "test")
        risk = {(row["game"], row["ply"]) for row in pick(test, risk_size, seed, "risk")}
        paired = {(row["game"], row["ply"]) for row in pick(
            [row for row in test if (row["other"] or 0) >= 2000], asym_size, seed, "asym")}
        for row in validation + test:
            observation_id = row["game"], row["ply"]
            row.update({
                "risk": row["split"] == "test" and observation_id in risk,
                "paired": row["split"] == "test" and observation_id in paired,
                "own": {str(half): dict(counts[row["key"], half]) for half in HALF_LIVES},
            })
            result.append(row)
    return result


def load_table(path, keys):
    rows = read_rows(path)
    header = next(rows)
    if (header["format"] != "opening-prep-v1" or header["stockfish"]["depth"] != 18
            or header["stockfish"]["multipv"] != 5 or tuple(header["maia"]["ft"]["bands"]) != BANDS):
        raise ValueError("Expected the depth-18, MultiPV-5, 2000+ opening-prep table")
    return header, {row["key"]: row for row in rows if row["key"] in keys}


def prepare(args):
    args.work.mkdir(parents=True, exist_ok=True)
    roster = list(read_rows(args.roster))
    rows = sample_games(roster, date.fromisoformat(args.cutoff), args.seed,
                        args.validation, args.test, args.risk, args.asym)
    keys = sorted({row["key"] for row in rows})
    header, table = load_table(args.table, set(keys))
    requests = {}
    for row in rows:
        key = row["key"]
        if key in table and not row["risk"] and not row["paired"]:
            continue
        if key not in requests:
            requests[key] = {
                "key": key, "path": row["path"], "risk": False, "pairs": [],
                "stockfish": table.get(key, {}).get("stockfish"),
            }
        job = requests[key]
        if (len(row["path"]), row["path"]) < (len(job["path"]), job["path"]):
            job["path"] = row["path"]
        job["risk"] |= row["risk"]
        if row["paired"]:
            pair = [row["elo"], row["other"]]
            if pair not in job["pairs"]:
                job["pairs"].append(pair)
    write(args.work / "players.json", [
        {**{key: value for key, value in player.items() if key != "games"},
         "games": dict(Counter(game["split"] for game in player["games"]))}
        for player in roster
    ])
    write(args.work / "rows.json", rows)
    write(args.work / "keys.json", keys)
    write(args.work / "jobs.json", {
        "stockfish": header["stockfish"]["sha256"], "ft": header["maia"]["ft"]["sha256"],
        "positions": [requests[key] for key in sorted(requests)],
    })
    write(args.work / "split.json", {"cutoff": args.cutoff, "seed": args.seed})
    print(f"{len(rows)} moves, {len(keys)} keys, {len(keys) - len(table)} off-table, "
          f"{len(requests)} jobs ({sum(job['risk'] for job in requests.values())} full-risk keys)")


def uniform(legal):
    return {move: 1 / len(legal) for move in legal}


def empirical(counts, legal):
    if set(counts) - set(legal):
        raise ValueError("Counts contain illegal moves")
    total = sum(counts.values())
    return {move: counts.get(move, 0) / total for move in legal} if total else uniform(legal)


def maia_policy(record, legal):
    saved = dict(record["policy"])
    if set(saved) - set(legal):
        raise ValueError("Maia contains illegal moves")
    omitted = set(legal) - saved.keys()
    tail = max(0, 1 - sum(saved.values())) / len(omitted) if omitted else 0
    return empirical({**saved, **dict.fromkeys(omitted, tail)}, legal)


def blend(own, k, w, master, maia):
    total = sum(own.values())
    return {move: (own.get(move, 0) + k * (w * master[move] + (1 - w) * prob)) / (total + k)
            for move, prob in maia.items()}


def observation(policy, played):
    move, confidence = min(policy.items(), key=lambda pair: (-pair[1], pair[0]))
    return -math.log(max(1e-12, policy[played])), int(move == played), confidence


def metrics(values):
    bins = defaultdict(list)
    for loss, hit, confidence in values:
        bins[min(9, int(confidence * 10))].append((hit, confidence))
    return {
        "n": len(values), "loss": mean(loss for loss, _, _ in values),
        "top1": mean(hit for _, hit, _ in values),
        "ece": sum(abs(sum(hit - confidence for hit, confidence in group)) for group in bins.values()) / len(values),
    }


def expected(wdl):
    return (2 * wdl[0] + wdl[1]) / 2000


def matched_lift(rows, field, threshold=None):
    strata = defaultdict(list)
    for row in rows:
        strata[row["stratum"]].append(row)
    treated = control = cases = used = 0
    for group in strata.values():
        if threshold is None:
            # Fractional rank mass makes the top decile exact within each stratum,
            # and splits score ties without using the outcomes.
            top = len(group) / 10
            scores = sorted((row[field] for row in group), reverse=True)
            boundary = scores[math.ceil(top) - 1]
            fraction = (top - sum(score > boundary for score in scores)) / scores.count(boundary)
            weights = [1 if row[field] > boundary else fraction if row[field] == boundary else 0
                       for row in group]
        else:
            weights = [int(row[field] < threshold) for row in group]
        exposed = sum(weights)
        unexposed = len(group) - exposed
        if not exposed or not unexposed or len(group) < 2:
            continue
        errors = sum(weight * row["error"] for weight, row in zip(weights, group))
        treated += errors
        control += exposed * (sum(row["error"] for row in group) - errors) / unexposed
        cases += exposed
        used += 1
    return {
        "strata": used, "exposed": cases, "rate": treated / cases if cases else None,
        "matched_control": control / cases if cases else None,
        "lift": treated / control if control else None,
    }



def policies(row, engine_row, table_row, book):
    record = (table_row or engine_row)["maia"][str(band(row["elo"]))]
    return maia_policy(record, row["legal"]), empirical(book, row["legal"])


def risk_row(row, base, extra, maia, selected, half):
    top = sorted((expected(line["wdl"]) for line in base), reverse=True)
    best = top[0]
    values = {line["uci"]: expected(line["wdl"]) for line in base + extra}
    if set(values) != set(row["legal"]):
        raise ValueError(f"Incomplete legal-move evaluation for {row['key']}")
    # Quantize to the native half-per-mille resolution before the threshold.
    regrets = {move: max(0, round((best - value) * 2000)) / 2000 for move, value in values.items()}
    realised = regrets[row["move"]]
    return {
        "player": row["player"], "ply": row["ply"], "volume": row["volume"], "band": band(row["elo"]),
        "stratum": ((row["ply"] - 1) // 10, band(row["elo"]), sum(best >= edge for edge in (0.45, 0.55, 0.65))),
        "gap": round(best - top[1], 5) if len(top) > 1 else 0,
        "maia": sum(maia[move] * regret for move, regret in regrets.items()),
        "blend": sum(selected[move] * regret for move, regret in regrets.items()),
        "own": sum(row["own"][str(half)].values()), "realised": realised, "error": realised >= 0.10,
        "above_unrestricted_best": sum(value > best for value in values.values()),
    }


def risk_summary(rows):
    return {
        "n": len(rows), "errors": sum(row["error"] for row in rows),
        "realised": mean(row["realised"] for row in rows),
        "above_unrestricted_best": sum(row["above_unrestricted_best"] for row in rows),
        "top_decile": {field: matched_lift(rows, field) for field in ("gap", "maia", "blend")},
        "mean_prediction": {field: mean(row[field] for row in rows) for field in ("maia", "blend")},
        "mae": {field: mean(abs(row[field] - row["realised"]) for row in rows) for field in ("maia", "blend")},
        "out_of_prep": {str(t): matched_lift(rows, "own", t) for t in THRESHOLDS},
    }


def regret_calibration(rows, field):
    groups = defaultdict(list)
    edges = (0.025, 0.05, 0.10, 0.20)
    for row in rows:
        groups[sum(row[field] >= edge for edge in edges)].append(row)
    boundaries = (0, *edges, 1)
    return [
        {
            "min": boundaries[index], "max": boundaries[index + 1], "n": len(group),
            "predicted": mean(row[field] for row in group), "realised": mean(row["realised"] for row in group),
        }
        for index, group in sorted(groups.items())
    ]


def clustered_intervals(rows, seed):
    players = defaultdict(list)
    for row in rows:
        players[row["player"]].append(row)
    clusters = list(players.values())
    random = Random(seed)
    selectors = [(field, None) for field in ("gap", "maia", "blend")] + [
        ("own", threshold) for threshold in THRESHOLDS
    ]
    lifts = defaultdict(list)
    for _ in range(1000):
        sample = [row for cluster in random.choices(clusters, k=len(clusters)) for row in cluster]
        for field, threshold in selectors:
            lift = matched_lift(sample, field, threshold)["lift"]
            if lift is not None:
                lifts[field, threshold].append(lift)
    estimates = {}
    for field, threshold in selectors:
        values = sorted(lifts[field, threshold])
        label = field if threshold is None else str(threshold)
        estimates[label] = {
            "replicates": len(values),
            "interval": [values[round(q * (len(values) - 1))] for q in (0.025, 0.975)] if values else None,
        }
    return estimates


def score(args):
    rows = json.loads((args.work / "rows.json").read_text())
    _, table = load_table(args.table, {row["key"] for row in rows})
    book = json.loads(args.counts.read_text())
    split = json.loads((args.work / "split.json").read_text())
    if not book["used"] or book["cutoff"] != split["cutoff"]:
        raise ValueError("Expected a nonempty book from the training cutoff")
    results = read_rows(args.engine)
    jobs_hash = hashlib.sha256((args.work / "jobs.json").read_bytes()).hexdigest()
    if next(results)["jobs_sha256"] != jobs_hash:
        raise ValueError("Engine results belong to another run")
    engine = {row["key"]: row for row in results}
    jobs = json.loads((args.work / "jobs.json").read_text())["positions"]
    if engine.keys() != {job["key"] for job in jobs}:
        raise ValueError("Engine results are incomplete")

    validation = defaultdict(list)
    test = []
    for row in rows:
        key = row["key"]
        counts = book["counts"][key]
        maia, master = policies(row, engine.get(key), table.get(key), counts)
        prior_book = master if counts else maia
        own = {half: row["own"][str(half)] for half in HALF_LIVES}
        if row["split"] == "validation":
            for k, w, half in GRID:
                forecast = blend(own[half], k, w, prior_book, maia)
                validation[k, w, half].append(observation(forecast, row["move"]))
        else:
            test.append((row, maia, master, prior_book, own))
    grid = {params: metrics(values) for params, values in validation.items()}
    selected = min(grid, key=lambda params: (grid[params]["loss"], -grid[params]["top1"], params))
    k, w, half = selected
    measures = defaultdict(lambda: defaultdict(list))
    paired = defaultdict(list)
    risk = []
    for row, maia, master, prior_book, own in test:
        personalized = blend(own[half], k, w, prior_book, maia)
        predictions = {"maia": maia, "master": master, "blend": personalized}
        for h in HALF_LIVES:
            predictions[f"own-{h}"] = empirical(own[h], row["legal"])
        groups = ["all", row["volume"], str(band(row["elo"]))]
        if row["ply"] >= 8:
            groups += [name + "/late" for name in groups]
        for name, policy in predictions.items():
            value = observation(policy, row["move"])
            for group in groups:
                measures[group][name].append(value)
        if row["paired"]:
            pair = engine[row["key"]]["maia"]
            for label, tag in [("equal", f"{row['elo']}/{row['elo']}"),
                               ("asymmetric", f"{row['elo']}/{row['other']}")]:
                value = observation(maia_policy(pair[tag], row["legal"]), row["move"])
                paired[label].append(value)
                if abs(row["elo"] - row["other"]) >= 100:
                    paired[label + "/gap100"].append(value)
        if row["risk"]:
            key = row["key"]
            risk.append(risk_row(row, (table.get(key) or engine[key])["stockfish"],
                                 engine[key]["extra"], maia, personalized, half))
    write(args.work / "metrics.json", {
        "recommended": selected, "validation": [{"params": params, **grid[params]} for params in
                                                  sorted(grid, key=lambda params: grid[params]["loss"])],
        "move_prediction": {
            group: {name: metrics(values) for name, values in models.items()} for group, models in measures.items()
        },
        "maia_check": {label: metrics(values) for label, values in paired.items()},
        "difficulty": risk_summary(risk),
        "difficulty_intervals": clustered_intervals(risk, split["seed"]),
        "regret_calibration": {field: regret_calibration(risk, field) for field in ("maia", "blend")},
        "difficulty_late": risk_summary([row for row in risk if row["ply"] >= 8]),
        "difficulty_groups": {
            str(group): risk_summary(subset)
            for attribute in ("volume", "band")
            for group in sorted({row[attribute] for row in risk})
            if (subset := [row for row in risk if row[attribute] == group])
        },
        "count_book": {key: value for key, value in book.items() if key != "counts"},
        "table_rows": sum(row["key"] in table for row in rows),
        "nonempty_book_rows": sum(bool(book["counts"][row["key"]]) for row in rows),
    })


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    for command in ("prepare", "score"):
        sub = commands.add_parser(command)
        sub.add_argument("--work", type=Path, required=True)
        sub.add_argument("--table", type=Path, required=True)
    prep = commands.choices["prepare"]
    prep.add_argument("--roster", type=Path, required=True)
    prep.add_argument("--cutoff", default="2023-12-31")
    prep.add_argument("--seed", default="1552")
    for name, default in (("validation", 32), ("test", 64), ("risk", 24), ("asym", 8)):
        prep.add_argument(f"--{name}", type=int, default=default, help="rows per player (0 for all)")
    review = commands.choices["score"]
    review.add_argument("--counts", type=Path, required=True)
    review.add_argument("--engine", type=Path, required=True)
    args = parser.parse_args()
    if args.command == "prepare":
        if any(getattr(args, name) < 0 for name in ("validation", "test", "risk", "asym")):
            parser.error("sample sizes must be nonnegative")
        prepare(args)
    else:
        score(args)


if __name__ == "__main__":
    main()
