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

## v4 release step (SIG-1576, SIG-1580)

Build v3 with the Node pipeline, then point the Rust tool at the completed folder.
The Rust step reads the game lines directly from the v3 blocks and replays their stored SAN.

```sh
xd_out="$HOME/data/xd-database/out"
cargo build --locked --release --manifest-path tools/xd-position-index/Cargo.toml
xd_position_bin="$PWD/tools/xd-position-index/target/release/xd-position-index"

/usr/bin/time -v "$xd_position_bin" release "$xd_out/v3" "$xd_out/v4"
/usr/bin/time -v "$xd_position_bin" verify "$xd_out/v3" "$xd_out/v4"
```

### Bounded position reads

The manifest keeps `formatVersion: 4` and sets `positionIndex.layout: "v4.1"`.
All multibyte fields below are little-endian. Each `warm.idx` entry contains the
first key and data offset of a page (two u64s). A `warm.bin` page is at most
16 KiB. Each record starts with a key delta varint (zero for the first record
on the page) and a total posting count varint. Counts up to 512 are followed
by the full list. Larger counts are followed by the first 20 postings, then
a u64 offset and u32 byte length into `warm-large.bin`. These records give page
one of any warm list in a single warm-page read once its offset is known.

The default appends a u16 to every warm ID delta. Bits 0–9 hold the year minus
1400, with zero for unknown and known years clamped to 1401–2423. Bits 10–11
hold the result (0 White, 1 draw, 2 Black). Bits 12–15 are zero. Filters use
these year codes, and unknown dates match only if included by the query.
`--no-warm-meta` omits the u16s and disables zone pruning. The manifest reports
the choice in `positionIndex.warmMeta`.

A large list includes all its postings, including the preview IDs, in blocks
of 256 with a potentially shorter last block. ID deltas restart from zero in
each block. A leaf table indexes up to 2,048 consecutive blocks. If the list
needs just one leaf, it starts at the list offset. Otherwise a root table at
that offset indexes the leaves. Each leaf is immediately followed by the blocks
it describes. Both tables use 13-byte entries:

| Field | Width |
|---|---:|
| First game ID covered | u32 |
| Byte offset relative to the start of the list | u32 |
| Minimum packed year code | u16 |
| Maximum packed year code | u16 |
| Result mask (bit N marks result N) | u8 |

If metadata is disabled, the zone fields are `65535, 0, 0`. A reader derives the
number of blocks, leaves, and table entries from the total posting count. Read
the root if present, binary-search for the last first ID at or below the cursor,
then read that leaf and repeat for the block. If the cursor precedes the first
ID, start at the first entry. Stop once the first ID reaches the exclusive
rating cut. Skip groups and blocks whose year range or result mask cannot match,
then apply both filters and the ID bounds to each decoded posting. A block ends at the next block
offset, the next leaf offset, or the end of the list. A reader can continue from
a cursor across blocks or leaves without reading `game-meta.bin` for year and
result. The initial position follows the same layout.

The root is at most 53,248 bytes for the release's 2³¹-game ID limit. A leaf is
at most 26,624 bytes. A block is at most 1,792 bytes (256 × (5 ID bytes + 2
metadata bytes)). Cold files retain their v4 encoding. Read the two adjacent
`cold.idx` offsets, at most 1,280 bytes from the bucket start for its 256 u32
varint counts, and binary-search the fixed records within the selected
sub-bucket. Read matching records until the stored key prefix changes, then
replay their candidate games to confirm each match.

A range reader can binary-search `warm.idx` one entry at a time and fetch
individual rating cuts and adjacent `games.idx` offsets. Split compressed game
payloads into ranges of at most 64 KiB and feed those ranges to the same
inflater in order. The limit applies to individual reads, so selective filters
and large result pages can still require multiple reads.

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
It independently replays v3 to check the 1,000-position sample plus the initial position,
1.e4, 1.d4, and 1.e4 c5. It checks warm posting order, inline previews, packed metadata,
block and root offsets, first IDs, and zone maps. For cold hits it replays v4 candidates
and checks the canonical position. Smaller inputs use the available game lines and fill
sparse position groups with other distinct sampled positions.

## v4.1 measurements

Built from the full 11,420,052-game v3 release on an eight-vCPU Linux VM with
31 GiB RAM. GNU `time -v` measured wall time and peak RSS on the shared machine.
The payload total excludes the manifest and the external permutation file.

| Metric | Default v4.1 |
|---|---:|
| Build wall time | 414.18 s |
| Build peak RSS | 7,644.8 MiB |
| Verify wall time | 106.68 s |
| Verify peak RSS | 961.8 MiB |
| Peak scratch bytes | 9,829,147,416 |
| Largest warm page | 16,384 B |
| Largest position-index read | 26,624 B |
| Largest compressed game block | 62,977 B |
| `games.bin` bytes | 2,171,308,782 |
| `games.idx` bytes | 356,908 |
| `game-meta.bin` bytes | 91,360,416 |
| `rating-cuts.bin` bytes | 12,004 |
| `warm.bin` bytes | 1,234,346,803 |
| `warm.idx` bytes | 1,211,632 |
| `warm-large.bin` bytes | 565,807,753 |
| `cold.bin` bytes | 3,341,737,534 |
| `cold.idx` bytes | 524,297 |
| `players.bin` bytes | 13,678,757 |
| `players.idx` bytes | 41,150 |
| `player-games.bin` bytes | 91,351,900 |
| `tree.bin` bytes | 1,066,194,599 |
| `tree.idx` bytes | 1,356,552 |
| `manifest.json` bytes | 4,859 |
| Position index bytes | 5,143,628,019 |
| Packed warm metadata bytes (including previews) | 680,173,806 |
| Release payload bytes | 8,579,289,087 |
| Old-to-new sidecar bytes | 45,680,208 |

The release indexed 602,591,850 positions and 893,558,856 position–game postings
with zero truncated games. There are 48,431,797 warm positions, 34,405 of which
have more than 512 postings, and 554,160,053 cold singletons. The initial position
has 11,420,052 postings and a 286-byte root table. The position index is 12,791,692
bytes larger than the previous v4 build with inline metadata, an increase of 0.25%.
The largest warm page in the previous default build was 11,420,057 bytes.
The verifier matched 1,004 position lookups, including 702 cold lookups.

## v5 all-ply move tree

The `release-v5 <v4 dir> <v5 dir>` command replaces the opening tree and copies
the remaining payload directly from v4. The manifest keeps release format 4
and declares `tree.formatVersion: 4` with `tree.maxPly: 0` for unlimited
coverage. `verify-v5 <v4 dir> <v5 dir>` checks shared-file identity, v5
checksums, tree/index counts and the tree directory. See the [v5 publication
runbook](xd-database.md#publish-v5-from-v4) for build and deploy commands.

The builder replays every game and keeps the first continuation at each
position. It writes one 12-byte record per distinct position/game to 256
scratch shards. The merge sorts by position and move code, aggregates one
shard at a time, and deletes that shard before encoding its tree pages.
Terminal occurrences add to the total without adding a move. Ratings use
the rounded mean of available player ratings per game, then the rounded mean
over rated games for the move. Moves sort by descending count, then code.
The tree stores only warm positions. On a tree miss, the API verifies cold
candidates by replay and reports the singleton's next move and result.
The old tree decoder still serves v3 and v4 data.

GNU `time -v` measurements on eight vCPUs used evenly spaced v4 game blocks
across the strength ordering. They cover tree generation only. The larger
sample shared the machine with the repo checks. The scratch outputs were
deleted after the runs.

| Metric | 500,000 games | 2,000,000 games |
| --- | ---: | ---: |
| Wall time | 5.08 s | 47.03 s |
| Peak RSS | 216 MiB | 217 MiB |
| Scratch bytes | 469,938,048 | 1,878,597,888 |
| Warm positions | 1,407,716 | 5,957,031 |
| Move entries | 2,075,256 | 8,596,285 |
| Tree payload bytes | 20,777,619 | 85,172,602 |

For 11.42 million games, budget **2–5 minutes to build** including the shared
file copy, roughly **0.7 GiB peak RSS** allowing for the larger initial-position
shard, and **10.72 GB scratch** from the v4 posting count. Scaling the sample's
bytes per warm position to 48.43 million full-index warm positions gives
roughly **0.69 GB for the tree** and **8.2 GB for the v5 payload**. The full
release and its verification have yet to run. The separate verification pass
streams both releases to check their file digests.

```sh
# Optional tree-only sample. The output parent must already exist.
xd_sample=$(mktemp -d)
/usr/bin/time -v "$xd_position_bin" sample-tree \
  "$HOME/data/xd-database/out/v4" "$xd_sample/tree" 2000000
rm -rf "$xd_sample"
```

## Latency on R2 (SIG-1578)

The Worker serves v4 on the public path. For comparisons, provide the Worker
staging key in the benchmark process environment as `XD_STAGING_KEY`. The
authenticated responses carry `Cache-Control: private, no-store`; edge response
keys, range keys, and isolate readers are versioned independently.

Run from a host in Brazil and a US host using
the same checkout and unpacked v4 release on both hosts. Install the repo's
dependencies before running the script. Use Node 20.12 or newer. Change `site` on each host.

```sh
site=br # use us on the US host
for version in 3 4; do
  node scripts/xd-database/bench.mjs \
    --release ~/data/xd-database/out/v4 \
    --base https://xadrez.digital/api/xd-database \
    --version "$version" --samples 30 --mode bypass \
    --out "xd-$site-v$version-bypass.json"
done
```

Authenticated `__xd_bench=3` and `__xd_bench=4` select their release and
bypass the full-response edge cache. The range cache and isolate caches
remain active. In warm mode the script selects the release with authenticated
`__xd_compare=3|4`, which permits full-response edge cache hits.
The default request interval is 1.1 seconds to stay below the route's
limiter. Run one benchmark at a time per IP.

Repeat with `--mode warm` and new output filenames to prime each URL and
measure its repeat. Use the observed edge-hit count to check the cache state.
The free-text `playerQuery` path is edge-cached like other filtered queries
since SIG-1582; before it, that path bypassed the full-response cache in both
modes.

Seed 1578 draws FENs by replaying local games. Popular positions have more
than 512 warm postings at plies 2–14. Rare warm positions have 2–20 postings
at plies 20–50. Cold samples come from ply 51 onward in the last quarter of
the game and must resolve to the sampled game via cold lookup and replay.
With continuation retired, v3 returns an empty list for these cold positions. Filtered queries use popular positions with `minRating=2200`,
`minYear=2000`, `maxYear=2025` and a sampled result. Player queries use a
White player name from a popular position's first page. Page 2 follows the
API's own cursor, with the first request outside the timed sample.

The table on stdout shows wall p50, p95 and max, including response-body
transfer. JSON includes per-query timing, empty and truncated results,
skipped pages and the observed Cloudflare response headers. R2 read count,
bytes and time cover reads completed by the request. Range reads also have
a separate count and time. Read times sum across concurrent reads. Decode
timing covers warm pages and tree, player and game block inflation/decoding.
Decode durations can overlap and the Worker's timer can round short work to zero.
Inspect R2 read counts and bytes before attributing latency to R2. A bypass
request can be served entirely by cached ranges. Compare like-for-like
results and account for empty or truncated v3 responses.

To run from a host without the release, sample once with `--cases cases.json`
next to `--release` (the file is written when missing), copy `cases.json`,
`bench.mjs`, `bench-loader.mjs`, `local-source.mjs` and `chess.js` there, and
pass `--cases cases.json` without `--release`. Both hosts then query the same
positions.

### Results (2026-11-30, master 42e3c29)

Seed 1578, 30 samples per type, one run per release and host, the same
`cases.json` everywhere. Brazil is a home connection in São Paulo (Cloudflare
PoP GRU). The second host reached Frankfurt (FRA), not a US PoP, so it is
labelled Europe. The Worker runs at the PoP (no Smart Placement) and the
bucket is ENAM. Raw JSON is kept outside the repo in
`~/data/xd-database/bench/`.

Bypass mode (full-response edge cache skipped; range cache in its normal
state), wall time in ms, p50 / p95:

| Query type | Brazil v3 | Brazil v4 | Europe v3 | Europe v4 |
| --- | --- | --- | --- | --- |
| Popular warm | 866 / 1,490 | 609 / 1,679 | 1,517 / 2,218 | 672 / 1,848 |
| Rare warm | 550 / 764 | 595 / 1,317 | 923 / 1,396 | 951 / 2,022 |
| Cold singleton | 2,390 / 3,397 | 582 / 946 | 3,297 / 4,569 | 947 / 1,321 |
| Rating, year and result filters | 1,056 / 1,534 | 731 / 1,446 | 1,185 / 1,723 | 930 / 1,858 |
| Player filter | 9,718 / 17,027 (9 of 30 empty or truncated) | 2,178 / 2,882 | 11,717 / 18,994 (9 empty or truncated) | 2,403 / 3,804 |
| Page 2 | 584 / 866 | 188 / 606 | 650 / 1,072 | 220 / 845 |

Mean uncached R2 reads per v4 query (Brazil): popular 11.2, rare warm 5.6,
cold 2.8, filtered 10.1, player 13.8, page 2 5.4. Each uncached R2 read
costs about 250–330 ms from either PoP, and the Worker issues them in two to
four sequential rounds, so the miss path lands between 0.6 and 1.7 s. Decode
time rounds to zero; the cost is R2 round trips, not CPU.

Warm mode (the same URL repeated, served from the full-response edge cache),
v4 p50 / p95: Brazil 21–22 / 26–37 ms for every type except the player
filter (75 / 447 ms, never cached), Europe 29–33 / 39–55 ms (player 107 /
165 ms).

**Reading.** v4 beats v3 where it matters most: cold positions (p95 3.4 s →
0.95 s in Brazil, and v4 finds every sampled game), player filter (17 s →
2.9 s, no truncation) and page 2. Popular and filtered queries are about
even. Rare warm positions are slower at p95 (764 → 1,317 ms in Brazil)
because v4 makes about one more uncached R2 read than v3 there (5.6 vs
4.6 reads). Which read it is has not been traced yet. No type meets the 450 ms p95 target on
a miss; every type meets it on an edge hit.

**Bottleneck and next steps.** Sequential uncached R2 reads at ~300 ms
each. In order of expected gain:

1. Smart Placement (or a placed sub-Worker for cache misses only), so the
   rounds run next to the ENAM bucket. Not tested yet: it needs a Worker
   version with `placement = { mode = "smart" }` (procedure below).
2. Fewer rounds: trace the sequential R2 rounds per query type and remove
   the avoidable ones, for example by fetching every game block of a page
   in one parallel round.
3. Pre-warm the full-response cache for the most visited positions (the
   opening tree's top positions) after each release.

### Placement test (2026-11-30)

Smart Placement needs steady traffic from several locations before it
decides, so the test used an explicit Placement Hint instead. Two throwaway
Workers with only the `chess-studio-xd` binding ran the same probe:
sequential rounds of parallel, uncached R2 range reads from `xd-database/v4/`
(`games.bin`, `warm.bin`, `cold.bin`, random offsets). One had default
placement. The other had `placement = { region = "aws:us-east-1" }`, which
Cloudflare served from IAD (`cf-placement: remote-IAD`). Both were deleted
after the test.

Time per round of 4 parallel 32 KB reads, p50 / p95 in ms, 75 rounds each:

| Client PoP | Default placement | Placed near the bucket (IAD) |
| --- | --- | --- |
| Brazil (GRU) | 471 / 762 | 266 / 501 |
| Europe (FRA) | 533 / 861 | 313 / 538 |

A three-round request from Brazil took 1,464 ms at p50 with default
placement and 951 ms when placed, including the GRU→IAD hop. Even next to
the bucket, a single uncached 4 KB range read costs 40–330 ms (about
100–200 ms typical). R2's first-byte time, not distance, is most of the cost.

**Recommendation.** Do not place the whole `chess-studio` Worker: every
page and API would then pay the hop to IAD. Move the XD read path for
response-cache misses into a small Worker with
`placement = { region = "aws:us-east-1" }`, called from the main Worker
through a service binding after the edge-cache lookup. That roughly halves
each round. The 450 ms p95 target also needs at most two sequential R2
rounds per query and pre-warmed responses for the most visited positions.
Expect a miss p50 of about 500–600 ms and a p95 of about 800 ms from Brazil
until the number of rounds drops. Edge-cache hits stay at 20–40 ms.

To compare Smart Placement, build the same revision with a temporary
Wrangler configuration that sets `placement = { mode = "smart" }`. Use
`npx wrangler versions upload --config <temporary-config>` with Version URLs
enabled, and point `--base` at the returned URL plus `/api/xd-database`.
Use the same R2 binding and staging secret. Compare against an equivalent
version with default placement on the same hosts. Smart Placement needs
traffic from multiple locations and can take up to 15 minutes to analyze.
Confirm the placement status and verify the `cf-placement` request header
in Worker diagnostics before using the numbers. If the Version URL does not
gather enough traffic for a placement decision, use a temporary Worker
with the same bindings and representative traffic. Use Brazil's per-type
bypass p95 and warm-edge hit latency to decide which placement to recommend.
[Cloudflare placement](https://developers.cloudflare.com/workers/configuration/placement/)
[Cloudflare Version URLs](https://developers.cloudflare.com/workers/versions-and-deployments/version-urls/)

## Origin vs R2 (SIG-1583)

Compare the [Brazil origin](xd-database.md#brazil-origin) with R2 from a host in Brazil, with the staging
key in the environment:

```sh
for origin in 0 1; do
  node scripts/xd-database/bench.mjs --cases cases.json \
    --base https://xadrez.digital/api/xd-database \
    --version 3 --samples 30 --mode bypass --origin "$origin" \
    --out "xd-br-v3-origin$origin.json"
done
```

`--origin` bypasses the full-response cache and the edge range cache for ranged reads, so each run
reads every range from the side it forces. Whole index files (`warm.idx`, `cold.idx`, `manifest.json`
and the like) stay cached, as they are in a warm isolate. A non-zero fallback count means part of an
origin run came from R2.

Wall time in ms, p50 / p95:

| Query type | R2 (`--origin 0`) | Origin (`--origin 1`) |
| --- | --- | --- |
| Popular warm | 633 / 784 | 146 / 288 |
| Rare warm | 341 / 594 | 95 / 173 |
| Cold singleton | 339 / 367 | 98 / 128 |
| Rating, year and result filters | 807 / 936 | 175 / 235 |
| Player filter | 709 / 991 | 173 / 237 |
| Page 2 | 638 / 773 | 144 / 191 |

Measured on 2026-11-30 after SIG-1582 and SIG-1583 were deployed (master 53764bf). The host was the
GPU desktop in São Paulo (PoP GRU). Release v4, seed 1578, 30 samples per type, and the same
`cases.json` as SIG-1578. Every origin run had zero fallbacks. Every type is under the 450 ms p95
target with the origin, and no type is under it with R2 alone. Requests from other continents skip
the origin (PR #621). From Frankfurt, forced origin reads timed out and fell back to R2.

## SIG-1582 changes

Aimed at the miss path measured above. Not measured in production yet.

**Games prefetch.** After the tree of the board's position arrives, the Studio
fetches the games page of the next move of the active line and of the most
played tree move (the two most played when the line ends there), at low
priority and with the current filters. At most two games requests are open.
They are aborted on navigation unless the new position takes them over, and
only run while the document is visible and a Database games panel that follows
the board is on screen. The mobile layout has no such panel. The explorer has
no player search filter, so prefetched requests never carry one. Prefetch
misses count against the route's 60 requests per minute per IP.

**Player search cache.** `playerQuery` responses are edge-cached with the
filtered policy (`max-age=30, s-maxage=60`). The cache key trims, collapses
whitespace and lowercases the query.

**Rounds on v4.** A round is a set of R2 reads issued together. Counted after
the isolate has `manifest.json`, the `.idx` directories and `rating-cuts.bin`
(`v4.test.ts` asserts these on the fixture):

| Query | Rounds | Reads |
| --- | ---: | --- |
| First page: warm list, or a filter the preview satisfies | 2 | warm page, games |
| Cold position, filtered or not | 2 | cold bucket (with the warm page), games |
| Large list past the preview (filters, page 2) | 3 | warm page, large list, games |
| Player filter or search | 3 or more | player page, player games, games |

The last two rows cannot reach two rounds with this layout: each read needs
the offsets or IDs of the one before. A large list takes three when its warm
page is already cached by the isolate or at the edge (two R2 rounds), as after
page 1. A player filter on a large list past the preview takes one more. Pages
deep into a large list, selective filters that scan past the first 64 KiB,
and cold buckets over 64 KiB (none in the current release) also add reads.

- Reads over 64 KiB (the `.idx` directories) issue their chunks together. They
  were sequential: up to 19 rounds for `warm.idx` on an empty edge cache.
- The position path loads `warm.idx`, `cold.idx`, `games.idx` and the rating
  cuts in one round.
- A large list reads its zone table and following blocks in one range of up to
  64 KiB, then at least 16 KiB at a time. It was one round per table and block.
- Cold candidates load their games together with their metadata.
- Player filters look the position up while the player's games load, and read
  all matching players' postings together instead of one player after another.
  Prefix searches read matching directory pages four at a time.
- Rating thresholds above 3000 read the top of `game-meta.bin` once instead of
  binary-searching it.

**Rare warm positions.** The extra read against v3 is the speculative
`cold.bin` bucket read, issued with the warm page so that a position absent
from the warm tier still takes two rounds. It is kept: it adds a read, not a
round.

Production p50 / p95 from Brazil, bypass mode, wall time in ms, same `cases.json` as above:

| Query type | SIG-1578 v4 p50 / p95 | R2 after SIG-1582 p50 / p95 | Mean R2 reads before | Mean R2 reads after |
| --- | --- | --- | --- | --- |
| Popular warm | 634 / 1,679 | 633 / 784 | 11.2 | 16.0 |
| Rare warm | 595 / 1,317 | 341 / 594 | 5.6 | 5.6 |
| Cold singleton | 587 / 946 | 339 / 367 | 2.8 | 3.0 |
| Rating, year and result filters | 731 / 1,446 | 807 / 936 | 10.1 | 18.6 |
| Player filter | 2,271 / 2,882 | 709 / 991 | 13.8 | 14.3 |
| Page 2 | 199 / 606 | 638 / 773 | 5.4 | 14.7 |

The "after" column is the `--origin 0` run above. It skips the edge range cache for ranged reads, and
the SIG-1578 run did not. So "after" makes more reads, and page 2 can no longer reuse the ranges
page 1 left in the cache. Despite that, p95 dropped for every type except page 2. The gain comes from
fewer sequential rounds, not fewer reads.
