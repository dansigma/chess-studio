# Xadrez Digital full position index (SIG-1574)

The prototype searches every position reached in a standard game, including the initial position
and positions after ply 50. It identifies transpositions by the same four FEN fields used by
`bookKey` and returns original v3 game IDs in ascending order. Each game contributes at most
one posting per position.

## Reproduce

Run from the repository root on Linux with Node 22.18+, installed repository dependencies, and
Rust 1.97 or newer (measured with Rust 1.100.1). The output directories
passed to `build` must be new. GNU `time -v` reports elapsed wall time and maximum resident set
size for the build. Its RSS excludes the OS filesystem cache.

```sh
xd_v3="$HOME/data/xd-database/out/v3"
xd_position_out="$HOME/data/xd-database/position-index"
mkdir -p "$xd_position_out"
cargo build --locked --release --manifest-path tools/xd-position-index/Cargo.toml
xd_position_bin="$PWD/tools/xd-position-index/target/release/xd-position-index"

RAYON_NUM_THREADS=8 /usr/bin/time -v "$xd_position_bin" build "$xd_v3" "$xd_position_out/sample" 500000
"$xd_position_bin" verify "$xd_v3" "$xd_position_out/sample" 500000
node scripts/xd-database/position-index-fixture.mjs "$xd_v3" "$xd_position_out/fixture.jsonl" 100000
"$xd_position_bin" check-fixture "$xd_position_out/fixture.jsonl"

RAYON_NUM_THREADS=8 /usr/bin/time -v "$xd_position_bin" build "$xd_v3" "$xd_position_out/full" all
```

## Method

The Rust tool reads `games.idx` and inflates the referenced raw DEFLATE blocks in `games.bin`.
The 500,000-game sample uses evenly spaced blocks across v3 and keeps the original IDs.
Shakmaty replays SAN through the last legal move. The tool counts any game stopped by invalid SAN
and retains its valid prefix. Each game's keys are sorted and deduplicated before writing
11-byte scratch pairs to 256 shards selected by the high byte of the key. The build sorts one
shard at a time, writes both layouts in key order, and removes the shard as it is read. It caps
scratch files at 12 GB and publishes the output directory only after both layouts finish.
The measurements use eight vCPUs on a Linux x86-64 QEMU VM with 31 GiB of RAM.

Chess.js 1.4.0 emits an en passant square only when an adjacent pawn can legally capture
without exposing its king. Rust uses Shakmaty's `EnPassantMode::Legal` and hashes the resulting
four fields with unsigned FNV-1a 64. The Node fixture exports 100,000 distinct canonical
positions with the previous FEN, SAN, resulting FEN, and actual app `bookKey`. Its hand-picked
moves cover available en passant, an absent capturer, a pinned capturer, castling-rights changes,
and promotion to all four pieces. Rust replays each transition and checks both the canonical
fields and key against TypeScript.

The verifier samples distinct positions with deterministic pseudo-random priorities. It
compares both indexes with an exhaustive replay of the sample, using a hash prefilter and
comparing all four canonical fields for each brute-force match. The four groups have 250
positions each. Opening covers ply 0–20, endgame covers positions past ply 50 with at most
12 pieces, middlegame covers the remaining positions after ply 20, and late singletons
are positions past ply 50 with exactly one game in the exhaustive replay.

## Layouts and lookup cost

- **A, full-key pages.** `all.bin` groups full keys and posting lists into pages targeting 16 KiB.
  Each record stores the unsigned LEB128 key delta, list length, and ascending game ID deltas.
  Each `all.idx` entry is a little-endian pair of u64s giving the first key and file offset.
  The first key delta in each page is zero. A lookup with the directory cached takes at most one
  index data range. An oversized posting list occupies its own page, so exceptionally popular
  positions can require a multi-megabyte range.
- **B, warm pages and cold buckets.** `warm.bin` and `warm.idx` use A's format for keys reached by
  two or more games. `cold.idx` stores the game ID width in one byte followed by 65,537 little-endian
  u64 offsets. The top 16 key bits select a range in `cold.bin`. Nonempty ranges begin with 256
  unsigned LEB128 counts for the next eight key bits, followed by packed records ordered by
  the full key. Each record has a three-byte little-endian suffix and a three-byte little-endian
  game ID (four bytes for stores above 2²⁴ games). The layout retains 48 key bits. A warm hit
  needs at most one index data range. A warm miss needs at most two, followed by one game block
  read per cold candidate requiring replay. The replay compares canonical FEN fields and
  removes suffix collisions. A cold hit typically needs three total ranges, including the
  game block. These counts assume the directories are cached and exclude later game metadata
  reads. The packed layout takes inspiration from the Lichess Masters opening explorer.
  [Lichess cold storage](https://github.com/lichess-org/lila-openingexplorer/blob/main/src/packed/cold.rs)

For a lookup that reaches the cold tier, the probability of at least one unrelated candidate
is approximately `cold positions / 2^48` under a uniform 48-bit fingerprint model. This
estimates extra candidate work before replay. The 64-bit keys in A and the warm tier retain
the app's existing full-hash collision risk.

## Measurements

Both layouts were produced by the same timed run for each dataset. Sizes in the table are
bytes, and bytes per posting include the associated directory and headers. Peak RAM is
GNU `time` maximum RSS. Both runs completed with zero truncated games.

| Metric | 500,000-game sample | Full v3 |
|---|---:|---:|
| Games | 500,000 | 11,420,052 |
| Build wall time | 5.92 s | 148.06 s |
| Replay and spill wall time | 3.66 s | 98.13 s |
| Peak RSS | 120.6 MiB | 466.9 MiB |
| Peak scratch bytes | 430,006,764 | 9,829,147,416 |
| Distinct keys | 29,599,615 | 602,591,850 |
| Position–game postings | 39,091,524 | 893,558,856 |
| Warm keys | 1,283,312 | 48,431,797 |
| Warm postings | 10,775,221 | 339,398,803 |
| Cold keys and postings | 28,316,303 | 554,160,053 |
| A · `all.bin` | 337,334,886 | 6,673,251,215 |
| A · `all.idx` (cached directory) | 328,880 | 6,451,776 |
| **A · total bytes** | **337,663,766** | **6,679,702,991** |
| A · bytes per posting | 8.638 | 7.475 |
| B · `warm.bin` | 34,201,868 | 1,103,062,690 |
| B · `warm.idx` | 32,912 | 1,011,216 |
| B · `cold.bin` | 186,675,034 | 3,341,737,534 |
| B · `cold.idx` | 524,297 | 524,297 |
| B · combined cached directories | 557,209 | 1,535,513 |
| **B · total bytes** | **221,434,111** | **4,446,335,737** |
| B · bytes per posting overall | 5.665 | 4.976 |
| B · warm bytes per posting | 3.177 | 3.253 |
| B · cold bytes per posting | 6.611 | 6.031 |
| Largest A or warm page | 501,957 | 11,420,057 |
| Largest cold bucket | 3,460 | 53,350 |
| Estimated unrelated cold candidates per million cold-tier lookups | 0.101 | 1.969 |

B saves 2.23 GB (33.4%) on full v3. Its cached directories occupy 1.46 MiB, versus
6.15 MiB for A. Cold positions account for 92.0% of distinct full-v3 keys.
The largest page holds the initial position's postings.

All 100,000 fixture rows matched. Both layouts returned the exact game IDs for all 1,000
sample queries. B performed 779 cold-tier lookups and encountered zero unrelated candidates.
A Rust test injects a shared 48-bit fingerprint and checks that replay rejects the unrelated game.

**Projection per million additional games.** Applying the full-v3 averages gives 78.24
million postings, including 48.53 million cold postings, and 52.77 million distinct keys.
Budget approximately 585 MB for A or 389 MB for B, 861 MB of scratch, and 13 seconds of
build time on this VM. The B projection excludes its fixed cold directory. Linear
extrapolation assumes similar game lengths and position overlap, which will vary with
incoming games. From 16,777,217 games onward the cold format grows by one byte per
existing and new cold posting.

## Recommendation

Use warm/cold for the next integration trial. Most distinct positions are singletons, and the
compact cold records reduce storage and Worker directory memory. Measure the latency of a
cold lookup over R2 and design bounded reads for the largest warm postings before exposing
the index online.

A production integration would publish new versioned files and directories alongside
`tree.bin`. The opening tree would continue to serve next-move statistics. The full index
could eventually replace the 3.57 GB `position-games.bin` after the consumer can recover
ratings, years, results, and strongest-first ordering from game metadata at acceptable cost.
The monthly rebuild runbook would add an offline index build and verification after the v3
game store is produced, followed by publishing the versioned artifacts with the manifest.
