# SIG-1552 opponent-prep backtest

The SIG-1552 backtest runs on XD release v3 and uses its game IDs. The local
`v4-old-to-new.u32` sidecar maps a v3 ID to its v4 ID, with one little-endian
u32 per v3 ID. Use the retained v3 build to reproduce the report.

## Fuller run (68 players) — use these numbers

This run replaces the 20-player sample below for every F2 decision. It uses the same code (merged in #601) with `--per-stratum 6 --max-players 0`, `--validation 128 --test 256 --risk 60 --asym 24`, and `--master-games 0`. The cutoff master book counts **every** XD game up to T in which both players are rated 2100+ (3,213,448 games), not a sample. All other settings are unchanged: seed 1552, T = 2023-12-31, validation 2024-02 to 2024-12, test from 2025-01, Stockfish 19 at depth 18.

- **Size.** 68 players and 23,439 sampled moves on 18,359 positions. 15,003 test moves were used for prediction, 8,436 validation moves for the grid, 4,078 difficulty observations (264 errors) and 1,624 paired Maia checks.
- **Engine.** 15,432 position jobs, 14,213 of them off-table, ran on the desktop with 22 workers in about 2.5 hours. The VM counts pass took 4 hours on one core.

### Headline

| Question | Result | Verdict |
| --- | --- | --- |
| Does the player's own history predict their moves better than Maia? | Blend **1.105 nats / 62.8% top-1** vs Maia **1.161 / 60.8%** (ECE 1.2% vs 0.6%) | Yes, modestly. The gain is largest for players with 100+ games (1.086 vs 1.171). It is smaller after ply 8 (1.143 vs 1.178). |
| Does λ find where they err? | Top-decile matched lift **4.76× with Maia λ** (95% CI 3.42–6.02) and **4.97× with the blend λ** (3.57–6.24). After ply 8: 4.58× and 4.82× | **Yes. The 2× target is met** in every training-volume and Elo group. |
| Is the Stockfish gap alone enough? | **0.83×** (0.57–1.48) | No. The human model is the key part. |
| Does "out of preparation" add error risk? | Own count < 0.25: **1.79×** (CI 0.42–2.53, 20 strata). < 0.5: 1.71×. At < 1 and < 2 the matched control groups had zero errors | Suggestive, not validated. Use it as a display hint, not a gate. |
| Different self/oppo Elo for Maia? | Equal 1.1045 vs actual-ratings 1.1042 log loss. ECE is worse with actual ratings (3.8% vs 1.8%) | No gain. Keep equal ratings. |

### F2 constants (recommended)

| Setting | Value |
| --- | --- |
| Opponent model | **k = 1, w = 0.5, half-life = 18 months**: `p = (own + 1 × (0.5 × book + 0.5 × Maia)) / (N + 1)`. The best grid point on validation (1.0848 nats); 12 months was close (1.0868). |
| Difficulty | **Blend λ** for ranking (Maia λ is within noise). Error = ΔE ≥ 0.10. |
| Calibration | λ **over-predicts realised regret by about 2×** in every bin (for example, λ 0.10–0.20 predicts 0.142 and realises 0.073). Use λ to rank; to show a probability, show about half of λ, or recalibrate in F2. |
| Out of preparation | Own count < 0.5 as the "fora da preparação" label. No hard gate. |
| Maia bands | 2000, 2200, 2400, 2600, all usable. The 2600 lift was 2.84× on only 16 errors. |
| Maia Elo inputs | The same band for both sides. |

### By group

| Group | Test moves | Maia loss / top-1 | Blend loss / top-1 | Difficulty obs (errors) | Gap lift | Maia λ lift | Blend λ lift |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 10–29 games | 4,622 | 1.157 / 61.1% | 1.127 / 61.9% | 1,200 (82) | 1.64× | 6.48× | 5.91× |
| 30–99 games | 4,864 | 1.154 / 61.1% | 1.106 / 63.3% | 1,438 (96) | 0.75× | 3.57× | 3.96× |
| 100+ games | 5,517 | 1.171 / 60.1% | 1.086 / 63.3% | 1,440 (86) | 0.62× | 4.08× | 4.35× |
| 2000 | 3,424 | 1.165 / 59.8% | 1.126 / 61.7% | 978 (94) | 0.50× | 4.86× | 4.70× |
| 2200 | 4,305 | 1.194 / 59.8% | 1.130 / 62.4% | 1,245 (83) | 0.95× | 5.26× | 5.45× |
| 2400 | 5,573 | 1.158 / 61.4% | 1.096 / 63.6% | 1,409 (71) | 1.36× | 4.54× | 5.33× |
| 2600 | 1,701 | 1.080 / 63.0% | 1.030 / 63.8% | 446 (16) | — | 2.84× | 2.84× |

Cutoff-master-only prediction was poor everywhere (2.88 nats, 37.1% top-1), and so were own counts alone (3.79 nats). Both only help inside the blend.

### Fuller-run players

| Player | FIDE ID | XD v3 ID | Band | Volume | Training | Validation | Test |
| --- | ---: | --- | ---: | --- | ---: | ---: | ---: |
| Valdes Romero, Leonardo | 6500331 | `1440-136` | 2400 | 100+ | 935 | 39 | 73 |
| Ugorek, Kacper | 21890676 | `1430-129` | 2000 | 10–29 | 16 | 67 | 159 |
| Ochsner, Bjorn Moller | 1416928 | `1016-232` | 2600 | 100+ | 691 | 30 | 45 |
| Bijlsma, Nick | 1007041 | `151-286` | 2200 | 100+ | 204 | 18 | 14 |
| Lu, Miaoyi | 8618020 | `825-224` | 2200 | 100+ | 277 | 155 | 219 |
| Contin, Daniel | 803618 | `279-148` | 2200 | 100+ | 1023 | 17 | 8 |
| Baron, Tal | 2809958 | `112-361` | 2600 | 100+ | 188 | 6 | 48 |
| Petkov, Vladimir | 2901188 | `1084-223` | 2400 | 100+ | 287 | 31 | 38 |
| Miletic, Vuk | 16503406 | `920-280` | 2200 | 100+ | 164 | 32 | 31 |
| Han, Qixiang | 496952 | `557-320` | 2200 | 10–29 | 14 | 11 | 47 |
| Schimmelpfennig, Klaus | 24632430 | `1254-172` | 2000 | 10–29 | 21 | 6 | 11 |
| Czarniecka, Aleksandra | 1194933 | `298-189` | 2000 | 30–99 | 88 | 8 | 6 |
| Sikorova, Olga | 307033 | `1298-130` | 2200 | 100+ | 817 | 55 | 25 |
| Schlichtmann, Robin | 1270980 | `1255-334` | 2200 | 30–99 | 95 | 13 | 4 |
| Froeyman, Helmut | 203602 | `454-13` | 2200 | 100+ | 334 | 28 | 15 |
| Rimeikis, Andrius | 12803910 | `1173-149` | 2000 | 100+ | 196 | 16 | 17 |
| Loncke, Matthieu | 45197148 | `816-54` | 2200 | 10–29 | 27 | 32 | 23 |
| Torrente, Alejandro Josue | 4437969 | `1408-162` | 2200 | 30–99 | 76 | 33 | 3 |
| Sharikov, Alexander | 4195400 | `1284-257` | 2000 | 100+ | 183 | 34 | 19 |
| Kvetny, Mark | 24603929 | `761-178` | 2400 | 100+ | 440 | 8 | 8 |
| Bueno Gauna, Cristian Alejandro | 3509958 | `199-210` | 2000 | 30–99 | 67 | 9 | 10 |
| Collin, Moritz Valentin | 1342932 | `275-119` | 2200 | 30–99 | 45 | 53 | 75 |
| Mwali, Chitumbo | 8700265 | `969-329` | 2400 | 100+ | 199 | 49 | 29 |
| Vaz Lacuesta, Leonardo | 3001776 | `1461-208` | 2000 | 100+ | 253 | 11 | 75 |
| Cori T., Deysi | 3801934 | `282-32` | 2400 | 100+ | 1003 | 67 | 109 |
| Hinks-Edwards, Thomas R J | 403938 | `589-186` | 2400 | 100+ | 218 | 8 | 3 |
| George Samir, David | 10657789 | `485-124` | 2000 | 30–99 | 32 | 33 | 107 |
| Campos, Eugenio | 10100156 | `219-124` | 2200 | 30–99 | 90 | 26 | 8 |
| Grant, David J | 403717 | `523-281` | 2000 | 100+ | 178 | 23 | 16 |
| Gharibyan, Mamikon | 13308300 | `489-330` | 2600 | 100+ | 273 | 101 | 112 |
| Moreno Diepa, Diego | 24562440 | `948-37` | 2200 | 30–99 | 49 | 56 | 40 |
| Juhasz, Bence R | 910929 | `660-30` | 2200 | 30–99 | 86 | 9 | 14 |
| Braeutigam, Thomas | 4680120 | `183-224` | 2000 | 100+ | 212 | 7 | 8 |
| Young, Alan | 1801309 | `1537-38` | 2000 | 30–99 | 33 | 14 | 6 |
| Nguyen, Thai Dai Van | 358878 | `993-115` | 2600 | 100+ | 378 | 40 | 54 |
| Markowski, Tomasz | 1105680 | `868-114` | 2600 | 100+ | 1557 | 27 | 8 |
| Ordonez Torres, Maria Del Carmen | 2245400 | `1029-235` | 2000 | 30–99 | 35 | 24 | 12 |
| Harutyunyan, Safar | 26042428 | `564-198` | 2400 | 30–99 | 55 | 3 | 5 |
| Juncosa Padros, Ernest | 24585670 | `661-23` | 2000 | 10–29 | 16 | 8 | 48 |
| Decuigniere, Tom | 26093820 | `331-193` | 2400 | 30–99 | 82 | 55 | 83 |
| Freeland, Alex | 1802062 | `450-56` | 2000 | 30–99 | 36 | 24 | 45 |
| Kunin, Vitaly | 4128737 | `756-25` | 2600 | 100+ | 1696 | 72 | 94 |
| Joergens, Markus | 4668448 | `650-348` | 2000 | 100+ | 105 | 8 | 12 |
| Chua, Chee Sian Sebastien | 5727421 | `264-92` | 2000 | 10–29 | 17 | 25 | 38 |
| Hoffmann, Paul | 4664450 | `594-251` | 2400 | 10–29 | 22 | 6 | 3 |
| Richter, Michael | 4618920 | `1170-176` | 2400 | 30–99 | 59 | 17 | 34 |
| Marrero Rodriguez, Jorge | 24577448 | `870-130` | 2200 | 10–29 | 14 | 56 | 34 |
| Arpan Das (Jr) | 25077155 | `76-152` | 2400 | 30–99 | 68 | 36 | 38 |
| Volesky, Alexander | 24658499 | `1487-396` | 2000 | 10–29 | 22 | 3 | 12 |
| Bagwe Gaurang | 45039895 | `98-31` | 2400 | 30–99 | 65 | 22 | 66 |
| Shagbazyan, Taron | 14122073 | `1281-302` | 2400 | 30–99 | 85 | 18 | 75 |
| Colman, Matias | 3000699 | `275-230` | 2000 | 10–29 | 29 | 4 | 26 |
| Radicevski, Ljupco | 15001750 | `1138-301` | 2200 | 10–29 | 12 | 8 | 7 |
| Mika, Tomasz | 1132970 | `918-73` | 2200 | 10–29 | 18 | 15 | 17 |
| Maier, Alexander | 4617061 | `845-314` | 2200 | 10–29 | 29 | 16 | 9 |
| Iljin, Artem | 4156021 | `617-371` | 2600 | 30–99 | 93 | 8 | 13 |
| Du, Chunhui | 8621268 | `372-217` | 2400 | 10–29 | 25 | 26 | 14 |
| Dautov, Rustem | 4623606 | `312-294` | 2600 | 30–99 | 90 | 14 | 23 |
| Ingunza Curro, Andres | 24526371 | `620-211` | 2400 | 10–29 | 23 | 23 | 42 |
| Akhmedinov, Satbek | 13714287 | `24-122` | 2400 | 10–29 | 17 | 53 | 115 |
| Svensson, Bengt 1960 | 1700200 | `1364-369` | 2400 | 10–29 | 14 | 8 | 11 |
| Yavuz, Efe Metehan | 34514570 | `1533-130` | 2400 | 10–29 | 22 | 12 | 22 |
| Ferreira, Jorge Viterbo | 1910850 | `429-39` | 2600 | 30–99 | 70 | 42 | 59 |
| Ehlvest, Jaan | 4500016 | `387-108` | 2600 | 30–99 | 88 | 10 | 43 |
| Zhang, Pengxiang | 8600970 | `1552-317` | 2600 | 30–99 | 67 | 20 | 4 |
| Magai, Vladimir | 13800124 | `842-96` | 2600 | 30–99 | 81 | 34 | 9 |
| Tin, Jingyao | 5804418 | `1398-110` | 2600 | 10–29 | 24 | 35 | 49 |
| Kengis, Edvins | 11600039 | `691-112` | 2600 | 10–29 | 12 | 5 | 18 |

---

# 20-player sample (superseded)

The held-out blend had **1.1782 nats / 61.6% top-1** against **1.1997 / 59.3%** for plain Maia on 1,270 moves. The selected constants were **k = 1, w = 0, half-life = 18 months**.
The personalized λ top decile had **4.05×** matched error-rate lift (95% player-bootstrap interval 2.07×–4.92×). The point estimate met the 2× target.

## F2 constants and limits

| Setting | Recommendation |
| --- | --- |
| Opponent prior | **k = 1, w = 0, half-life = 18 months**. With no own counts, this reduces to plain Maia. |
| Maia bands | **2000, 2200, 2400, 2600**, from the fine-tuned model. Keep plain Maia at 2600 pending a larger personalization sample. |
| Difficulty | Use **plain Maia λ** for ranking and **ΔE ≥ 0.10** to define an observed error. Blend λ produced the same matched lift. No absolute λ cutoff was validated. |
| Out-of-preparation threshold | No validated error-risk gate. **N < 1** can describe sparse history while the threshold remains under evaluation. |
| Elo inputs | Keep equal band inputs for the default. The paired raw-Elo check produced a small aggregate improvement, with worse ECE among pairs at least 100 Elo apart. |

- The blend improved aggregate log loss by 0.0215 nats and top-1 by 2.3 percentage points. The late-opening gain was smaller, and aggregate ECE rose. At 2000, log loss increased slightly. The 2600 band had only 26 test moves and ten difficulty observations, with zero observed errors.
- The standalone cutoff master and own-count baselines performed poorly. On validation the best positive master weight was 0.25 at k = 1 and 18 months, with a log loss of 1.1503 versus 1.1500 at zero weight. The absolute difference is small and book coverage is limited. The chosen k is the smallest tested.
- The Stockfish top-two gap missed the 2× target. Both λ variants cleared it on this sample, with the same lift. Both also overpredicted mean regret, so the result supports ranking more directly than absolute probability calibration.
- The matched out-of-preparation lift is undefined at every tested threshold. At N < 1, five strata had observations on both sides and neither side registered an error there. The strata contributing the observed errors lacked a comparable exposed and unexposed group. There is no evidence here that unfamiliarity adds error lift.
- The temporal split applies to the individual and master frequencies. The supplied table uses histories selected from the deployed book, and the fine-tuned weights have an unverified training cutoff. Table scores and supplemental scores can also use different histories at transpositions. The fixed inputs let this backtest measure the incremental effect of the cutoff priors.

## Move prediction

Each cell gives log loss in nats, top-1 accuracy, and ECE. The late sample uses plies 8–40.

| Group | Moves | Maia | Cutoff master | Own 12m | Own 18m | Selected blend |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Plies 1–40 | 1270 | 1.1997 / 59.3% / 3.2% | 3.3319 / 25.3% / 5.5% | 3.9547 / 13.4% / 5.2% | 3.9396 / 13.6% / 5.0% | 1.1782 / 61.6% / 3.9% |
| 10–29 | 316 | 1.1163 / 63.9% / 5.7% | 3.9721 / 23.7% / 9.4% | 3.8601 / 7.0% / 3.6% | 3.8576 / 7.0% / 3.6% | 1.1045 / 65.5% / 5.3% |
| 30–99 | 442 | 1.3268 / 55.7% / 5.1% | 3.3485 / 24.7% / 5.4% | 4.0902 / 14.3% / 5.9% | 4.0892 / 14.5% / 6.0% | 1.3077 / 58.1% / 5.9% |
| 100+ | 512 | 1.1414 / 59.6% / 4.0% | 2.9225 / 26.8% / 6.1% | 3.8962 / 16.6% / 7.0% | 3.8610 / 17.0% / 5.8% | 1.1119 / 62.1% / 3.5% |
| 2000 | 299 | 1.3351 / 53.5% / 5.1% | 3.7562 / 23.7% / 8.4% | 3.9593 / 10.7% / 5.3% | 3.9465 / 11.7% / 5.8% | 1.3401 / 55.5% / 4.8% |
| 2200 | 448 | 1.1321 / 62.5% / 3.9% | 3.4237 / 27.5% / 5.5% | 3.9526 / 13.6% / 4.4% | 3.9433 / 13.6% / 4.3% | 1.1086 / 64.5% / 4.2% |
| 2400 | 497 | 1.1806 / 60.4% / 3.9% | 3.0267 / 24.9% / 6.5% | 3.9324 / 15.3% / 7.5% | 3.9098 / 15.3% / 7.0% | 1.1407 / 63.4% / 4.8% |
| 2600 | 26 | 1.1712 / 50.0% / 20.5% | 2.7052 / 11.5% / 14.9% | 4.3661 / 3.8% / 6.5% | 4.3661 / 3.8% / 6.5% | 1.2349 / 46.2% / 24.7% |

| Group | Moves | Maia | Cutoff master | Own 12m | Own 18m | Selected blend |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Plies 8–40 | 1026 | 1.2083 / 60.1% / 3.0% | 3.6210 / 18.6% / 4.5% | 3.7289 / 6.4% / 2.6% | 3.7257 / 6.4% / 2.6% | 1.2014 / 60.8% / 3.4% |
| 10–29 | 257 | 1.0882 / 66.5% / 7.1% | 4.1270 / 18.3% / 7.5% | 3.5911 / 3.9% / 1.0% | 3.5911 / 3.9% / 1.0% | 1.0844 / 66.9% / 7.4% |
| 30–99 | 366 | 1.3751 / 54.9% / 5.5% | 3.6974 / 18.0% / 5.3% | 3.8159 / 6.6% / 2.6% | 3.8161 / 6.6% / 2.6% | 1.3634 / 56.0% / 6.0% |
| 100+ | 403 | 1.1334 / 60.8% / 2.5% | 3.2291 / 19.4% / 4.5% | 3.7379 / 7.9% / 3.8% | 3.7294 / 7.9% / 3.8% | 1.1288 / 61.3% / 2.2% |
| 2000 | 232 | 1.3713 / 53.9% / 6.4% | 3.9736 / 17.2% / 8.1% | 3.7563 / 4.7% / 2.5% | 3.7563 / 4.7% / 2.5% | 1.3735 / 53.4% / 6.5% |
| 2200 | 372 | 1.1330 / 64.2% / 4.6% | 3.6346 / 22.0% / 5.3% | 3.6305 / 8.1% / 1.7% | 3.6307 / 8.1% / 1.7% | 1.1180 / 65.6% / 5.8% |
| 2400 | 397 | 1.1854 / 60.7% / 3.6% | 3.4570 / 16.6% / 6.2% | 3.8237 / 6.0% / 5.4% | 3.8151 / 6.0% / 5.4% | 1.1802 / 61.5% / 4.0% |
| 2600 | 25 | 1.1810 / 48.0% / 22.1% | 2.7534 / 12.0% / 13.7% | 3.4355 / 4.0% / 2.7% | 3.4355 / 4.0% / 2.7% | 1.1797 / 48.0% / 22.1% |

The cutoff master book had counts at 773 of 1,910 validation/test observations. Table Maia covered 752 observations, with off-table Maia supplying the rest.

The validation table shows the best master weight and half-life at each k. The scoring command writes all 40 grid rows to `metrics.json`.

| k | w | Half-life (months) | Validation log loss / top-1 / ECE |
| ---: | ---: | ---: | ---: |
| 1 | 0 | 18 | 1.1500 / 62.3% / 3.7% |
| 3 | 0 | 18 | 1.1599 / 61.9% / 4.4% |
| 10 | 0 | 18 | 1.1743 / 60.8% / 4.1% |
| 30 | 0 | 18 | 1.1863 / 60.0% / 4.6% |

## Matched difficulty

The difficulty sample had 39 errors in 480 observations (8.1%). Error means a realised expected-score drop of at least 0.10.

| Top-decile selector | Matched strata | Exposed weight | Error rate | Matched control | Lift | 95% interval | Late lift |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Stockfish top-two gap | 40 | 47.0 | 6.8% | 8.2% | 0.83× | 0.39×–1.50× | 0.79× |
| Plain Maia λ | 40 | 47.0 | 25.1% | 6.2% | 4.05× | 2.07×–4.92× | 4.11× |
| Selected blend λ | 40 | 47.0 | 25.1% | 6.2% | 4.05× | 2.07×–4.92× | 4.11× |

Mean realised regret was **0.0291**. Mean predicted regret was **0.0476** for plain Maia and **0.0471** for the blend. Their observation-level absolute errors averaged 0.0351 and 0.0347. Restricted-root searches yielded 17 move evaluations above the unrestricted best across the observations. Those moves received zero regret.

| Blend λ bin | Moves | Mean λ | Mean realised regret |
| --- | ---: | ---: | ---: |
| 0.000–0.025 | 285 | 0.0104 | 0.0068 |
| 0.025–0.050 | 63 | 0.0345 | 0.0179 |
| 0.050–0.100 | 59 | 0.0699 | 0.0389 |
| 0.100–0.200 | 53 | 0.1354 | 0.0615 |
| 0.200–1.000 | 20 | 0.3072 | 0.2683 |

## Out of preparation

| Effective own count | Strata with overlap | Exposed weight | Error rate | Matched control | Lift | 95% interval |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| < 0.25 | 5 | 107 | 0.0% | 0.0% | — | — |
| < 0.5 | 5 | 110 | 0.0% | 0.0% | — | — |
| < 1 | 5 | 122 | 0.0% | 0.0% | — | — |
| < 2 | 3 | 86 | 0.0% | 0.0% | — | — |

### Difficulty by training volume and game Elo

| Group | Moves | Errors | Gap lift | Maia λ lift | Blend λ lift | Own count < 1 lift |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 10–29 | 120 | 10 | 1.00× | 2.43× | 2.43× | — |
| 30–99 | 168 | 14 | 0.40× | 3.48× | 3.48× | — |
| 100+ | 192 | 15 | 1.24× | 2.56× | 2.56× | — |
| 2000 | 116 | 13 | 0.44× | 4.30× | 4.30× | — |
| 2200 | 167 | 12 | 1.53× | 4.94× | 4.94× | — |
| 2400 | 187 | 14 | 0.69× | 3.23× | 3.23× | — |
| 2600 | 10 | 0 | — | — | — | — |

## Paired Maia rating check

| Sample | Moves | Equal raw Elo | Actual Elo for each side |
| --- | ---: | ---: | ---: |
| All paired moves | 158 | 1.1818 / 59.5% / 7.4% | 1.1780 / 60.8% / 7.0% |
| Elo difference ≥100 | 111 | 1.2681 / 55.9% / 9.8% | 1.2643 / 58.6% / 12.6% |

## Players

| Player | FIDE ID | XD v3 ID | Roster band | Training games | Validation games | Test games |
| --- | ---: | --- | ---: | ---: | ---: | ---: |
| Ugorek, Kacper | 21890676 | `1430-129` | 2000 | 16 | 67 | 159 |
| Schimmelpfennig, Klaus | 24632430 | `1254-172` | 2000 | 21 | 6 | 11 |
| Bueno Gauna, Cristian Alejandro | 3509958 | `199-210` | 2000 | 67 | 9 | 10 |
| Czarniecka, Aleksandra | 1194933 | `298-189` | 2000 | 88 | 8 | 6 |
| Sharikov, Alexander | 4195400 | `1284-257` | 2000 | 183 | 34 | 19 |
| Rimeikis, Andrius | 12803910 | `1173-149` | 2000 | 196 | 16 | 17 |
| Han, Qixiang | 496952 | `557-320` | 2200 | 14 | 11 | 47 |
| Loncke, Matthieu | 45197148 | `816-54` | 2200 | 27 | 32 | 23 |
| Torrente, Alejandro Josue | 4437969 | `1408-162` | 2200 | 76 | 33 | 3 |
| Schlichtmann, Robin | 1270980 | `1255-334` | 2200 | 95 | 13 | 4 |
| Bijlsma, Nick | 1007041 | `151-286` | 2200 | 204 | 18 | 14 |
| Lu, Miaoyi | 8618020 | `825-224` | 2200 | 277 | 155 | 219 |
| Hoffmann, Paul | 4664450 | `594-251` | 2400 | 22 | 6 | 3 |
| Harutyunyan, Safar | 26042428 | `564-198` | 2400 | 55 | 3 | 5 |
| Decuigniere, Tom | 26093820 | `331-193` | 2400 | 82 | 55 | 83 |
| Petkov, Vladimir | 2901188 | `1084-223` | 2400 | 287 | 31 | 38 |
| Valdes Romero, Leonardo | 6500331 | `1440-136` | 2400 | 935 | 39 | 73 |
| Iljin, Artem | 4156021 | `617-371` | 2600 | 93 | 8 | 13 |
| Baron, Tal | 2809958 | `112-361` | 2600 | 188 | 6 | 48 |
| Ochsner, Bjorn Moller | 1416928 | `1016-232` | 2600 | 691 | 30 | 45 |

## Dataset and method

- Base XD v3 contains 11,420,052 OTB games. The SHA-256 of its manifest is `14e7af2dceb5545b46d904cc58c69f9d3d7c733408b3d555db88f31577681c2f`. The depth-18 input is `opening-prep-v1-d18-2000.jsonl.gz`, SHA-256 `0e6fe7d9ee30a6e591b00cde971d3a8d4b8babbedaab4a902fc8dbe1c0000a5e`.
- Seed **1552**. Cutoff **T = 2023-12-31**, inclusive. January 2024 is excluded. February through December 2024 is validation, and January 2025 through the end of the release is test. Eligibility requires a FIDE ID, a known day, the focal player's game rating of at least 2000, at least ten training games, and at least three games in each holdout window. The one-month gap reduces tournament overlap.
- The roster is a seeded sample with a cap of two players per training-volume × most recent training Elo band cell and a total cap of 20. The 2400/10–29 and 2600/30–99 cells have one player each. The 2600/10–29 cell has no players. Banding for move-level analysis uses the focal player's rating in the individual game, rounded to the closest supported band, with ties going to the lower band.
- For each player, hash-ranked samples include up to 32 validation moves and 64 test moves in plies 1–40, with up to 24 of the test moves designated for difficulty and up to eight for the paired Maia check. Sampling precedes the table join. There were 640 validation and 1,270 test observations, from 1,663 distinct keys. The table supplied predictions for 519 keys. The engine processed 1,336 position jobs in 13 minutes 51 seconds with 22 workers, including 1,144 off-table keys and 455 keys with full legal-move WDL for the 480 difficulty observations.
- Player counts use only the focal player's first move at each `bookKey` in each training game. Counts decay to T with half-lives of 12 and 18 months. The cutoff master book reuses the opening-book builder's SAN replay and move encoding for the first 40 plies. It counts only sampled XD games dated by T with both ratings ≥2100. A systematic sample across all game IDs with stride 114 and seeded phase 44 supplied 28,123 eligible master games and zero invalid replays. Counts are kept for sampled observation keys, without a minimum-frequency filter. 538 keys had master counts. Each move uses its share of the counted legal continuations.
- Maia uses the fine-tuned model at 2000, 2200, 2400 and 2600. The stored or reconstructed policy's omitted mass is split uniformly over omitted legal moves. The standalone count baselines fall back to uniform over legal moves at empty keys. The blend gives all prior weight to Maia when the cutoff book has no counts. The log loss floor is 1e-12 for zero probabilities. Top-1 ties use the smallest UCI string. ECE is top-label expected calibration error in ten equal-width confidence bins.
- Validation minimizes mean log loss over `k ∈ {1, 3, 10, 30}`, `w ∈ {0, .25, .50, .75, 1}` and half-life ∈ {12, 18} months. The test window is used once for the reported comparison. With effective own count N, the model uses `p = (own + k × (w × master + (1 − w) × Maia)) / (N + k)`.
- Stockfish 19 runs at depth 18, MultiPV 5, one thread, 16 MiB hash, fresh search per position, with WDL from the mover's perspective. Additional legal moves are evaluated in disjoint batches of up to five root moves with the same settings. The highest unrestricted MultiPV expected score defines E(best). Move regret is `max(0, E(best) − E(move))`, with `E = W + D/2` in probability units. λ is the policy-weighted mean regret across legal moves. An observed error has regret ≥0.10. The off-table reconstruction replays the shortest sampled UCI prefix for the key, breaking ties lexicographically. Maia uses the same last-eight-board padding and orientation as precompute. Both sides of the paired raw-Elo check are ≥2000 and share the same board and history.
- Matched strata use ply buckets 1–10, 11–20, 21–30 and 31–40, nearest Elo band, and E(best) buckets with boundaries 0.45, 0.55 and 0.65. The ranked top decile is defined separately in each stratum, with fractional weights at tied boundaries. Each stratum contributes its control error rate weighted by its exposed count. Singleton or non-overlap strata contribute no comparison. Out-of-preparation exposure uses effective own count strictly below the threshold. Intervals are percentile estimates from 1,000 seeded player-cluster resamples with undefined ratios omitted.

## Reproduce

Use Node 22 and Python 3.12 with `python-chess==1.999`, `numpy==2.5.5` and `onnxruntime==1.32.0`. From the repository root on the VM:

```sh
xd="$HOME/data/xd-database/out/v3"
table="$HOME/opening-prep-data/opening-prep-v1-d18-2000.jsonl.gz"
work=/tmp/sig1552
mkdir -p "$work"
node --import ./scripts/test-resolve.mjs scripts/opening-prep/backtest-xd.mjs \
  --xd "$xd" --cutoff 2023-12-31 --validation-start 2024-02-01 --test-start 2025-01-01 \
  --seed 1552 --per-stratum 2 --max-players 20 > "$work/roster.jsonl"
python scripts/opening-prep/backtest.py prepare --work "$work" --table "$table" \
  --roster "$work/roster.jsonl" --cutoff 2023-12-31 --seed 1552 \
  --validation 32 --test 64 --risk 24 --asym 8
node --import ./scripts/test-resolve.mjs scripts/opening-prep/backtest-xd.mjs \
  --xd "$xd" --cutoff 2023-12-31 --seed 1552 --master-games 100000 \
  --keys "$work/keys.json" > "$work/counts.json"
scp "$work/jobs.json" Danilo@desktop:
```

On the desktop's WSL, use a checkout with the report's scripts. Run the engine as a detached unit, and use the same output path to resume its per-position cache.

```sh
desktop_work="$HOME/sig1552"
inputs="$HOME/opening-prep/inputs"
mkdir -p "$desktop_work"
cp /mnt/c/Users/Danilo/jobs.json "$desktop_work/jobs.json"
systemd-run --user --unit=sig1552-depth18 \
  -p "StandardOutput=append:$desktop_work/engine.log" \
  -p "StandardError=append:$desktop_work/engine.log" \
  "$HOME/opening-prep/venv/bin/python" "$PWD/scripts/opening-prep/backtest-engine.py" \
    --jobs "$desktop_work/jobs.json" --ft "$inputs/ft.onnx" \
    --stockfish "$inputs/stockfish-19" --output "$desktop_work/engine.jsonl" --workers 22
```

Copy the completed result into the Windows home with `cp "$desktop_work/engine.jsonl" /mnt/c/Users/Danilo/`, then score on the VM.

```sh
scp Danilo@desktop:engine.jsonl "$work/engine.jsonl"
python scripts/opening-prep/backtest.py score --work "$work" --table "$table" \
  --counts "$work/counts.json" --engine "$work/engine.jsonl"
```

For a fuller run, use a fresh work directory and replace the three VM preparation commands with the following. Use the same desktop and scoring commands with a new desktop output directory and unit name. The all-player and all-position search would require more than three hours at the sampled engine throughput.

```sh
work=/tmp/sig1552-fuller
mkdir -p "$work"
node --import ./scripts/test-resolve.mjs scripts/opening-prep/backtest-xd.mjs \
  --xd "$xd" --cutoff 2023-12-31 --validation-start 2024-02-01 --test-start 2025-01-01 \
  --seed 1552 --per-stratum 6 --max-players 0 > "$work/roster.jsonl"
python scripts/opening-prep/backtest.py prepare --work "$work" --table "$table" \
  --roster "$work/roster.jsonl" --cutoff 2023-12-31 --seed 1552 \
  --validation 128 --test 256 --risk 60 --asym 24
node --import ./scripts/test-resolve.mjs scripts/opening-prep/backtest-xd.mjs \
  --xd "$xd" --cutoff 2023-12-31 --seed 1552 --master-games 0 \
  --keys "$work/keys.json" > "$work/counts.json"
```
