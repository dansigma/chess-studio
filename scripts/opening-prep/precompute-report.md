# SIG-1551 precompute report

The first section describes the **production run** at depth 18. The sections after it describe the earlier depth-20 sample and its estimates.

## Production run (depth 18)

Danilo chose depth 18 for the first table, so we can check quality before paying for depth 20 (SIG-1572). Opponent prep covers players rated 2000 and up only. The run computed all eight Maia bands. The published file keeps only 2000, 2200, 2400 and 2600, the fine-tuned model's bands.

| Field | Value |
| --- | --- |
| Script commit | `700fbf20a1d0605f0e4dd2ea3c0cc07b46736cf2` |
| Host | RTX 3090 desktop (WSL Ubuntu), 22 workers, Stockfish with one thread and 16 MiB hash each |
| Stockfish | Stockfish 19, MultiPV 5, depth 18 |
| Records | 71,471 (every reachable counts key) |
| Wall time | 13,926 s (3 h 52 min), about 0.19 s per position |
| Full file, 8 bands | 38,956,349 bytes gzip, 132.8 MB uncompressed, SHA-256 `84f7887d6da3b36d858fe6f331ceb6cbb7524d2c0ebfe6d791765b7d3f2c7b52` (kept on the desktop only) |
| Published file, 2000+ bands | 18,887,853 bytes gzip, 68.4 MB uncompressed, SHA-256 `0e6fe7d9ee30a6e591b00cde971d3a8d4b8babbedaab4a902fc8dbe1c0000a5e` |
| R2 key | `engine/opening-prep/opening-prep-v1-d18-2000.jsonl.gz` in `chess-studio-engine`, served at `/engine/opening-prep/opening-prep-v1-d18-2000.jsonl.gz` |

The published header keeps the run's metadata. It replaces `maia` with only the `ft` model at bands `[2000, 2200, 2400, 2600]` and adds `packaging.dropped_bands = [1200, 1400, 1600, 1800]`. Rows keep their order and every other field.

The packaging step validated these properties:
- keys are sorted and unique;
- the record count matches the header;
- every row has the four bands.

### Quality summary

Expected score is E = (W + D/2) from Stockfish's W/D/L for the side to move.

| Measure | Value |
| --- | --- |
| Positions with fewer than 5 legal moves for MultiPV | 455 |
| Positions where the best move wins | 0 |
| Positions with a gap of at least 0.10 E between the best and second-best moves (only-move candidates) | 7,529 (10.5%) |
| Median best-to-second gap | 0.009 E |

| Maia band | Top-1 equals Stockfish best | Mean policy coverage |
| --- | ---: | ---: |
| 2000 | 55.2% | 0.967 |
| 2200 | 57.0% | 0.969 |
| 2400 | 58.0% | 0.970 |
| 2600 | 58.2% | 0.970 |

About one position in ten is an only-move candidate at depth 18. That is the raw material for the "lance único" signal. SIG-1552 measures whether those positions actually predict errors in Base XD games.

## Inputs and coverage

| Field | Sample value |
| --- | --- |
| Counts input | `opening-book-counts-lumbra-v5.bin.gz`, SHA-256 `450473959315db8beb367e7913b874c599b8b313e6ca710a77741480675659a2` |
| Counts keys | 73,900 (max ply 40) |
| Reachable via retained counts moves | 69,154 |
| Additional counts keys reachable via supplemental theory moves | 2,317 |
| Unreachable even with the deployed theory book | 2,429 |
| Stockfish | Stockfish 19, MultiPV 5, depth 20, 8 processes with one thread and 16 MiB hash each |
| Maia | Production-matched base per-channel INT8 at 1200/1400/1600 and fine-tuned per-tensor INT8 at 1800/2000/2200/2400/2600 |

The 103,009 figure is the key count of the separate deployed theory book. Only counts keys are output targets. Published frequency thresholds prune the move graphs, so 2,429 counts keys are omitted by the opt-in partial run. See the [format and run instructions](README.md).

## Sample run time and size

The depth-20 sample generated 48 positions evenly spaced across the sorted counts-only paths, with chunk size 4, at `1bcaea43e2b279ba8730af4418242f5955dd5e93`. End-to-end wall time was 583.27 seconds. Inference, checkpointing, and final assembly took about 488 seconds (10.17 seconds per position at eight workers). The host was heavily loaded during the measurement.

| Section | JSON bytes | Gzip bytes |
| --- | ---: | ---: |
| Header | 800 | 515 |
| Keys | 912 | 511 |
| Stockfish | 12,318 | 2,390 |
| Maia | 73,540 | 22,765 |
| Whole file | 88,866 | 27,058 |

Section sizes use independent gzip streams of the serialized values. The whole file includes the row objects, field names, and shared gzip compression. Output SHA-256 is `bcf8c252714d99232d20bbef23609bca8fa3039bda79f4565d409fc4c5a25513`.

Extrapolating the sample to 71,471 reachable counts keys gives about **202 hours** at the observed throughput, **39.5 MB gzip**, and **131 MB uncompressed**. The estimate excludes one-time graph traversal and uses the sample's bytes per record after subtracting header overhead. CPU availability and position complexity can change the throughput substantially.

Python validation confirmed sorted unique keys, all eight Elo bands, WDL totals, and policy coverage for every row. The TypeScript counts decoder found all 48 sample keys. In 10 of 384 position-band pairs, the 12-move cap was reached before 95% coverage. A separate three-position depth-4 run produced identical bytes on resume and across fresh one- and two-worker runs.

## Sample history check

The standalone check used 48 evenly spaced reachable counts keys with the theory fallback enabled. It took 567.87 seconds including graph traversal. The compared distributions were the full legal policy for the reconstructed last eight boards and the same current board repeated in all slots.

| Elo | Top-1 agreement | Mean KL(path ‖ FEN), nats |
| --- | ---: | ---: |
| 1200 | 66.67% | 0.11670 |
| 1400 | 72.92% | 0.10940 |
| 1600 | 75.00% | 0.09693 |
| 1800 | 85.42% | 0.07636 |
| 2000 | 83.33% | 0.08703 |
| 2200 | 85.42% | 0.08979 |
| 2400 | 89.58% | 0.09338 |
| 2600 | 87.50% | 0.09144 |
| Overall | 80.73% | 0.09513 |
