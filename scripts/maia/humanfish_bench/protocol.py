#!/usr/bin/env python3
"""Protocol loader and validator for HumanFish-style move-prediction benchmarks."""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[3]
ISO_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")

REQUIRED_TOP_KEYS = {
    "schema_version",
    "name",
    "window",
    "eligibility",
    "target",
    "sampler",
    "metrics",
    "statistics",
    "win_criterion",
    "reports",
    "contamination",
    "finalists",
    "paths",
}


FIXED_ELIGIBILITY: dict[str, Any] = {
    "require_both_elos": True,
    "require_any_clock": True,
    "variant_must_be_standard": True,
    "disallow_non_starting_fen": True,
    "deduplicate": True,
    "dedup_key": ["date", "white_norm", "black_norm", "moves_uci"],
}

REQUIRED_PATH_KEYS = {
    "raw_dir",
    "positions",
    "summary",
    "pgn_source",
    "contamination",
    "preds_dir",
    "metrics_json",
    "report",
}


def iso_to_pgn_date(iso_date: str) -> str:
    """Convert YYYY-MM-DD to PGN YYYY.MM.DD format."""
    if not ISO_DATE_RE.match(iso_date):
        raise ValueError(f"Expected YYYY-MM-DD date, got {iso_date!r}")
    return iso_date.replace("-", ".")


def resolve_protocol_path(raw: str) -> Path:
    """Resolve a path from a protocol file (relative paths resolve from repo root)."""
    p = Path(raw)
    return p if p.is_absolute() else (REPO_ROOT / p)


def _require_keys(obj: dict[str, Any], keys: set[str], ctx: str) -> None:
    missing = keys - set(obj.keys())
    if missing:
        raise ValueError(f"Protocol {ctx} missing required keys: {sorted(missing)}")


def _is_int(val: Any) -> bool:
    """True for a real int (bool is an int subclass in Python, so reject it)."""
    return isinstance(val, int) and not isinstance(val, bool)


def _require_iso_date(val: Any, ctx: str) -> None:
    if not isinstance(val, str) or not ISO_DATE_RE.match(val):
        raise ValueError(f"Protocol {ctx} must be YYYY-MM-DD, got {val!r}")


def validate_protocol(proto: dict[str, Any]) -> None:
    """Validate a benchmark protocol dictionary; raises ValueError on schema errors."""
    if not isinstance(proto, dict):
        raise ValueError("Protocol must be a JSON object")
    _require_keys(proto, REQUIRED_TOP_KEYS, "root")

    if not isinstance(proto["schema_version"], str) or not proto["schema_version"]:
        raise ValueError("Protocol schema_version must be a non-empty string")
    if not isinstance(proto["name"], str) or not proto["name"]:
        raise ValueError("Protocol name must be a non-empty string")

    window = proto["window"]
    _require_keys(window, {"start_date", "end_date", "date_tags"}, "window")
    _require_iso_date(window["start_date"], "window.start_date")
    _require_iso_date(window["end_date"], "window.end_date")
    if window["start_date"] > window["end_date"]:
        raise ValueError("Protocol window.start_date must be <= window.end_date")
    if not isinstance(window["date_tags"], list) or not window["date_tags"]:
        raise ValueError("Protocol window.date_tags must be a non-empty list")

    elig = proto["eligibility"]
    _require_keys(
        elig,
        {
            "min_elo",
            "max_elo",
            "min_plies",
            "min_clock_frac",
            "exclude_variants_and_engines",
            "engine_or_variant_keywords",
            "deduplicate",
        },
        "eligibility",
    )
    if not (_is_int(elig["min_elo"]) and _is_int(elig["max_elo"])):
        raise ValueError("Protocol eligibility min_elo/max_elo must be ints")
    if not (0 < elig["min_elo"] <= elig["max_elo"]):
        raise ValueError("Protocol eligibility requires 0 < min_elo <= max_elo")
    if not _is_int(elig["min_plies"]) or elig["min_plies"] < 1:
        raise ValueError("Protocol eligibility.min_plies must be >= 1")
    if isinstance(elig["min_clock_frac"], bool) or not isinstance(elig["min_clock_frac"], (int, float)) or not (0.0 <= elig["min_clock_frac"] <= 1.0):
        raise ValueError("Protocol eligibility.min_clock_frac must be in [0, 1]")
    if not isinstance(elig["engine_or_variant_keywords"], list):
        raise ValueError("Protocol eligibility.engine_or_variant_keywords must be a list")
    # build_positions.py hard-codes these behaviours. A pre-registered protocol must
    # state them exactly, so the file cannot drift from what the code really does.
    for key, expected in FIXED_ELIGIBILITY.items():
        if elig.get(key) != expected:
            raise ValueError(
                f"Protocol eligibility.{key} must be {expected!r} (fixed in build_positions.py), got {elig.get(key)!r}"
            )

    target = proto["target"]
    _require_keys(target, {"min_tournaments", "min_games", "shortfall_policy", "tournaments"}, "target")
    if not _is_int(target["min_tournaments"]) or target["min_tournaments"] < 1:
        raise ValueError("Protocol target.min_tournaments must be >= 1")
    if not _is_int(target["min_games"]) or target["min_games"] < 1:
        raise ValueError("Protocol target.min_games must be >= 1")
    if not isinstance(target["shortfall_policy"], str) or not target["shortfall_policy"]:
        raise ValueError("Protocol target.shortfall_policy must be a non-empty string")
    if not isinstance(target["tournaments"], list):
        raise ValueError("Protocol target.tournaments must be a list")
    for entry in target["tournaments"]:
        if not (
            isinstance(entry, list)
            and len(entry) == 2
            and isinstance(entry[0], str)
            and isinstance(entry[1], list)
            and all(isinstance(q, str) for q in entry[1])
        ):
            raise ValueError(f"Protocol target.tournaments entries must be [name, [queries...]], got {entry!r}")

    sampler = proto["sampler"]
    _require_keys(sampler, {"method", "start_ply", "n_buckets", "seed"}, "sampler")
    if sampler["method"] != "uniform_bucketed_plies":
        raise ValueError(f"Unsupported sampler.method: {sampler['method']!r}")
    if not _is_int(sampler["start_ply"]) or sampler["start_ply"] < 0:
        raise ValueError("Protocol sampler.start_ply must be >= 0")
    if not _is_int(sampler["n_buckets"]) or sampler["n_buckets"] < 1:
        raise ValueError("Protocol sampler.n_buckets must be >= 1")
    if not isinstance(sampler["seed"], int) or isinstance(sampler["seed"], bool):
        raise ValueError("Protocol sampler.seed must be an int")

    metrics = proto["metrics"]
    _require_keys(metrics, {"primary", "log_prob_floor"}, "metrics")
    if not isinstance(metrics["primary"], list) or not {"top1", "top3", "mean_log_prob"}.issubset(set(metrics["primary"])):
        raise ValueError("Protocol metrics.primary must include top1, top3, mean_log_prob")
    if not isinstance(metrics["log_prob_floor"], (int, float)) or not (0 < metrics["log_prob_floor"] < 1):
        raise ValueError("Protocol metrics.log_prob_floor must be in (0, 1)")

    stats = proto["statistics"]
    _require_keys(stats, {"paired_differences", "baseline_model", "primary_bootstrap", "reference_bootstrap"}, "statistics")
    if not isinstance(stats["paired_differences"], bool):
        raise ValueError("Protocol statistics.paired_differences must be a bool")
    if not isinstance(stats["baseline_model"], str) or not stats["baseline_model"]:
        raise ValueError("Protocol statistics.baseline_model must be a non-empty string")
    for b_key in ("primary_bootstrap", "reference_bootstrap"):
        boot = stats[b_key]
        _require_keys(boot, {"cluster_by", "n_boot", "seed", "ci_level"}, f"statistics.{b_key}")
        if boot["cluster_by"] not in ("tournament", "game"):
            raise ValueError(f"Protocol statistics.{b_key}.cluster_by must be 'tournament' or 'game'")
        if not _is_int(boot["n_boot"]) or boot["n_boot"] < 1:
            raise ValueError(f"Protocol statistics.{b_key}.n_boot must be >= 1")
        if not isinstance(boot["seed"], int) or isinstance(boot["seed"], bool):
            raise ValueError(f"Protocol statistics.{b_key}.seed must be an int")
        # analyze_results.py reports 2.5/97.5 percentiles only.
        if boot["ci_level"] != 0.95:
            raise ValueError(f"Protocol statistics.{b_key}.ci_level must be 0.95 (the only level analyze_results.py computes)")
    if stats["primary_bootstrap"]["cluster_by"] == stats["reference_bootstrap"]["cluster_by"]:
        raise ValueError("Protocol primary_bootstrap and reference_bootstrap must cluster by different units")

    win = proto["win_criterion"]
    _require_keys(win, {"baseline_model", "delta_top1_gt", "tournament_ci95_excludes_zero", "mean_log_prob_not_worse"}, "win_criterion")
    if not isinstance(win["baseline_model"], str) or not win["baseline_model"]:
        raise ValueError("Protocol win_criterion.baseline_model must be a non-empty string")
    if isinstance(win["delta_top1_gt"], bool) or not isinstance(win["delta_top1_gt"], (int, float)):
        raise ValueError("Protocol win_criterion.delta_top1_gt must be numeric")
    if not isinstance(win["tournament_ci95_excludes_zero"], bool):
        raise ValueError("Protocol win_criterion.tournament_ci95_excludes_zero must be bool")
    if not isinstance(win["mean_log_prob_not_worse"], bool):
        raise ValueError("Protocol win_criterion.mean_log_prob_not_worse must be bool")
    # analyze_results.py computes paired deltas against statistics.baseline_model only,
    # so a prospective protocol must use the win criterion's baseline there too.
    if not win.get("retrospective", False) and stats["baseline_model"] != win["baseline_model"]:
        raise ValueError(
            "Protocol statistics.baseline_model must equal win_criterion.baseline_model "
            f"({stats['baseline_model']!r} != {win['baseline_model']!r}) unless win_criterion.retrospective is true"
        )

    reports = proto["reports"]
    if not isinstance(reports, list) or not {"board_only", "broadcast_with_time_control"}.issubset(set(reports)):
        raise ValueError("Protocol reports must include 'board_only' and 'broadcast_with_time_control'")

    contam = proto["contamination"]
    _require_keys(contam, {"cutoff_date", "rule", "checker"}, "contamination")
    _require_iso_date(contam["cutoff_date"], "contamination.cutoff_date")
    # The fast contamination scan keys on the test window, so training data between the
    # cutoff and the window start would slip through if the cutoff came later.
    if contam["cutoff_date"] > window["start_date"]:
        raise ValueError("Protocol contamination.cutoff_date must be on or before window.start_date")
    if not isinstance(contam["rule"], str) or not contam["rule"]:
        raise ValueError("Protocol contamination.rule must be a non-empty string")
    if not isinstance(contam["checker"], str) or not contam["checker"]:
        raise ValueError("Protocol contamination.checker must be a non-empty string")

    fin = proto["finalists"]
    _require_keys(fin, {"max_finalists", "identification", "max_evaluations", "post_evaluation_status"}, "finalists")
    if not _is_int(fin["max_finalists"]) or not (1 <= fin["max_finalists"] <= 2):
        raise ValueError("Protocol finalists.max_finalists must be in [1, 2]")
    if fin["max_evaluations"] != 1:
        raise ValueError("Protocol finalists.max_evaluations must be 1")
    for k in ("identification", "post_evaluation_status"):
        if not isinstance(fin[k], str) or not fin[k]:
            raise ValueError(f"Protocol finalists.{k} must be a non-empty string")

    if not isinstance(proto["paths"], dict):
        raise ValueError("Protocol paths must be an object")
    # Consumers fall back to the November defaults when a key is missing, so every
    # path must be explicit to avoid reading or writing the wrong set.
    _require_keys(proto["paths"], REQUIRED_PATH_KEYS, "paths")
    for key in REQUIRED_PATH_KEYS:
        if not isinstance(proto["paths"][key], str) or not proto["paths"][key]:
            raise ValueError(f"Protocol paths.{key} must be a non-empty string")


def load_protocol(path: Path) -> dict[str, Any]:
    """Load and validate a protocol JSON file."""
    data = json.loads(path.read_text(encoding="utf-8"))
    validate_protocol(data)
    return data
