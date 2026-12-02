"""Classical and combined Maia3-23M FT calibration, ported from src/engine/maia/."""

from __future__ import annotations

import math
from typing import Mapping

MAIA_ELOS: tuple[int, ...] = (1800, 2000, 2200, 2400, 2600)
MAIA_DEFAULT_ELO = 2000
MIN_COMBINED_DEPTH = 14

COMBINED_MIN_PROB = 1e-9
COMBINED_MAX_CP = 1000.0
COMBINED_CP_SCALE = 400.0

_MATERIAL_WEIGHTS = {"n": 3, "b": 3, "r": 5, "q": 9}

# Ported verbatim from src/engine/maia/classical-23m-ft.ts
MAIA_CLASSICAL_CALIBRATION_23M_FT: dict[int, tuple[float, float]] = {
    1800: (-0.069, 0.063),
    2000: (-0.151, 0.107),
    2200: (-0.118, -0.138),
    2400: (-0.162, 0.038),
    2600: (-0.121, -0.153),
}

MAIA_COMBINED_CALIBRATION_23M_FT: dict[int, dict[str, tuple[float, ...]]] = {
    1800: {
        "white": (0.4174, 0.2209, 1.8489, 1.4235, -0.8551, 0.5375, -0.5548),
        "black": (0.0194, 0.6666, -1.4461, 1.2982, 1.3705, 0.4790, -0.3156),
    },
    2000: {
        "white": (0.3497, 0.0104, 2.0864, 1.5450, -1.3767, 0.8101, -0.8840),
        "black": (0.0339, 0.4076, -1.6995, 1.1896, 0.7540, 0.4774, -0.5258),
    },
    2200: {
        "white": (0.4218, 0.1436, 2.5046, 1.6071, -1.2201, 0.7321, -0.6653),
        "black": (0.1186, 0.5569, -1.4653, 1.7434, 0.3429, 0.7957, -0.6672),
    },
    2400: {
        "white": (0.2919, 0.2340, 3.3367, 1.6186, -1.6005, 0.6366, -0.8568),
        "black": (0.0565, 0.5100, -2.4184, 2.3606, 1.4414, 0.6223, -0.7338),
    },
    2600: {
        "white": (0.2409, 0.1171, 3.6149, 1.6164, -1.6258, 0.9151, -1.1922),
        "black": (0.0437, 0.5137, -2.9336, 0.5859, 1.7174, 1.0595, -0.9915),
    },
}


def clamp_maia_elo(elo: float | int | None) -> int:
    """Match `clampMaiaElo` in src/engine/maia/protocol.ts."""
    if elo is None or not isinstance(elo, (int, float)) or not math.isfinite(elo):
        return MAIA_DEFAULT_ELO
    best = MAIA_ELOS[0]
    for higher in MAIA_ELOS[1:]:
        if elo >= (best + higher) / 2.0:
            best = higher
    return best


def material_phase(fen: str) -> float:
    """Match `materialPhase` in src/engine/maia/phase.ts."""
    placement = fen.split(" ", 1)[0]
    total = 0
    for ch in placement.lower():
        total += _MATERIAL_WEIGHTS.get(ch, 0)
    return total / 62.0


def _clamp_prob(p: float) -> float:
    return max(COMBINED_MIN_PROB, min(1.0, p))


def _dot(weights: tuple[float, ...], features: list[float]) -> float:
    return sum(w * x for w, x in zip(weights, features))


def calibrate_chances(
    chances: Mapping[str, float],
    fen: str,
    elo: float | int,
) -> dict[str, float]:
    """Match `calibrateChances` + `resolveMaiaRun` (classical mode) in calibration.ts."""
    band = clamp_maia_elo(elo)
    draw_bias, draw_slope = MAIA_CLASSICAL_CALIBRATION_23M_FT[band]
    if draw_bias == 0.0 and draw_slope == 0.0:
        return {
            "white": float(chances["white"]),
            "draw": float(chances["draw"]),
            "black": float(chances["black"]),
        }
    draw = float(chances["draw"]) * math.exp(draw_bias + draw_slope * material_phase(fen))
    w = float(chances["white"])
    b = float(chances["black"])
    total = w + draw + b
    return {"white": w / total, "draw": draw / total, "black": b / total}


def combined_chances(
    maia_raw: Mapping[str, float],
    cp_white: float,
    fen: str,
    band: float | int,
) -> dict[str, float]:
    """Match `combinedChances` in src/engine/maia/calibration.ts."""
    clamped_band = clamp_maia_elo(band)
    row = MAIA_COMBINED_CALIBRATION_23M_FT[clamped_band]

    log_d = math.log(_clamp_prob(float(maia_raw["draw"])))
    log_wd = math.log(_clamp_prob(float(maia_raw["white"]))) - log_d
    log_bd = math.log(_clamp_prob(float(maia_raw["black"]))) - log_d

    finite_cp = cp_white if math.isfinite(cp_white) else 0.0
    cp = max(-COMBINED_MAX_CP, min(COMBINED_MAX_CP, finite_cp))
    e = math.tanh(cp / COMBINED_CP_SCALE)
    phase = material_phase(fen)
    features = [log_wd, log_bd, e, e * e, e * phase, phase, 1.0]

    logit_w = _dot(row["white"], features)
    logit_b = _dot(row["black"], features)
    max_logit = max(0.0, logit_w, logit_b)
    ew = math.exp(logit_w - max_logit)
    ed = math.exp(-max_logit)
    eb = math.exp(logit_b - max_logit)
    total = ew + ed + eb
    return {"white": ew / total, "draw": ed / total, "black": eb / total}


def resolve_maia_chances(
    maia_raw: Mapping[str, float],
    fen: str,
    elo: float | int,
    sf_cp_white: float | None,
    sf_depth: int,
) -> dict[str, float]:
    """Match `resolveMaiaChances` ('classical' mode) in src/engine/maia/calibration.ts."""
    if sf_cp_white is not None and sf_depth >= MIN_COMBINED_DEPTH:
        return combined_chances(maia_raw, sf_cp_white, fen, elo)
    return calibrate_chances(maia_raw, fen, elo)


def expected_score_white(chances: Mapping[str, float]) -> float:
    return float(chances["white"]) + 0.5 * float(chances["draw"])


def expected_score_stm(chances: Mapping[str, float], turn: bool) -> float:
    """Expected score from side-to-move POV (turn=True for White, False for Black)."""
    if turn:
        return float(chances["white"]) + 0.5 * float(chances["draw"])
    return float(chances["black"]) + 0.5 * float(chances["draw"])
