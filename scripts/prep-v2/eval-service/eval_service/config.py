"""Configuration and model/temperature loading for the evaluation service."""

from __future__ import annotations

import hashlib
import json
import os
from dataclasses import dataclass
from pathlib import Path


DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = 8765

BUDGET_DEPTHS: dict[str, int] = {
    "search": 20,
    "deep_leaf": 30,
    "deep": 30,
}

DEFAULT_MULTIPV = 5
DEFAULT_HASH_MB = 64


def _default_stockfish_path() -> Path:
    env = os.environ.get("PREP_V2_STOCKFISH_PATH")
    if env:
        return Path(env)
    desktop_path = Path.home() / "opening-prep/inputs/stockfish-19"
    if desktop_path.exists():
        return desktop_path
    vm_path = Path("/home/danilo/data/stockfish/stockfish-19")
    if vm_path.exists():
        return vm_path
    return desktop_path


def _default_maia_model_path() -> Path:
    env = os.environ.get("PREP_V2_MAIA_MODEL_PATH")
    if env:
        return Path(env)
    desktop_path = Path.home() / "opening-prep/inputs/ft.onnx"
    if desktop_path.exists():
        return desktop_path
    return Path("/home/danilo/data/maia/23m/maia3-23m-int8-per-channel.onnx")


def _default_rerank_weights_path() -> Path:
    env = os.environ.get("PREP_V2_RERANK_WEIGHTS_PATH")
    if env:
        return Path(env)
    service_local = Path(__file__).resolve().parents[1] / "models/rerank-v2-23mft-mlp-v1.json"
    if service_local.exists():
        return service_local
    vm_path = Path("/home/danilo/data/maia/rerank_v2/rerank_v2_23mft_mlp_weights.json")
    if vm_path.exists():
        return vm_path
    return service_local


def _default_temperature_path() -> Path | None:
    env = os.environ.get("PREP_V2_TEMPERATURE_PATH")
    if env:
        return Path(env)
    # In-repo location: scripts/prep-v2/calibration/maia-temperature-v1.json
    repo_candidate = Path(__file__).resolve().parents[2] / "calibration/maia-temperature-v1.json"
    if repo_candidate.exists():
        return repo_candidate
    # Desktop-deployed location: ~/prep-v2/calibration/maia-temperature-v1.json or ~/prep-v2/sig1622/...
    for candidate in (
        Path.home() / "prep-v2/calibration/maia-temperature-v1.json",
        Path.home() / "prep-v2/sig1622/maia-temperature-v1.json",
    ):
        if candidate.exists():
            return candidate
    return None


def _default_cache_db_path() -> Path:
    env = os.environ.get("PREP_V2_CACHE_DB")
    if env:
        return Path(env)
    return Path.home() / "prep-v2/eval-service/cache/eval_cache.sqlite3"


def file_sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def load_maia_temperature(path: Path | None, elo_band: int | None = None) -> float:
    """Load Maia softmax temperature from maia-temperature-v1.json if present, else 1.0."""
    if path is None or not path.exists():
        return 1.0
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return 1.0

    if isinstance(data, (int, float)) and data > 0:
        return float(data)
    if isinstance(data, dict):
        if elo_band is not None:
            for key in ("temperatures", "by_band", "bands", "per_band"):
                sub = data.get(key)
                if isinstance(sub, dict) and str(elo_band) in sub:
                    val = sub[str(elo_band)]
                    if isinstance(val, (int, float)) and val > 0:
                        return float(val)
            if str(elo_band) in data and isinstance(data[str(elo_band)], (int, float)):
                val = float(data[str(elo_band)])
                if val > 0:
                    return val
        for key in ("temperature", "temp", "global", "T"):
            val = data.get(key)
            if isinstance(val, (int, float)) and val > 0:
                return float(val)
    return 1.0


def normalize_budget(budget: str) -> str:
    key = budget.strip().lower()
    if key in ("deep", "deep_leaf", "deep-leaf"):
        return "deep_leaf"
    if key == "search":
        return "search"
    return key


@dataclass(frozen=True)
class ServiceConfig:
    stockfish_path: Path
    maia_model_path: Path
    rerank_weights_path: Path
    temperature_path: Path | None
    cache_db_path: Path
    sf_workers: int = 8
    sf_threads: int = 2
    sf_hash_mb: int = DEFAULT_HASH_MB
    default_multipv: int = DEFAULT_MULTIPV
    maia_device: str = "auto"  # "auto" | "cuda" | "cpu"
    host: str = DEFAULT_HOST
    port: int = DEFAULT_PORT

    @classmethod
    def from_env(cls) -> "ServiceConfig":
        return cls(
            stockfish_path=_default_stockfish_path(),
            maia_model_path=_default_maia_model_path(),
            rerank_weights_path=_default_rerank_weights_path(),
            temperature_path=_default_temperature_path(),
            cache_db_path=_default_cache_db_path(),
            sf_workers=int(os.environ.get("PREP_V2_SF_WORKERS", "8")),
            sf_threads=int(os.environ.get("PREP_V2_SF_THREADS", "2")),
            sf_hash_mb=int(os.environ.get("PREP_V2_SF_HASH_MB", str(DEFAULT_HASH_MB))),
            default_multipv=int(os.environ.get("PREP_V2_MULTIPV", str(DEFAULT_MULTIPV))),
            maia_device=os.environ.get("PREP_V2_MAIA_DEVICE", "auto"),
            host=os.environ.get("PREP_V2_HOST", DEFAULT_HOST),
            port=int(os.environ.get("PREP_V2_PORT", str(DEFAULT_PORT))),
        )
