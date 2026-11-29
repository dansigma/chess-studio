# HumanFish December 2026 Pre-Registered Evaluation Protocol

Pre-registered on **2026-11-29** in [`protocol-dec2026.json`](protocol-dec2026.json) (November 2026 reference: [`protocol-nov2026.json`](protocol-nov2026.json)).

> **Important:** Do **not** download December 2026 games before **2027-01-01**.

## Fixed Protocol Rules

- **Window:** Rounds dated `2026-12-01` through `2026-12-31`.
- **Eligibility filters:** Both players rated `2400–2900` FIDE, standard chess only (no engine/variant games), at least `16` plies, at least `60%` valid `%clk` annotations (`> 0` clocks), deduplicated by `(date, white, black, moves_uci)`.
- **Target & shortfall rule:** At least `20` tournaments and `600` kept games. If December falls short, extend into January 2027 using the **same** filters—never relax the filters.
- **Sampler:** `6` equal buckets over `[12, total_plies - 1]`, 1 ply sampled uniformly per bucket, fixed seed `20261201`.
- **Metrics:** Top-1, Top-3, and mean log-probability with a `1e-9` probability floor.
- **Statistics:** Paired differences vs `toby2_accurate` with `1,000`-resample **tournament-clustered** bootstrap (primary) and **game-clustered** bootstrap (reference).
- **Win criterion:** Paired `Δ Top-1` vs Toby 2 Accurate `> 0`, with the 95% tournament-clustered CI excluding `0`, and mean log-prob not worse.
- **Reports:** Two reports—`board_only` and `broadcast_with_time_control`.
- **Contamination:** No training or fit data dated on or after `2026-12-01`, verified with `check_contamination.py`.
- **Finalists:** At most `2` finalists, each identified by the `sha256sum` of its model and re-ranker files and scored **once**. After scoring, December 2026 becomes a development set.

## Step-by-Step Execution (January 2027)

### 1. Lock Finalists & Record Checksums

Before touching December data, record the SHA-256 of each finalist's model and re-ranker files (max 2 finalists):

```bash
sha256sum /path/to/finalist1_model /path/to/finalist1_reranker
```

### 2. Populate December 2026 Broadcasts

List qualifying Lichess broadcasts with rounds in `2026-12-01..2026-12-31` in `target.tournaments` of `protocol-dec2026.json` (each entry `[name, [search_queries...]]`).

### 3. Download Broadcast PGNs

```bash
/home/danilo/data/maia/venv-calib/bin/python scripts/maia/humanfish_bench/download_tournaments.py \
  --protocol scripts/maia/humanfish_bench/protocol-dec2026.json
```

### 4. Build `positions.jsonl`

```bash
/home/danilo/data/maia/venv-calib/bin/python scripts/maia/humanfish_bench/build_positions.py \
  --protocol scripts/maia/humanfish_bench/protocol-dec2026.json
```

Verify `kept_games >= 600` and `>= 20` tournaments in `/home/danilo/data/maia/humanfish-dec2026/positions_summary.json`. If short, add January 2027 broadcasts and re-run steps 3–4 without changing any filter.

### 5. Check Contamination

```bash
/home/danilo/data/maia/venv-calib/bin/python scripts/maia/humanfish_bench/check_contamination.py \
  --protocol scripts/maia/humanfish_bench/protocol-dec2026.json
```

Confirm `contaminated_games_count == 0` and no training/fit source includes games dated `>= 2026-12-01`.

### 6. Score Toby 2 Accurate and Finalists (Once)

Run both modes (`board_only` and `broadcast_with_time_control`) into separate prediction directories. `board_only` keeps the players' ratings and removes the time control and clocks, which is what Studio sees.

`convert_toby.py` and `eval_onnx.py` do not read the protocol, and their defaults point at the **November** directory. Always pass the December paths explicitly:

```bash
D=/home/danilo/data/maia/humanfish-dec2026
# Toby 2 Accurate (see TOBY.md for the desktop run)
python scripts/maia/humanfish_bench/run_toby.py --input $D/positions.jsonl --output $D/toby_raw.jsonl --product Accurate
python scripts/maia/humanfish_bench/convert_toby.py --positions $D/positions.jsonl --toby $D/toby_raw.jsonl --out $D/preds/toby2_accurate.jsonl
# Maia finalists
python scripts/maia/humanfish_bench/eval_onnx.py --positions $D/positions.jsonl --preds-dir $D/preds --models <finalist>
```

Before scoring, check that nothing was written under `humanfish-nov2026/` (`git status` and the file mtimes there).

- **Maia finalists (<= 2):** score each finalist once on `positions.jsonl`, with the same `1e-9` log-prob floor, and write `<finalist_key>.jsonl` into the prediction directory.

### 7. Compute Tournament- & Game-Clustered Bootstrap CIs

```bash
/home/danilo/data/maia/venv-calib/bin/python scripts/maia/humanfish_bench/analyze_results.py \
  --protocol scripts/maia/humanfish_bench/protocol-dec2026.json
```

(Pass `--preds-dir` and `--report` / `--metrics-json` for the `board_only` pass.)

Check the primary `slices_tournament.overall` table: a finalist beats Toby 2 Accurate iff `diff_vs_baseline["<key>:top1"] > 0`, `diff_vs_baseline_ci95["<key>:top1"][0] > 0`, and `diff_vs_baseline["<key>:log_prob"] >= 0`.

## Before the January run

`analyze_results.py` still writes some narrative text for November in the report: the header, the methodology section, the published-reference comparison and the reproduction commands. The tables and CIs do follow the protocol. Before generating `report-dec2026.md`, make that text come from the protocol (name, window, seed, baseline, sampler), or edit it by hand, and record that in the report.
