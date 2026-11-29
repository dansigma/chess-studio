# SIG-1551 precompute report

This report describes a **sample**, with estimates for the reachable counts keys. A production run can use the same fields with measured values.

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
