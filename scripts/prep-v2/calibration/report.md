# SIG-1622: Calibração das Probabilidades do Maia Clássico Completo (Preparação v2)

## Metodologia e Dados

- **Dataset**: jogos clássicos OTB da Lumbra (`LumbrasGigabase_OTB_Complete.pgn`, 2010+, `|WhiteElo - BlackElo| <= 150`), estritamente restritos aos `held_events` excluídos do fine-tuning (`test_events.json`) e excluindo também os `4.915` eventos usados no treino do `rerank_v2` (`fit_positions_40k.jsonl`).
- **Amostragem**: `2.500` jogos por faixa Elo (`2000`, `2200`, `2400`, `2600`), `8` lances consecutivos por jogo (`4` de Brancas + `4` de Pretas, iniciando entre o ply `6` e `26`), totalizando **`20.000` posições por faixa (`80.000` posições no total)**.
- **Modelos comparados**:
  1. **Raw 23M-FT**: `maia3-23m-int8-per-tensor.onnx` (sha256 `44f4352f...`) com histórico completo de 8 plies e Elo FIDE bruto de ambos os jogadores (`self_elo`, `oppo_elo`).
  2. **Stack Clássico Completo**: Raw 23M-FT + calibração W/D/L clássica (`MAIA_CLASSICAL_CALIBRATION_23M_FT`) + Stockfish 19 depth-10 (busca irrestrita + MultiPV nos candidatos `v2Candidates`) + MLP `rerank-v2-23mft-mlp-v1`.
  - **Nota sobre a massa fora do top-K**: seguimos exatamente `rerankV2Probs` (`src/engine/maia/rerank-v2.ts` / `scripts/maia/rerank_v2/models.py`), onde o softmax inclui o logit `log(otherMass)` e a probabilidade residual `otherProb` é distribuída proporcionalmente às probabilidades brutas do Maia para os lances fora de `v2Candidates`.

## 1. Log Loss, Top-1 e Top-3 por Faixa Elo

| Faixa | N (posições / jogos) | Raw 23M-FT Log Loss | Stack Completo Log Loss | Δ Log Loss | Raw Top-1 | Full Top-1 | Raw ECE | Full ECE |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 2000 | 20,000 / 2,500 | 1.1815 | 1.1537 | -0.0278 | 59.50% | 60.17% | 0.044% | 0.037% |
| 2200 | 20,000 / 2,500 | 1.0933 | 1.0513 | -0.0420 | 61.98% | 63.28% | 0.061% | 0.057% |
| 2400 | 20,000 / 2,500 | 1.0508 | 0.9884 | -0.0623 | 63.91% | 65.94% | 0.028% | 0.031% |
| 2600 | 20,000 / 2,500 | 1.0390 | 0.9550 | -0.0841 | 63.53% | 66.49% | 0.030% | 0.066% |

## 2. Curva de Confiabilidade por Faixa de Probabilidade (Destaque < 20%)

### Faixa 2000

| Bin | Raw N | Raw Pred | Raw Obs | Raw Obs/Pred | Full N | Full Pred | Full Obs | Full Obs/Pred |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **0-1%** | 600,862 | 0.07% | 0.06% | 0.81x | 604,552 | 0.07% | 0.06% | 0.81x |
| **1-2%** | 25,458 | 1.44% | 1.33% | 0.93x | 25,397 | 1.44% | 1.33% | 0.93x |
| **2-5%** | 29,743 | 3.25% | 3.22% | 0.99x | 28,996 | 3.23% | 3.34% | 1.03x |
| **5-10%** | 19,714 | 7.16% | 7.14% | 1.00x | 18,045 | 7.14% | 7.48% | 1.05x |
| **10-20%** | 16,924 | 14.30% | 14.31% | 1.00x | 15,805 | 14.34% | 14.40% | 1.00x |
| 20-30% | 8,573 | 24.54% | 24.05% | 0.98x | 8,196 | 24.60% | 24.80% | 1.01x |
| 30-50% | 9,386 | 38.88% | 39.18% | 1.01x | 9,089 | 38.82% | 38.59% | 0.99x |
| 50-70% | 5,228 | 59.32% | 60.50% | 1.02x | 5,298 | 59.27% | 59.49% | 1.00x |
| 70-100% | 6,434 | 86.48% | 87.53% | 1.01x | 6,944 | 87.03% | 86.95% | 1.00x |
| **Agregado < 20%** | 692,701 | 0.81% | 0.79% | 0.98x | 692,795 | 0.76% | 0.76% | 1.00x |

### Faixa 2200

| Bin | Raw N | Raw Pred | Raw Obs | Raw Obs/Pred | Full N | Full Pred | Full Obs | Full Obs/Pred |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **0-1%** | 605,578 | 0.06% | 0.05% | 0.78x | 609,726 | 0.06% | 0.05% | 0.77x |
| **1-2%** | 22,329 | 1.44% | 1.25% | 0.87x | 22,506 | 1.43% | 1.35% | 0.94x |
| **2-5%** | 26,948 | 3.23% | 2.98% | 0.92x | 25,919 | 3.22% | 3.07% | 0.95x |
| **5-10%** | 17,885 | 7.16% | 7.38% | 1.03x | 15,917 | 7.14% | 7.22% | 1.01x |
| **10-20%** | 15,595 | 14.34% | 14.39% | 1.00x | 14,162 | 14.34% | 14.37% | 1.00x |
| 20-30% | 7,757 | 24.53% | 25.83% | 1.05x | 7,445 | 24.59% | 26.00% | 1.06x |
| 30-50% | 8,729 | 38.91% | 39.58% | 1.02x | 8,586 | 39.03% | 40.00% | 1.02x |
| 50-70% | 5,237 | 59.25% | 59.50% | 1.00x | 5,333 | 59.40% | 59.23% | 1.00x |
| 70-100% | 7,482 | 87.11% | 86.74% | 1.00x | 7,946 | 87.50% | 86.85% | 0.99x |
| **Agregado < 20%** | 688,335 | 0.74% | 0.72% | 0.97x | 688,230 | 0.68% | 0.66% | 0.97x |

### Faixa 2400

| Bin | Raw N | Raw Pred | Raw Obs | Raw Obs/Pred | Full N | Full Pred | Full Obs | Full Obs/Pred |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **0-1%** | 614,203 | 0.06% | 0.05% | 0.89x | 618,705 | 0.06% | 0.05% | 0.88x |
| **1-2%** | 20,814 | 1.43% | 1.46% | 1.02x | 20,599 | 1.43% | 1.33% | 0.93x |
| **2-5%** | 24,407 | 3.25% | 3.16% | 0.97x | 23,685 | 3.22% | 3.23% | 1.00x |
| **5-10%** | 16,693 | 7.17% | 7.52% | 1.05x | 14,545 | 7.15% | 7.10% | 0.99x |
| **10-20%** | 14,788 | 14.29% | 14.28% | 1.00x | 13,312 | 14.38% | 14.09% | 0.98x |
| 20-30% | 7,373 | 24.59% | 24.58% | 1.00x | 7,010 | 24.59% | 24.62% | 1.00x |
| 30-50% | 8,361 | 38.92% | 38.52% | 0.99x | 8,141 | 39.16% | 39.32% | 1.00x |
| 50-70% | 5,169 | 59.56% | 60.28% | 1.01x | 5,297 | 59.46% | 61.22% | 1.03x |
| 70-100% | 8,113 | 87.60% | 87.56% | 1.00x | 8,627 | 87.88% | 87.83% | 1.00x |
| **Agregado < 20%** | 690,905 | 0.69% | 0.69% | 1.00x | 690,846 | 0.63% | 0.62% | 0.98x |

### Faixa 2600

| Bin | Raw N | Raw Pred | Raw Obs | Raw Obs/Pred | Full N | Full Pred | Full Obs | Full Obs/Pred |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **0-1%** | 610,086 | 0.05% | 0.05% | 0.90x | 614,978 | 0.05% | 0.04% | 0.78x |
| **1-2%** | 20,283 | 1.43% | 1.30% | 0.91x | 19,762 | 1.44% | 1.21% | 0.84x |
| **2-5%** | 23,826 | 3.25% | 3.24% | 1.00x | 22,628 | 3.22% | 2.90% | 0.90x |
| **5-10%** | 16,039 | 7.17% | 7.29% | 1.02x | 14,073 | 7.15% | 6.85% | 0.96x |
| **10-20%** | 14,476 | 14.33% | 14.93% | 1.04x | 13,212 | 14.42% | 14.62% | 1.01x |
| 20-30% | 7,440 | 24.60% | 24.52% | 1.00x | 7,093 | 24.65% | 24.56% | 1.00x |
| 30-50% | 8,466 | 38.98% | 39.00% | 1.00x | 8,273 | 38.97% | 40.09% | 1.03x |
| 50-70% | 5,275 | 59.40% | 59.01% | 0.99x | 5,361 | 59.41% | 60.81% | 1.02x |
| 70-100% | 8,120 | 87.63% | 87.39% | 1.00x | 8,631 | 87.89% | 88.38% | 1.01x |
| **Agregado < 20%** | 684,710 | 0.67% | 0.68% | 1.01x | 684,653 | 0.62% | 0.59% | 0.95x |

## 3. Chance de Achar a Sequência (2–4 Lances Consecutivos do Mesmo Lado)

Avaliamos o produto das probabilidades previstas `∏ p(lance_alvo_t)` sobre `L ∈ {2, 3, 4}` lances consecutivos do mesmo lado contra a frequência observada de acertar todos os `L` lances. Testamos dois alvos: (a) **Melhor lance do Stockfish (d10)** e (b) **Top-1 do próprio modelo**.

### Alvo: Melhor lance do Stockfish (d10)

| Faixa | L | N seqs | Raw Pred | Raw Obs | Raw Obs/Pred | Full Pred | Full Obs | Full Obs/Pred |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 2000 | 2 | 5,000 | 19.55% | 24.06% | 1.23x | 24.56% | 24.06% | 0.98x |
| 2000 | 3 | 5,000 | 8.97% | 12.78% | 1.43x | 12.77% | 12.78% | 1.00x |
| 2000 | 4 | 5,000 | 4.14% | 6.60% | 1.59x | 6.77% | 6.60% | 0.97x |
| 2200 | 2 | 5,000 | 21.99% | 26.38% | 1.20x | 27.41% | 26.38% | 0.96x |
| 2200 | 3 | 5,000 | 10.61% | 14.72% | 1.39x | 14.95% | 14.72% | 0.98x |
| 2200 | 4 | 5,000 | 5.10% | 8.72% | 1.71x | 8.21% | 8.72% | 1.06x |
| 2400 | 2 | 5,000 | 23.43% | 29.92% | 1.28x | 29.44% | 29.92% | 1.02x |
| 2400 | 3 | 5,000 | 11.81% | 16.98% | 1.44x | 16.63% | 16.98% | 1.02x |
| 2400 | 4 | 5,000 | 5.76% | 10.04% | 1.74x | 9.29% | 10.04% | 1.08x |
| 2600 | 2 | 5,000 | 23.97% | 32.38% | 1.35x | 30.28% | 32.38% | 1.07x |
| 2600 | 3 | 5,000 | 12.20% | 18.86% | 1.55x | 17.33% | 18.86% | 1.09x |
| 2600 | 4 | 5,000 | 6.14% | 11.12% | 1.81x | 10.03% | 11.12% | 1.11x |

### Alvo: Top-1 do próprio modelo

| Faixa | L | N seqs | Raw Pred | Raw Obs | Raw Obs/Pred | Full Pred | Full Obs | Full Obs/Pred |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 2000 | 2 | 5,000 | 36.74% | 36.64% | 1.00x | 38.33% | 37.54% | 0.98x |
| 2000 | 3 | 5,000 | 21.80% | 22.26% | 1.02x | 23.50% | 23.02% | 0.98x |
| 2000 | 4 | 5,000 | 13.09% | 13.32% | 1.02x | 14.62% | 14.18% | 0.97x |
| 2200 | 2 | 5,000 | 40.43% | 40.48% | 1.00x | 41.85% | 41.66% | 1.00x |
| 2200 | 3 | 5,000 | 25.70% | 25.72% | 1.00x | 27.33% | 27.24% | 1.00x |
| 2200 | 4 | 5,000 | 16.19% | 16.22% | 1.00x | 17.68% | 17.62% | 1.00x |
| 2400 | 2 | 5,000 | 42.94% | 44.36% | 1.03x | 44.28% | 46.00% | 1.04x |
| 2400 | 3 | 5,000 | 28.07% | 28.82% | 1.03x | 29.61% | 30.86% | 1.04x |
| 2400 | 4 | 5,000 | 18.34% | 19.14% | 1.04x | 19.85% | 20.74% | 1.04x |
| 2600 | 2 | 5,000 | 43.34% | 40.40% | 0.93x | 44.47% | 44.34% | 1.00x |
| 2600 | 3 | 5,000 | 28.31% | 27.06% | 0.96x | 29.62% | 29.98% | 1.01x |
| 2600 | 4 | 5,000 | 18.23% | 17.88% | 0.98x | 19.68% | 20.48% | 1.04x |

## 4. Calibração por Temperatura por Faixa Elo (Split Out-of-Sample 50/50 por Evento)

Ajustamos uma temperatura escalar `T` por faixa (`p_cal ∝ p_full^(1/T)`) na metade dos eventos e avaliamos na outra metade (eventos disjuntos).

| Faixa | T (50% fit) | T (100% export) | Log Loss Antes | Log Loss Depois | <20% Pred->Obs (Antes) | <20% Pred->Obs (Depois) | Seq SF L=3 Pred->Obs (Antes) | Seq SF L=3 Pred->Obs (Depois) |
| --- | ---: | ---: | ---: | ---: | --- | --- | --- | --- |
| 2000 | 0.9762 | 0.9862 | 1.1700 | 1.1702 | 0.77% -> 0.78% | 0.75% -> 0.78% | 12.84% -> 12.03% | 13.18% -> 12.03% |
| 2200 | 0.9891 | 0.9820 | 1.0423 | 1.0421 | 0.68% -> 0.66% | 0.67% -> 0.66% | 14.91% -> 15.76% | 15.07% -> 15.76% |
| 2400 | 0.9718 | 0.9818 | 0.9974 | 0.9976 | 0.63% -> 0.63% | 0.61% -> 0.63% | 16.35% -> 16.53% | 16.76% -> 16.53% |
| 2600 | 0.9620 | 0.9595 | 0.9536 | 0.9527 | 0.62% -> 0.59% | 0.59% -> 0.59% | 17.48% -> 19.95% | 18.08% -> 19.95% |

## 5. Exemplos Concretos

### Exemplo 1: Re-rank v2 avoids a tactical error (Faixa 2600, `2600_02053_20`)

- **FEN**: `r3kb1r/pppb1ppp/1q2pn2/n7/2BP4/2N2P2/1PPBN1PP/R2QK2R w KQkq - 0 11`
- **Lance jogado**: `a1a5` | **Stockfish d10 best**: `a1a5` | **T**: `0.9595`

| Lance | Raw 23M-FT | Stack Completo | Pós-Temperatura | Jogado? |
| --- | ---: | ---: | ---: | :---: |
| `a1a5` | 7.56% | 82.86% | 84.56% | ✓ |
| `c4d3` | 49.01% | 8.79% | 8.16% |  |
| `c3a4` | 29.86% | 4.67% | 4.22% |  |
| `c3d5` | 6.79% | 1.32% | 1.13% |  |
| `c4a2` | 5.00% | 0.97% | 0.82% |  |

### Exemplo 2: Low-probability (<20%) move played in practice (Faixa 2200, `2200_00000_19`)

- **FEN**: `rnbq1rk1/pp3p1p/4pbp1/3p4/3P4/1QN1PN2/PP2BPPP/R3K2R b KQ - 2 10`
- **Lance jogado**: `b7b6` | **Stockfish d10 best**: `b8c6` | **T**: `0.9820`

| Lance | Raw 23M-FT | Stack Completo | Pós-Temperatura | Jogado? |
| --- | ---: | ---: | ---: | :---: |
| `b8c6` | 79.31% | 75.57% | 76.53% |  |
| `b7b6` | 6.06% | 8.87% | 8.64% | ✓ |
| `a7a6` | 5.33% | 6.36% | 6.15% |  |
| `b8d7` | 4.16% | 3.77% | 3.61% |  |
| `f6g7` | 2.15% | 2.57% | 2.45% |  |

### Exemplo 3: 2600-band position (raw vs re-rank vs temperature) (Faixa 2600, `2600_00000_23`)

- **FEN**: `r1bqr1k1/1ppn1pb1/5npp/pP2p3/2P1P3/2N2N2/P1Q1BPPP/R1BR2K1 b - - 0 12`
- **Lance jogado**: `g7f8` | **Stockfish d10 best**: `c7c5` | **T**: `0.9595`

| Lance | Raw 23M-FT | Stack Completo | Pós-Temperatura | Jogado? |
| --- | ---: | ---: | ---: | :---: |
| `d8e7` | 35.55% | 35.28% | 36.04% |  |
| `g7f8` | 27.54% | 28.83% | 29.20% | ✓ |
| `b7b6` | 19.97% | 14.31% | 14.07% |  |
| `c7c6` | 13.21% | 11.38% | 11.08% |  |
| `c7c5` | 2.51% | 8.38% | 8.05% |  |

## 6. Conclusão

1. **O Stack Clássico Completo já é muito bem calibrado** nas faixas `2000–2600` (ECE `< 0.07%`, agregado `< 20%` com razão Obs/Pred entre `0.95x` e `1.00x`).
2. **Por que o SIG-1552 errava ~2x**: usando apenas o `Raw 23M-FT` sem re-rank, o modelo subestima sistematicamente a probabilidade de o jogador encontrar o melhor lance do Stockfish em sequência (`Obs/Pred` de `1.59x` a `1.81x` em `L=4`). O `rerank-v2` corrige essa distorção para `0.97x–1.11x`.
3. **Temperatura por faixa**: os ajustes ótimos ficam muito próximos de `1.0` (`2000: 0.9862`, `2200: 0.9820`, `2400: 0.9818`, `2600: 0.9595`), com variação de log loss out-of-sample `<= 0.0009`. O arquivo [`maia-temperature-v1.json`](./maia-temperature-v1.json) fica versionado caso o SIG-1623 opte por aplicar o ajuste fino (especialmente `T = 0.9595` na faixa `2600`).


