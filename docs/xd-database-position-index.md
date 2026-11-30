# Xadrez Digital full position index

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

## v4 release step (SIG-1576)

Build v3 with the Node pipeline, then point the Rust tool at the completed folder.
The Rust step reads the game lines directly from the v3 blocks and replays their stored SAN.

```sh
xd_out="$HOME/data/xd-database/out"
cargo build --locked --release --manifest-path tools/xd-position-index/Cargo.toml
xd_position_bin="$PWD/tools/xd-position-index/target/release/xd-position-index"

/usr/bin/time -v "$xd_position_bin" release "$xd_out/v3" "$xd_out/v4"
/usr/bin/time -v "$xd_position_bin" verify "$xd_out/v3" "$xd_out/v4"
```

Pass `--warm-meta` to `release` to build the optional warm metadata variant in a fresh
output directory. The default format uses layout B with plain delta-coded ID lists. With
the flag, each ID delta is immediately followed by a little-endian u16. The low 14 bits
hold the year (zero for unknown), and the high two bits hold the result (0 for White,
1 for a draw, 2 for Black). Readers can decode a strongest-first prefix with its metadata
in one pass. The manifest records the selected mode.

Game IDs start at zero and sort by the rounded average of available ratings, highest first.
Unrated games follow rated games. Ties sort by descending `dateNumber` (unknown date is zero,
unknown month or day is zero), then ascending old ID. The raw-deflate blocks still hold up
to 256 game lines. The release retains the inflated v3 blocks in memory while writing the
new blocks and drops them before position replay. Position shards retain the 12 GB scratch
cap and are deleted during the merge.

The tool writes `v4-old-to-new.u32` alongside `v4/`, or `<output-name>-old-to-new.u32`
for another output name. Each little-endian u32 maps one old ID to its new ID. The manifest
records the mapping's size and SHA-256. The sidecar is outside the release folder and
verification reconstructs the permutation directly from v3 and checks the sidecar if present.

`game-meta.bin` has one eight-byte record per new ID. The fields are little-endian u16
White Elo, Black Elo, and year, then u8 result and a zero reserved byte. Missing Elo
and year are zero. `rating-cuts.bin` has 3,001 little-endian u32 entries. At threshold
`X`, `id < cut[X]` identifies rated games with average rating at least `X`, including
threshold ties. At threshold zero the cut is the total rated game count.

The release remaps player postings while preserving the Black bit. Within each player's
existing slice, postings sort by descending date and descending new ID. The player directory
and opening tree files are copied byte for byte. The opening tree still serves move statistics,
and its legacy `gamesOffset` and top `gameIds` are unused in v4. The full position index replaces
`position-games.bin`. The manifest sets release and format versions to 4, carries the source
release metadata and Node build stats, and records file checksums, release timing, and index
and renumbering stats.

The verifier compares 1,000 deterministic game lines spanning the strength order with their
v3 originals and checks every per-game metadata record, rating cut, and player posting.
It also independently replays v3 for the same four position groups described above, maps
the expected IDs to v4, and checks layout B for all 1,000 positions. For cold hits it replays
v4 candidates and checks the canonical position. For warm hits in the optional variant
it also checks each posting's packed metadata. For smaller inputs the verifier uses the
available game lines and fills sparse position groups with other distinct sampled positions.

## v4 measurements

Both variants were built from the full 11,420,052-game v3 release on the eight-vCPU Linux VM
with 31 GiB RAM. GNU `time -v` measured both runs on the shared machine while other work
was active. File sizes exclude the external permutation unless listed separately.
Release payload totals exclude `manifest.json`.

| Metric | Default | With `--warm-meta` |
|---|---:|---:|
| Build wall time | 264.28 s | 417.04 s |
| Build peak RSS | 7636.0 MiB | 7632.3 MiB |
| Verify wall time | 105.52 s | 156.70 s |
| Peak scratch bytes | 9,829,147,416 | 9,829,147,416 |
| `games.bin` bytes | 2,171,308,782 | 2,171,308,782 |
| `games.idx` bytes | 356,908 | 356,908 |
| `game-meta.bin` bytes | 91,360,416 | 91,360,416 |
| `rating-cuts.bin` bytes | 12,004 | 12,004 |
| `warm.bin` bytes | 1,108,431,799 | 1,787,083,424 |
| `warm.idx` bytes | 1,016,160 | 1,491,072 |
| `cold.bin` bytes | 3,341,737,534 | 3,341,737,534 |
| `cold.idx` bytes | 524,297 | 524,297 |
| `players.bin` bytes | 13,678,757 | 13,678,757 |
| `players.idx` bytes | 41,150 | 41,150 |
| `player-games.bin` bytes | 91,351,900 | 91,351,900 |
| `tree.bin` bytes | 1,066,194,599 | 1,066,194,599 |
| `tree.idx` bytes | 1,356,552 | 1,356,552 |
| `manifest.json` bytes | 4,572 | 4,579 |
| Position index bytes | 4,451,709,790 | 5,130,836,327 |
| Packed warm metadata bytes | 0 | 678,797,606 |
| Release payload bytes | 7,887,370,858 | 8,566,497,395 |
| Old-to-new sidecar bytes | 45,680,208 | 45,680,208 |

Of the 11,420,052 games, 9,707,972 have at least one rating.
Renumbering moved 11,420,049 IDs. Both releases indexed 602,591,850 positions and
893,558,856 position–game postings with zero truncated games. They contain 48,431,797 warm positions with 339,398,803
postings and 554,160,053 cold singletons. The verifier matched 1,000 game lines,
all game metadata and player postings, all 3,001 rating cuts, and 1,000 position queries
for each variant. The default release is the retained v4 output.
