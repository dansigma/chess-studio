from pathlib import Path

from eval_service.config import load_maia_temperature

REPO_TEMPERATURES = Path(__file__).resolve().parents[2] / "calibration/maia-temperature-v1.json"


def test_reads_per_band_temperatures_from_calibration_file():
    assert load_maia_temperature(REPO_TEMPERATURES, 2600) == 0.9595
    assert load_maia_temperature(REPO_TEMPERATURES, 2000) == 0.9862


def test_missing_file_means_no_scaling(tmp_path):
    assert load_maia_temperature(tmp_path / "missing.json", 2200) == 1.0
