#!/usr/bin/env python3
"""Analyze calibration of raw 23M-FT vs full Clássico stack, fit temperature, and write report.md."""

from __future__ import annotations

import argparse
from collections import defaultdict
import json
from pathlib import Path
import random
import sys
from typing import Any

import numpy as np

THIS_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(THIS_DIR))

from metrics import (  # noqa: E402
    compute_position_metrics,
    compute_reliability_bins,
    compute_sequence_calibration,
    fit_temperature,
)
from stack import (  # noqa: E402
    apply_temperature,
    extract_rerank_v2_features_from_record,
    full_policy_from_rerank,
    rerank_v2_probs,
)

BANDS = (2000, 2200, 2400, 2600)


def load_joined(maia_path: Path, sf_path: Path) -> list[dict[str, Any]]:
    sf_by_id: dict[str, dict] = {}
    with sf_path.open("r", encoding="utf-8") as f:
        for line in f:
            if line.strip():
                r = json.loads(line)
                sf_by_id[r["id"]] = r

    rows: list[dict[str, Any]] = []
    with maia_path.open("r", encoding="utf-8") as f:
        for line in f:
            if not line.strip():
                continue
            m = json.loads(line)
            s = sf_by_id.get(m["id"])
            if s is None:
                continue
            m["sf"] = s
            rows.append(m)
    return rows


def build_sequences(
    rows: list[dict[str, Any]],
    probs_by_id: dict[str, dict[str, float]],
    target_mode: str,
) -> list[list[tuple[dict[str, float], str, str]]]:
    """Group consecutive same-side moves per game into sequences of length >= 2."""
    by_game_side: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
    for r in rows:
        by_game_side[(r["game_id"], r["side"])].append(r)

    sequences: list[list[tuple[dict[str, float], str, str]]] = []
    for key in sorted(by_game_side.keys()):
        steps = sorted(by_game_side[key], key=lambda x: x["ply"])
        seq: list[tuple[dict[str, float], str, str]] = []
        for r in steps:
            p = probs_by_id[r["id"]]
            if target_mode == "sf_best":
                target = r["sf"]["sf_best"]
            elif target_mode == "model_top1":
                target = max(p.items(), key=lambda kv: (kv[1], kv[0]))[0]
            else:
                raise ValueError(f"Unknown target_mode: {target_mode}")
            if target is None:
                break
            seq.append((p, r["played_uci"], target))
        if len(seq) >= 2:
            sequences.append(seq)
    return sequences


def split_events_50_50(rows: list[dict[str, Any]], seed: int = 1622) -> tuple[list[dict], list[dict]]:
    by_event: dict[str, list[dict]] = defaultdict(list)
    for r in rows:
        by_event[r["event_key"]].append(r)
    events = sorted(by_event.keys())
    rng = random.Random(seed)
    rng.shuffle(events)
    fit_rows: list[dict] = []
    test_rows: list[dict] = []
    for ev in events:
        if len(fit_rows) <= len(test_rows):
            fit_rows.extend(by_event[ev])
        else:
            test_rows.extend(by_event[ev])
    return fit_rows, test_rows


def _fmt_pct(x: float) -> str:
    return f"{100.0 * x:.2f}%"


def _fmt_ratio(x: float) -> str:
    return "n/a" if np.isnan(x) else f"{x:.2f}x"


def pick_concrete_examples(rows: list[dict[str, Any]], full_by_id: dict[str, dict[str, float]], temps: dict[int, float]) -> list[dict]:
    """Pick 3 illustrative held-out positions across bands."""
    examples: list[dict] = []
    # 1. Position where re-rank v2 significantly changes the top move / avoids a blunder
    best_rerank_shift = None
    best_shift_score = -1.0
    # 2. Low-prob (<20%) played move in 2200/2400
    best_low_prob = None
    # 3. High-Elo (2600) sharp position
    best_2600 = None

    for r in rows:
        pid = r["id"]
        raw = r["legal_probs"]
        full = full_by_id[pid]
        played = r["played_uci"]
        sf_best = r["sf"]["sf_best"]
        raw_top1 = max(raw.items(), key=lambda kv: kv[1])[0]
        full_top1 = max(full.items(), key=lambda kv: kv[1])[0]

        if raw_top1 != full_top1 and full_top1 == played and played == sf_best:
            shift = full[played] - raw.get(played, 0.0)
            if shift > best_shift_score:
                best_shift_score = shift
                best_rerank_shift = r

        if best_low_prob is None and r["band"] in (2200, 2400) and 0.05 <= full.get(played, 0.0) <= 0.16 and raw_top1 != played:
            best_low_prob = r

        if best_2600 is None and r["band"] == 2600 and len(r["top5"]) >= 4 and full.get(played, 0.0) >= 0.25 and raw.get(played, 0.0) != full.get(played, 0.0):
            best_2600 = r

    for label, r in [
        ("Re-rank v2 avoids a tactical error", best_rerank_shift),
        ("Low-probability (<20%) move played in practice", best_low_prob),
        ("2600-band position (raw vs re-rank vs temperature)", best_2600),
    ]:
        if r is None:
            continue
        pid = r["id"]
        raw = r["legal_probs"]
        full = full_by_id[pid]
        temp = apply_temperature(full, temps[r["band"]])
        top_moves = sorted(full.items(), key=lambda kv: -kv[1])[:5]
        if r["played_uci"] not in [u for u, _ in top_moves]:
            top_moves.append((r["played_uci"], full[r["played_uci"]]))
        examples.append(
            {
                "label": label,
                "id": pid,
                "band": r["band"],
                "fen": r["fen"],
                "played_uci": r["played_uci"],
                "sf_best": r["sf"]["sf_best"],
                "temperature": temps[r["band"]],
                "moves": [
                    {
                        "uci": u,
                        "raw": raw.get(u, 0.0),
                        "full": full.get(u, 0.0),
                        "temp": temp.get(u, 0.0),
                    }
                    for u, _ in top_moves
                ],
            }
        )
    return examples


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--maia", type=Path, required=True)
    parser.add_argument("--sf", type=Path, required=True)
    parser.add_argument("--weights", type=Path, required=True)
    parser.add_argument("--out-report", type=Path, required=True)
    parser.add_argument("--out-temp", type=Path, required=True)
    parser.add_argument("--out-summary", type=Path, default=None)
    args = parser.parse_args()

    weights = json.loads(args.weights.read_text(encoding="utf-8"))
    rows = load_joined(args.maia, args.sf)
    print(f"Loaded {len(rows)} joined positions", flush=True)

    raw_by_id: dict[str, dict[str, float]] = {}
    full_by_id: dict[str, dict[str, float]] = {}

    for r in rows:
        pid = r["id"]
        sorted_maia = sorted(r["legal_probs"].items(), key=lambda kv: (-kv[1], kv[0]))
        raw_by_id[pid] = dict(sorted_maia)
        cands, feats, cand_log_p, other_mass = extract_rerank_v2_features_from_record(
            fen=r["fen"],
            band=r["band"],
            previous_uci=r["previous_uci"],
            sorted_maia=sorted_maia,
            chances=r["chances"],
            sf_rec=r["sf"],
        )
        cand_probs, other_prob = rerank_v2_probs(weights, feats, cand_log_p, other_mass)
        full_by_id[pid] = full_policy_from_rerank(sorted_maia, cands, cand_probs, other_prob, other_mass)

    by_band: dict[int, list[dict]] = {b: [] for b in BANDS}
    for r in rows:
        if r["band"] in by_band:
            by_band[r["band"]].append(r)

    summary: dict[str, Any] = {"bands": {}}
    temps_all: dict[int, float] = {}
    temps_split: dict[int, float] = {}

    for band in BANDS:
        b_rows = by_band[band]
        raw_probs = [raw_by_id[r["id"]] for r in b_rows]
        full_probs = [full_by_id[r["id"]] for r in b_rows]
        played = [r["played_uci"] for r in b_rows]

        raw_pos = compute_position_metrics(raw_probs, played)
        full_pos = compute_position_metrics(full_probs, played)
        raw_rel = compute_reliability_bins(raw_probs, played)
        full_rel = compute_reliability_bins(full_probs, played)

        raw_seq_sf = compute_sequence_calibration(build_sequences(b_rows, raw_by_id, "sf_best"))
        full_seq_sf = compute_sequence_calibration(build_sequences(b_rows, full_by_id, "sf_best"))
        raw_seq_top1 = compute_sequence_calibration(build_sequences(b_rows, raw_by_id, "model_top1"))
        full_seq_top1 = compute_sequence_calibration(build_sequences(b_rows, full_by_id, "model_top1"))

        # Event-clustered 50/50 split for out-of-sample temperature evaluation
        fit_rows, test_rows = split_events_50_50(b_rows, seed=1622 + band)
        t_split, _ = fit_temperature(
            [full_by_id[r["id"]] for r in fit_rows],
            [r["played_uci"] for r in fit_rows],
        )
        t_all, _ = fit_temperature(full_probs, played)
        temps_split[band] = t_split
        temps_all[band] = t_all

        test_full_probs = [full_by_id[r["id"]] for r in test_rows]
        test_played = [r["played_uci"] for r in test_rows]
        test_temp_probs = [apply_temperature(p, t_split) for p in test_full_probs]
        temp_by_id_test = {r["id"]: apply_temperature(full_by_id[r["id"]], t_split) for r in test_rows}
        full_by_id_test = {r["id"]: full_by_id[r["id"]] for r in test_rows}

        test_before_pos = compute_position_metrics(test_full_probs, test_played)
        test_after_pos = compute_position_metrics(test_temp_probs, test_played)
        test_before_rel = compute_reliability_bins(test_full_probs, test_played)
        test_after_rel = compute_reliability_bins(test_temp_probs, test_played)
        test_before_seq_sf = compute_sequence_calibration(build_sequences(test_rows, full_by_id_test, "sf_best"))
        test_after_seq_sf = compute_sequence_calibration(build_sequences(test_rows, temp_by_id_test, "sf_best"))

        summary["bands"][str(band)] = {
            "n_positions": len(b_rows),
            "n_games": len({r["game_id"] for r in b_rows}),
            "n_events": len({r["event_key"] for r in b_rows}),
            "raw": {"pos": raw_pos, "rel": raw_rel, "seq_sf": raw_seq_sf, "seq_top1": raw_seq_top1},
            "full": {"pos": full_pos, "rel": full_rel, "seq_sf": full_seq_sf, "seq_top1": full_seq_top1},
            "temperature": {
                "T_fit_50pct": t_split,
                "T_all": t_all,
                "n_fit": len(fit_rows),
                "n_test": len(test_rows),
                "test_before": {"pos": test_before_pos, "rel": test_before_rel, "seq_sf": test_before_seq_sf},
                "test_after": {"pos": test_after_pos, "rel": test_after_rel, "seq_sf": test_after_seq_sf},
            },
        }

    examples = pick_concrete_examples(rows, full_by_id, temps_all)
    summary["examples"] = examples

    temp_payload = {
        "version": "maia-temperature-v1",
        "model": "maia3-23m-int8-per-tensor + rerank-v2-23mft-mlp-v1",
        "method": "scalar_temperature_nll",
        "formula": "p_cal(m) = p_full(m)^(1/T) / sum_k p_full(k)^(1/T)",
        "temperatures": {str(b): round(temps_all[b], 4) for b in BANDS},
        "temperatures_50pct_split": {str(b): round(temps_split[b], 4) for b in BANDS},
    }
    args.out_temp.parent.mkdir(parents=True, exist_ok=True)
    args.out_temp.write_text(json.dumps(temp_payload, indent=2) + "\n", encoding="utf-8")

    if args.out_summary:
        args.out_summary.parent.mkdir(parents=True, exist_ok=True)
        args.out_summary.write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")

    write_markdown_report(args.out_report, summary, temp_payload)
    print(f"Wrote {args.out_report} and {args.out_temp}", flush=True)


def write_markdown_report(out_path: Path, summary: dict[str, Any], temp_payload: dict[str, Any]) -> None:
    lines: list[str] = [
        "# SIG-1622: Calibração das Probabilidades do Maia Clássico Completo (Preparação v2)",
        "",
        "## Metodologia e Dados",
        "",
        "- **Dataset**: jogos clássicos OTB da Lumbra (`LumbrasGigabase_OTB_Complete.pgn`, 2010+, `|WhiteElo - BlackElo| <= 150`), estritamente restritos aos `held_events` excluídos do fine-tuning (`test_events.json`) e excluindo também os `4.915` eventos usados no treino do `rerank_v2` (`fit_positions_40k.jsonl`).",
        "- **Amostragem**: `2.500` jogos por faixa Elo (`2000`, `2200`, `2400`, `2600`), `8` lances consecutivos por jogo (`4` de Brancas + `4` de Pretas, iniciando entre o ply `6` e `26`), totalizando **`20.000` posições por faixa (`80.000` posições no total)**.",
        "- **Modelos comparados**:",
        "  1. **Raw 23M-FT**: `maia3-23m-int8-per-tensor.onnx` (sha256 `44f4352f...`) com histórico completo de 8 plies e Elo FIDE bruto de ambos os jogadores (`self_elo`, `oppo_elo`).",
        "  2. **Stack Clássico Completo**: Raw 23M-FT + calibração W/D/L clássica (`MAIA_CLASSICAL_CALIBRATION_23M_FT`) + Stockfish 19 depth-10 (busca irrestrita + MultiPV nos candidatos `v2Candidates`) + MLP `rerank-v2-23mft-mlp-v1`.",
        "  - **Nota sobre a massa fora do top-K**: seguimos exatamente `rerankV2Probs` (`src/engine/maia/rerank-v2.ts` / `scripts/maia/rerank_v2/models.py`), onde o softmax inclui o logit `log(otherMass)` e a probabilidade residual `otherProb` é distribuída proporcionalmente às probabilidades brutas do Maia para os lances fora de `v2Candidates`.",
        "",
        "## 1. Log Loss, Top-1 e Top-3 por Faixa Elo",
        "",
        "| Faixa | N (posições / jogos) | Raw 23M-FT Log Loss | Stack Completo Log Loss | Δ Log Loss | Raw Top-1 | Full Top-1 | Raw ECE | Full ECE |",
        "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ]

    for b in BANDS:
        bd = summary["bands"][str(b)]
        rp, fp = bd["raw"]["pos"], bd["full"]["pos"]
        rr, fr = bd["raw"]["rel"], bd["full"]["rel"]
        lines.append(
            f"| {b} | {bd['n_positions']:,} / {bd['n_games']:,} | {rp['log_loss']:.4f} | {fp['log_loss']:.4f} | "
            f"{fp['log_loss'] - rp['log_loss']:+.4f} | {_fmt_pct(rp['top1'])} | {_fmt_pct(fp['top1'])} | "
            f"{100*rr['ece']:.3f}% | {100*fr['ece']:.3f}% |"
        )

    lines.extend(["", "## 2. Curva de Confiabilidade por Faixa de Probabilidade (Destaque < 20%)", ""])
    for b in BANDS:
        bd = summary["bands"][str(b)]
        lines.append(f"### Faixa {b}")
        lines.append("")
        lines.append("| Bin | Raw N | Raw Pred | Raw Obs | Raw Obs/Pred | Full N | Full Pred | Full Obs | Full Obs/Pred |")
        lines.append("| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |")
        for rb, fb in zip(bd["raw"]["rel"]["bins"], bd["full"]["rel"]["bins"]):
            tag = "**" if rb["hi"] <= 0.200001 else ""
            lines.append(
                f"| {tag}{rb['label']}{tag} | {rb['count']:,} | {_fmt_pct(rb['mean_pred'])} | {_fmt_pct(rb['obs_freq'])} | {_fmt_ratio(rb['ratio'])} | "
                f"{fb['count']:,} | {_fmt_pct(fb['mean_pred'])} | {_fmt_pct(fb['obs_freq'])} | {_fmt_ratio(fb['ratio'])} |"
            )
        rb20 = bd["raw"]["rel"]["below_20"]
        fb20 = bd["full"]["rel"]["below_20"]
        lines.append(
            f"| **Agregado < 20%** | {rb20['count']:,} | {_fmt_pct(rb20['mean_pred'])} | {_fmt_pct(rb20['obs_freq'])} | {_fmt_ratio(rb20['obs_freq']/max(rb20['mean_pred'], 1e-12))} | "
            f"{fb20['count']:,} | {_fmt_pct(fb20['mean_pred'])} | {_fmt_pct(fb20['obs_freq'])} | {_fmt_ratio(fb20['obs_freq']/max(fb20['mean_pred'], 1e-12))} |"
        )
        lines.append("")

    lines.extend([
        "## 3. Chance de Achar a Sequência (2–4 Lances Consecutivos do Mesmo Lado)",
        "",
        "Avaliamos o produto das probabilidades previstas `∏ p(lance_alvo_t)` sobre `L ∈ {2, 3, 4}` lances consecutivos do mesmo lado contra a frequência observada de acertar todos os `L` lances. Testamos dois alvos: (a) **Melhor lance do Stockfish (d10)** e (b) **Top-1 do próprio modelo**.",
        "",
        "### Alvo: Melhor lance do Stockfish (d10)",
        "",
        "| Faixa | L | N seqs | Raw Pred | Raw Obs | Raw Obs/Pred | Full Pred | Full Obs | Full Obs/Pred |",
        "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ])
    for b in BANDS:
        bd = summary["bands"][str(b)]
        for L in (2, 3, 4):
            rs = bd["raw"]["seq_sf"][str(L)] if str(L) in bd["raw"]["seq_sf"] else bd["raw"]["seq_sf"][L]
            fs = bd["full"]["seq_sf"][str(L)] if str(L) in bd["full"]["seq_sf"] else bd["full"]["seq_sf"][L]
            lines.append(
                f"| {b} | {L} | {fs['n']:,} | {_fmt_pct(rs['mean_pred'])} | {_fmt_pct(rs['obs_freq'])} | {_fmt_ratio(rs['ratio'])} | "
                f"{_fmt_pct(fs['mean_pred'])} | {_fmt_pct(fs['obs_freq'])} | {_fmt_ratio(fs['ratio'])} |"
            )

    lines.extend([
        "",
        "### Alvo: Top-1 do próprio modelo",
        "",
        "| Faixa | L | N seqs | Raw Pred | Raw Obs | Raw Obs/Pred | Full Pred | Full Obs | Full Obs/Pred |",
        "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ])
    for b in BANDS:
        bd = summary["bands"][str(b)]
        for L in (2, 3, 4):
            rs = bd["raw"]["seq_top1"][str(L)] if str(L) in bd["raw"]["seq_top1"] else bd["raw"]["seq_top1"][L]
            fs = bd["full"]["seq_top1"][str(L)] if str(L) in bd["full"]["seq_top1"] else bd["full"]["seq_top1"][L]
            lines.append(
                f"| {b} | {L} | {fs['n']:,} | {_fmt_pct(rs['mean_pred'])} | {_fmt_pct(rs['obs_freq'])} | {_fmt_ratio(rs['ratio'])} | "
                f"{_fmt_pct(fs['mean_pred'])} | {_fmt_pct(fs['obs_freq'])} | {_fmt_ratio(fs['ratio'])} |"
            )

    lines.extend([
        "",
        "## 4. Calibração por Temperatura por Faixa Elo (Split Out-of-Sample 50/50 por Evento)",
        "",
        "Ajustamos uma temperatura escalar `T` por faixa (`p_cal ∝ p_full^(1/T)`) na metade dos eventos e avaliamos na outra metade (eventos disjuntos).",
        "",
        "| Faixa | T (50% fit) | T (100% export) | Log Loss Antes | Log Loss Depois | <20% Pred->Obs (Antes) | <20% Pred->Obs (Depois) | Seq SF L=3 Pred->Obs (Antes) | Seq SF L=3 Pred->Obs (Depois) |",
        "| --- | ---: | ---: | ---: | ---: | --- | --- | --- | --- |",
    ])
    for b in BANDS:
        td = summary["bands"][str(b)]["temperature"]
        bef = td["test_before"]
        aft = td["test_after"]
        b20 = bef["rel"]["below_20"]
        a20 = aft["rel"]["below_20"]
        bs3 = bef["seq_sf"][str(3)] if str(3) in bef["seq_sf"] else bef["seq_sf"][3]
        as3 = aft["seq_sf"][str(3)] if str(3) in aft["seq_sf"] else aft["seq_sf"][3]
        lines.append(
            f"| {b} | {td['T_fit_50pct']:.4f} | {td['T_all']:.4f} | "
            f"{bef['pos']['log_loss']:.4f} | {aft['pos']['log_loss']:.4f} | "
            f"{_fmt_pct(b20['mean_pred'])} -> {_fmt_pct(b20['obs_freq'])} | "
            f"{_fmt_pct(a20['mean_pred'])} -> {_fmt_pct(a20['obs_freq'])} | "
            f"{_fmt_pct(bs3['mean_pred'])} -> {_fmt_pct(bs3['obs_freq'])} | "
            f"{_fmt_pct(as3['mean_pred'])} -> {_fmt_pct(as3['obs_freq'])} |"
        )

    lines.extend(["", "## 5. Exemplos Concretos", ""])
    for idx, ex in enumerate(summary["examples"], 1):
        lines.extend([
            f"### Exemplo {idx}: {ex['label']} (Faixa {ex['band']}, `{ex['id']}`)",
            "",
            f"- **FEN**: `{ex['fen']}`",
            f"- **Lance jogado**: `{ex['played_uci']}` | **Stockfish d10 best**: `{ex['sf_best']}` | **T**: `{ex['temperature']:.4f}`",
            "",
            "| Lance | Raw 23M-FT | Stack Completo | Pós-Temperatura | Jogado? |",
            "| --- | ---: | ---: | ---: | :---: |",
        ])
        for m in ex["moves"]:
            played_mark = "✓" if m["uci"] == ex["played_uci"] else ""
            lines.append(
                f"| `{m['uci']}` | {_fmt_pct(m['raw'])} | {_fmt_pct(m['full'])} | {_fmt_pct(m['temp'])} | {played_mark} |"
            )
        lines.append("")

    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text("\n".join(lines) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
