#!/usr/bin/env python3
"""Generate scripts/maia/quantize_23m/report.md from experiment JSON outputs."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

DEFAULT_DATA_DIR = Path("/home/danilo/data/maia/23m")
DEFAULT_OUT = Path(__file__).resolve().parent / "report.md"


def fmt_pct(val: float, ci: list[float]) -> str:
    return f"{val * 100:.2f}% [{ci[0] * 100:.2f}%, {ci[1] * 100:.2f}%]"


def fmt_diff_pp(val: float, ci: list[float]) -> str:
    return f"{val * 100:+.2f} pp [{ci[0] * 100:+.2f}, {ci[1] * 100:+.2f}]"


def fmt_lp(val: float, ci: list[float]) -> str:
    return f"{val:.4f} [{ci[0]:.4f}, {ci[1]:.4f}]"


def fmt_diff_lp(val: float, ci: list[float]) -> str:
    return f"{val:+.4f} [{ci[0]:+.4f}, {ci[1]:+.4f}]"


def fmt_stat_pct(stat: dict) -> str:
    return fmt_pct(stat["mean"], [stat["ci_lo"], stat["ci_hi"]])


def fmt_stat_diff_pp(stat: dict) -> str:
    return fmt_diff_pp(stat["mean"], [stat["ci_lo"], stat["ci_hi"]])


def fmt_stat_lp(stat: dict) -> str:
    return fmt_lp(stat["mean"], [stat["ci_lo"], stat["ci_hi"]])


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=DEFAULT_DATA_DIR)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    args = parser.parse_args()

    sizes = json.loads((args.data_dir / "sizes.json").read_text(encoding="utf-8"))
    int8_sel = json.loads((args.data_dir / "int8_selection.json").read_text(encoding="utf-8"))
    nov = json.loads((args.data_dir / "nov_metrics.json").read_text(encoding="utf-8"))
    rerank = json.loads((args.data_dir / "rerank/rerank_23m_summary.json").read_text(encoding="utf-8"))
    speed_rows = [
        json.loads(l)
        for l in (args.data_dir / "speed_bench_clean.jsonl").read_text(encoding="utf-8").splitlines()
        if l.strip()
    ]

    site_5m_bytes = Path("/home/danilo/data/maia/maia3-5m.onnx").stat().st_size
    lines: list[str] = []
    lines.append("# Maia-3 23M Quantization & Re-Rank Experiment (SIG-1537)\n")
    lines.append(
        "Offline evaluation of whether a quantized Maia-3 23M ONNX model can replace Maia-3 5M on the site, "
        "measuring file size, HumanFish Nov 2026 accuracy, depth-10 Stockfish re-ranking (SIG-1536), "
        "and `onnxruntime-web` 1.31.1 WASM inference speed.\n"
    )

    # 1. File sizes & precision selection
    lines.append("## 1. Model Variants & File Sizes\n")
    lines.append("| Model | Precision | Size (MB) | Size (MiB) | Exact Bytes | Notes |")
    lines.append("| --- | --- | ---: | ---: | ---: | --- |")
    lines.append(
        f"| Maia-3 5M (site) | fp32 | {site_5m_bytes/1e6:.2f} | {site_5m_bytes/1048576:.2f} | {site_5m_bytes:,} | Reference site model |"
    )
    for key, label, note in [
        ("fp32", "fp32", "Exported with `--model maia3-23m`, opset 17, RMSNorm decomposed"),
        ("int8_per_channel", "int8 (per-channel)", "Dynamic MatMul/Gemm QInt8; selected over per-tensor"),
        ("int8_per_tensor", "int8 (per-tensor)", "Dynamic MatMul/Gemm QInt8; dropped after Lumbra fit check"),
        ("fp16", "fp16", "Unsupported in ORT / ORT Web WASM 1.31.1 (Cast type mismatch / no WASM fp16)"),
    ]:
        info = sizes[key]
        lines.append(
            f"| Maia-3 23M | {label} | {info['mb']:.2f} | {info['mib']:.2f} | {info['bytes']:,} | {note} |"
        )

    lines.append("\n### INT8 Granularity Selection (1,000 Non-Nov Lumbra Fit Positions, Classical Mapping)\n")
    lines.append("| Variant | Top-1 | Top-3 | Mean Log-Prob |")
    lines.append("| --- | ---: | ---: | ---: |")
    for key, label in [
        ("23m_fp32_sample", "23M fp32"),
        ("23m_int8_per_channel_sample", "23M int8 (per-channel)"),
        ("23m_int8_per_tensor_sample", "23M int8 (per-tensor)"),
    ]:
        r = int8_sel[key]
        lines.append(f"| {label} | {r['top1']*100:.2f}% | {r['top3']*100:.2f}% | {r['mean_log_prob']:.4f} |")

    # 2. Parity check
    p = nov["parity_23m_onnx_vs_pytorch"]
    lines.append("\n## 2. 23M FP32 ONNX vs PyTorch Parity Check (HumanFish Nov 2026, Raw FIDE)\n")
    lines.append(
        f"- **PyTorch 23M (SIG-1531 `maia3-23m.jsonl`, Raw FIDE):** {p['pytorch_top1']*100:.2f}% "
        f"(mean log-prob `{p['pytorch_mean_log_prob']:.6f}`)\n"
        f"- **ONNX 23M fp32 (Raw FIDE):** {p['onnx_top1']*100:.2f}% "
        f"(mean log-prob `{p['onnx_mean_log_prob']:.6f}`)\n"
        f"- **Difference:** `{p['top1_diff_pp']:+.2f} pp` | **Top-1 move agreement:** `{p['top1_agreement']*100:.2f}%` | "
        f"**Mean |Δ log-prob|:** `{p['mean_abs_log_prob_diff']:.2e}` (max `{p['max_abs_log_prob_diff']:.2e}`)\n"
    )

    # 3. Nov 2026 accuracy
    lines.append("## 3. HumanFish Nov 2026 Accuracy (1,000 Game-Clustered Bootstrap Resamples, Seed 1503)\n")
    model_labels = [
        ("5m_classical", "5M fp32 (classical)", site_5m_bytes / 1e6),
        ("23m_fp32_raw", "23M fp32 (raw FIDE)", sizes["fp32"]["mb"]),
        ("23m_fp32_classical", "23M fp32 (classical)", sizes["fp32"]["mb"]),
        ("23m_int8_classical", "23M int8 (classical)", sizes["int8_per_channel"]["mb"]),
    ]

    for tc in ("overall", "classical", "rapid", "blitz"):
        sl = nov["slices"][tc]
        lines.append(f"### {tc.capitalize()} (N = {sl['n_positions']} positions, {sl['n_games']} games)\n")
        lines.append(
            "| Model | Size (MB) | Top-1 [95% CI] | Top-3 [95% CI] | Mean Log-Prob [95% CI] | Δ Top-1 vs 23M fp32 | Δ Top-1 vs 5M |"
        )
        lines.append("| --- | ---: | --- | --- | --- | --- | --- |")
        d_fp32 = sl["diffs"]["23m_fp32_classical"]
        d_5m = sl["diffs"]["5m_classical"]
        for mk, label, mb in model_labels:
            t1 = fmt_pct(sl["point"][f"{mk}:top1"], sl["ci95"][f"{mk}:top1"])
            t3 = fmt_pct(sl["point"][f"{mk}:top3"], sl["ci95"][f"{mk}:top3"])
            lp = fmt_lp(sl["point"][f"{mk}:log_prob"], sl["ci95"][f"{mk}:log_prob"])
            dfp = "—" if mk == "23m_fp32_classical" else fmt_diff_pp(d_fp32["point"][f"{mk}:top1"], d_fp32["ci95"][f"{mk}:top1"])
            d5 = "—" if mk == "5m_classical" else fmt_diff_pp(d_5m["point"][f"{mk}:top1"], d_5m["ci95"][f"{mk}:top1"])
            lines.append(f"| {label} | {mb:.2f} | {t1} | {t3} | {lp} | {dfp} | {d5} |")
        lines.append("")

    # 4. Stockfish re-rank
    lines.append("## 4. Stockfish Depth-10 Re-Ranking (SIG-1536 Site Mode)\n")
    lines.append("### Fit Constants (Lumbra Fit Half Only, 1800–2600)\n")
    lines.append("| Model | K | Depth | Transform | Scale | `w` |")
    lines.append("| --- | ---: | ---: | --- | ---: | ---: |")
    for mk, label in [("site_5m_base", "Site 5M fp32 (SIG-1536)"), ("23m_fp32", "23M fp32"), ("23m_int8", "23M int8")]:
        c = rerank[mk]["chosen"]
        lines.append(f"| {label} | {c['k']} | {c['depth']} | `{c['transform']}` | {int(c['scale'])} | `{c['w']:.4f}` |")

    lines.append("\n### Lumbra Eval Half Per Band (Event-Clustered 95% CIs)\n")
    lines.append("| Band | Model | Raw Top-1 | Re-ranked Top-1 | Δ Top-1 | Re-ranked Top-3 | Re-ranked Mean LP |")
    lines.append("| --- | --- | --- | --- | --- | --- | --- |")
    for band in ["1800", "2000", "2200", "2400", "2600", "overall"]:
        for mk, label in [("site_5m_base", "5M fp32"), ("23m_fp32", "23M fp32"), ("23m_int8", "23M int8")]:
            st = rerank[mk]["eval_overall"] if band == "overall" else rerank[mk]["eval_bands"][band]
            b_label = "**Overall**" if band == "overall" else band
            lines.append(
                f"| {b_label} | {label} | {fmt_stat_pct(st['raw']['top1'])} | {fmt_stat_pct(st['rerank']['top1'])} | "
                f"{fmt_stat_diff_pp(st['delta']['top1'])} | {fmt_stat_pct(st['rerank']['top3'])} | {fmt_stat_lp(st['rerank']['log_prob'])} |"
            )

    lines.append("\n### HumanFish Nov 2026 Re-Rank Check (Game-Clustered 95% CIs)\n")
    lines.append("| Model | Raw Top-1 | Re-ranked Top-1 | Δ Top-1 | Raw Top-3 | Re-ranked Top-3 | Raw Mean LP | Re-ranked Mean LP |")
    lines.append("| --- | --- | --- | --- | --- | --- | --- | --- |")
    for mk, label in [("site_5m_base", "Site 5M fp32"), ("23m_fp32", "23M fp32"), ("23m_int8", "23M int8")]:
        st = rerank[mk]["nov_check"]
        lines.append(
            f"| {label} | {fmt_stat_pct(st['raw']['top1'])} | {fmt_stat_pct(st['rerank']['top1'])} | "
            f"{fmt_stat_diff_pp(st['delta']['top1'])} | {fmt_stat_pct(st['raw']['top3'])} | "
            f"{fmt_stat_pct(st['rerank']['top3'])} | {fmt_stat_lp(st['raw']['log_prob'])} | {fmt_stat_lp(st['rerank']['log_prob'])} |"
        )

    # 5. Speed
    lines.append("\n## 5. Browser-Runtime Speed (`onnxruntime-web` 1.31.1 WASM in Node, Batch 1, N=100)\n")
    lines.append(
        "| Model | Threads | Load (ms) | Median (ms/pos) | p95 (ms/pos) | Mean (ms/pos) | Est. Phone Median (3x) |"
    )
    lines.append("| --- | ---: | ---: | ---: | ---: | ---: | ---: |")
    for r in speed_rows:
        phone_med = r["median_ms"] * 3.0
        lines.append(
            f"| {r['label']} | {r['threads']} | {r['load_ms']:.1f} | {r['median_ms']:.2f} | "
            f"{r['p95_ms']:.2f} | {r['mean_ms']:.2f} | ~{phone_med:.0f} ms |"
        )
    lines.append(
        "\n> Phone estimate assumes a **3.0x slowdown** vs the x86_64 Node WASM baseline for mid-range mobile devices "
        "(actual mobile latency varies 2x–4x depending on SoC, browser WASM SIMD throughput, and thermal throttling).\n"
    )

    args.out.write_text("\n".join(lines), encoding="utf-8")
    print(f"Wrote {args.out}", flush=True)


if __name__ == "__main__":
    main()
