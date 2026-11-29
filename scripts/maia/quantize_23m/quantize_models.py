#!/usr/bin/env python3
"""Quantize Maia-3 23M FP32 ONNX to INT8 (per-channel & per-tensor) and FP16."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import onnx
from onnxconverter_common import float16
from onnxruntime.quantization import QuantType, quantize_dynamic

DEFAULT_INPUT = Path("/home/danilo/data/maia/23m/maia3-23m-fp32.onnx")
DEFAULT_OUT_DIR = Path("/home/danilo/data/maia/23m")


def file_size_info(path: Path) -> dict[str, float | int | str]:
    size_bytes = path.stat().st_size
    return {
        "path": str(path),
        "bytes": size_bytes,
        "mb": round(size_bytes / 1e6, 2),
        "mib": round(size_bytes / (1024 * 1024), 2),
    }


def quantize_all(input_path: Path, out_dir: Path, skip_fp16: bool = False) -> dict:
    out_dir.mkdir(parents=True, exist_ok=True)
    results: dict[str, dict] = {"fp32": file_size_info(input_path)}

    for label, per_channel in [("int8_per_channel", True), ("int8_per_tensor", False)]:
        out_path = out_dir / f"maia3-23m-{label.replace('_', '-')}.onnx"
        print(f"Quantizing {label} -> {out_path}...", flush=True)
        quantize_dynamic(
            model_input=str(input_path),
            model_output=str(out_path),
            op_types_to_quantize=["MatMul", "Gemm"],
            per_channel=per_channel,
            weight_type=QuantType.QInt8,
        )
        results[label] = file_size_info(out_path)

    if not skip_fp16:
        fp16_path = out_dir / "maia3-23m-fp16.onnx"
        print(f"Converting fp16 -> {fp16_path}...", flush=True)
        model = onnx.load(str(input_path))
        model_fp16 = float16.convert_float_to_float16(model, keep_io_types=True)
        onnx.save(model_fp16, str(fp16_path))
        results["fp16"] = file_size_info(fp16_path)

    return results


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, default=DEFAULT_INPUT)
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_OUT_DIR)
    parser.add_argument("--skip-fp16", action="store_true")
    args = parser.parse_args()

    results = quantize_all(args.input, args.out_dir, skip_fp16=args.skip_fp16)
    summary_path = args.out_dir / "sizes.json"
    summary_path.write_text(json.dumps(results, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(results, indent=2))


if __name__ == "__main__":
    main()
