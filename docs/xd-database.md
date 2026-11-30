# Xadrez Digital database (SIG-1448)

"Base Xadrez Digital" is our own game database and opening tree: over-the-board games with at least one
player rated 1800 or higher, or with both ratings missing. This includes OTB tournaments relayed by Lichess.
The offline builder turns the monthly PGN release into static files that the app reads from R2 with range
requests. See `src/lib/legal/credits.ts` for the sources and licenses. The source collection is not named in the UI, file names or identifiers.

- Builder: `scripts/xd-database/build.mjs` (SIG-1449)
- Formats and reader: `src/lib/xd-database/format.ts`, `src/lib/xd-database/reader.ts`
- Checks and queries: `scripts/xd-database/inspect.mjs`
- API: `app/api/xd-database/` (SIG-1450)
- Studio source (SIG-1451): to follow
- [Monthly update runbook](#monthly-update-runbook) (SIG-1452)
- [Publish v5 from v4](#publish-v5-from-v4) (SIG-1581)
- [Brazil origin](#brazil-origin) (SIG-1583)
- [Full position index prototype](xd-database-position-index.md) (SIG-1574)

## What the Node build contains

| File | Content | Lookup |
|---|---|---|
| `games.bin` + `games.idx` | Every kept game: headers, SAN moves and resolved opening, 256 games per deflate-raw block | game id → one range read |
| `tree.bin` + `tree.idx` | Every position up to ply 50 (move 25) reached by at least 2 games: total games; per next move white wins, draws, black wins, average rating and last year; the ids of the 50 strongest games | position key → one range read (pages of ~16 KB) |
| `position-games.bin` | Every game at every kept position, in top-game order. Each 12-byte entry stores game id, both ratings, year and result | position byte offset and entry cursor → one bounded range read |
| `players.bin` + `players.idx` | Player directory sorted by search key (lowercase, no accents): name, FIDE id, game count, years | name prefix → one or a few range reads |
| `player-games.bin` | Each player's game ids, newest first, with bit 31 indicating Black | one range read per page of games |
| `manifest.json` | Rules, stats, sizes and SHA-256 of every file | |

The `.idx` files are small (the tree index is about 16 bytes per 16 KB page) and are meant to stay cached in the
Worker. Position keys are the app's position hash (`bookKey`), so a FEN from the board finds its entry
(`treeKeyOfFen` normalizes it through chess.js first).

Format v3 appends `openingEco` and `openingName` to each game’s JSON array. The opening name is
stored as text. Format v2 game lines omit those fields and readers return null for both.

### Rules

- **Filter:** at least one rating must meet `--min-elo` (1800 by default), or both ratings must be missing.
  Games must be standard chess from the initial position with a decided result (`1-0`, `0-1`, `1/2-1/2`).
  The manifest counts online games under `online`. The builder uses Site/Event, the `LichessEliteDatabase` source
  tag, and event names such as Champions Chess Tour (including CCT year codes), Titled Tuesday, Titled Arena,
  Bullet Chess Championship, Speed Chess Championship, Online Olympiad, Banter Blitz, and Arena Kings.
  Site/Event matching includes Chess.com and Lichess.
  It keeps OTB broadcasts identified by the `LichessBroadcast` or `LichessBroadcastAPI` source tag or a
  lichess.org/broadcast URL.
  A known year in Date is required (`noYear`). The month and day may be unknown.
  Both player names must be present and free of placeholders such as NN, Unknown, or Over-Rated
  (`placeholderPlayer`). A rating of 2900 or more is a placeholder (no player has reached it): the
  game is kept and that rating is stored as missing.
- **De-duplication:** same rule as the opening book (normalized players, Date, Round, first 40 moves).
- **Opening:** workers match positions from the legal mainline against the site’s opening catalog using
  the Explorer’s FEN key, so transpositions match. The last matching position in the game supplies the
  opening. If catalog entries share that position, the deepest catalog line wins. Both fields are null
  when the game reaches no catalog position. The source ECO tag is stored verbatim in `eco`. The manifest
  reports `stats.openings.resolved` and `stats.openings.unresolved`.
- **Tree:** the first 50 plies of each game (`--max-ply`). A position counts each game once, even if the game
  repeats it. Positions reached by fewer than 2 games (`--min-games`) are left out: the move that leads there is
  still listed in its parent, with its count and result.
- **Top games:** per position, the 50 games (`--top-games`) with the highest average of the available ratings, then the newest.
  Games with neither rating sort last and are excluded by a positive `minRating`.
- **Players:** a player is their FIDE id when the game has one, otherwise the normalized name ("surname, f").
  A name-only spelling whose normalized name belongs to exactly one FIDE id is merged into it. The newest spelling
  is the display name.

## API

All paths below are under `/api/xd-database`. The manifest in
`src/lib/xd-database/manifest.ts` sets the immutable R2 release prefix and the
edge cache version. The builder writes format v3 and the API reads formats v2 and v3.
Production serves release 4 (format v4.1 position index). The Rust release step renumbers games by strength,
replaces `position-games.bin` with the warm and cold indexes, and adds `game-meta.bin` and `rating-cuts.bin`.
See [the v4 format and measurements](xd-database-position-index.md).

| Path | Response |
|---|---|
| `tree?fen=` | `{ opening, total, moves }`, with UCI, white wins, draws, black wins, average rating and last year per move |
| `games?fen=&cursor=` | `{ games, nextCursor }` in strongest-first order, 20 headers per page |
| `game/:id?release=3` (release optional) | PGN with numbered SAN, resolved `ECO` and `Opening` tags when available, and source `ECO` as the fallback |
| `players?q=` | `{ players }`, matching a case- and accent-insensitive name prefix |
| `players/:id/games?cursor=` | `{ games, nextCursor }` in newest-first order, 20 headers per page |

The two game-list responses include `eco`, `openingEco` and `openingName` in each header.

For position games, use the optional `player` directory id, `color=white|black`
(with `player`), `minRating` and `maxRating` (rounded game-average Elo),
`minYear` and `maxYear`, and `result=1-0|1/2-1/2|0-1`. Bounds are inclusive.
Follow `nextCursor` until it is null. A filtered page can return fewer than 20
games while still having a continuation cursor. Player ids and cursors apply to
the release that returned them. The v4 position index can find games outside the opening tree,
including games reached past ply 50. Game PGN requests default to the active release and also accept
an explicit active release or release 3.

## Build

Needs Node 22.18+ (TypeScript imports), `npm ci`, 7-Zip, and for the full release about 8 vCPU and 32 GB of RAM.
Plan for up to about 3 hours and 20 GB of free disk beyond the extracted PGNs, including temporary files and output.
These are planning estimates until a full build with the 1800 rule and opening resolution is measured.
The builder uses 24-byte temporary position records. At the previous build's volume that is about 5 GB,
with up to roughly three times that volume if nearly every input game is kept.

```bash
7z x otb.7z          # one .pgn file (12.3 GB for 2026-11)
NODE_OPTIONS=--max-old-space-size=12288 node scripts/xd-database/build.mjs otb.pgn \
  --out-dir out --tmp-dir tmp --version 2 --workers 7 --release 2026-11-11 --min-games-read 13000000 \
  > out/build-v2.json 2> out/build-v2.log
```

Output goes to `out/v<version>/`. Progress is logged to stderr every 30 seconds; the manifest is printed to
stdout and written to `out/v<version>/manifest.json`. A build that reads fewer than `--min-games-read` games
fails without output.

The main thread reads and filters the PGN and writes the game store and player data; `--workers` threads replay
the games with chess.js (the slow part, about 130 µs per ply; a memo skips chess.js for repeated opening moves)
and return opening matches in batches. The main thread writes completed batches in source order. Workers also
write tree position records into `2^--bucket-bits` bucket files by key range. Each bucket is then sorted and folded
into tree pages and postings by a worker. Once the sizes of the posting parts are
known, workers set the absolute posting offsets and compress the tree pages.
The parts are concatenated in key order. The output does not depend on the
number of workers (the tests check it byte for byte).

### Check

```bash
node scripts/xd-database/inspect.mjs out/v2                     # stats, file sizes and checksums, start position
node scripts/xd-database/inspect.mjs out/v2 --check 5000        # replays 5000 stored games against the tree
node scripts/xd-database/inspect.mjs out/v2 --fen "<FEN>"       # one position
node scripts/xd-database/inspect.mjs out/v2 --game 123          # one game
node scripts/xd-database/inspect.mjs out/v2 --player carlsen    # player search
```

`--check` must end with `0 errors`. It verifies the position-game ranges, top ids,
and the membership and metadata of replayed games at the positions they reach.

## Measured builds

| Release | Games read | Kept | Duplicates | Positions | Files | Time | Peak RSS | Machine |
|---|---|---|---|---|---|---|---|---|
| 2026-11-11 (v1) | 13,450,696 | 4,282,119 | 32,337 | 11,327,266 | 1.1 GB | 57 min | 5.3 GiB | 8 vCPU (QEMU), 31 GB |
| 2026-11-11 (v3) | 13,450,696 | 11,420,052 | 85,459 | 29,398,540 | 6.6 GB | 3 h 07 min | 6.8 GiB | 8 vCPU (QEMU), 31 GB |

v1 details: rejected 5,820,944 under 2100, 3,234,119 without a rating, 81,177 online; 0 games with an illegal
move in the first 50 plies. 207,501,315 position records (4.1 GB of temp files), of which 92,162,934 positions had
a single game and were left out. 16,324,498 moves, 87,049 players. Files: `games.bin` 694 MB (2.04 GB raw),
`tree.bin` 367 MB (26,728 pages; `tree.idx` 428 KB), `player-games.bin` 34 MB, `players.bin` 2.2 MB, `games.idx`
134 KB. Phase 1 (read and replay) took 56 min with 7 workers at 100% CPU; phase 2 (tree) about 2 min.
`--check 3000`: 145,036 positions, 0 errors.

v3 details (one player ≥ 1800 or both unrated): rejected 1,709,528 by rating, 162,315 online, 40,363 without a
year, 32,979 with a placeholder player; 19 source games carry a 2900 placeholder rating, stored as missing.
Openings resolved for all 11,420,052 games. 554,148,680 position records, 572,075 players. Phase 1 took
183 min with 7 workers. `--check 5000`: 241,881 positions, 0 errors; `compare` against v2 (`--sample 200`):
0 errors.

Known limit: a spelling without a comma and without a FIDE id ("Carlsen Magnus") normalizes to "magnus, c" and
stays a separate player. Most games carry a FIDE id, so this affects few games.

## Monthly update (runbook)

### Download and build

Download the matching monthly **OTB Complete** and **Lichess Broadcast** archives from the release site
listed in `src/lib/legal/credits.ts`. From the repository root, set the archive and PGN paths to the actual
filenames and use the release's date. The commands below reproduce the v4 release. Use Node 22.18+,
7-Zip, the Rust toolchain pinned in `tools/xd-position-index/rust-toolchain.toml`, and a Linux build
machine with 8 vCPU and 32 GB RAM. The full Node build took about 3 hours. The Rust release step took
414 s and peaked at about 7.6 GB of RSS, with about 10 GB of scratch space.

```bash
set -euo pipefail
version=4
release=YYYY-MM-DD
otb_archive=/path/to/otb-complete.7z
broadcast_archive=/path/to/lichess-broadcast.7z
otb_pgn=inputs/otb/otb-complete.pgn
broadcast_pgn=inputs/broadcast/lichess-broadcast.pgn

npm ci
mkdir -p out/node
sha256sum "$otb_archive" "$broadcast_archive" | tee "out/release-v${version}.sha256"
# When the publisher provides SHA-256 digests, verify against them before extracting.
# sha256sum -c /path/to/published.sha256

7z x "$otb_archive" -oinputs/otb
7z x "$broadcast_archive" -oinputs/broadcast
NODE_OPTIONS=--max-old-space-size=12288 node scripts/xd-database/build.mjs "$otb_pgn" "$broadcast_pgn" \
  --out-dir out/node --tmp-dir "tmp-v${version}" --version 3 --workers 7 \
  --release "$release" --min-games-read 13000000 \
  > "out/build-v${version}.json" 2> "out/build-v${version}.log"

(cd tools/xd-position-index && cargo build --locked --release)
xd_position_bin="$PWD/tools/xd-position-index/target/release/xd-position-index"
"$xd_position_bin" release out/node/v3 "out/v${version}"
```

The current Rust tool emits manifest version 4. For the next monthly release, choose an unused
public version and update the release tool to emit that version while preserving format version 4.
Keep the generated `out/v4-old-to-new.u32` beside the release locally. The mapping applies to the
exact Node input used for that release.

Keep the recorded SHA-256 digests with the build manifest and log. The checksummed archives can be verified
again with `sha256sum -c "out/release-v${version}.sha256"`.

### Validate and publish to R2

Validate the Node input and the Rust release before publishing.

```bash
node scripts/xd-database/inspect.mjs out/node/v3 --check 5000
"$xd_position_bin" verify out/node/v3 "out/v${version}"
```

Proceed when the Node check ends with `0 errors` and Rust verification succeeds. The public prefix
contains only manifest-listed payload files and the manifest. Keep the old-to-new mapping out of
both public storage prefixes.

Upload the version to the `chess-studio-xd` bucket (binding `XD_DATABASE`, location hint ENAM) under `xd-database/v<version>/` with
`scripts/xd-database/upload.sh`. It uses the R2 S3 API through the AWS CLI (multipart, so files over Wrangler's
300 MiB limit such as `games.bin` work), needs an R2 API token with Object Read & Write on the bucket, sends only
the files listed in `manifest.json` (refusing a manifest of another version), checks each upload's size, and
sends `manifest.json` last: a prefix that has a manifest is complete.

```bash
export XD_R2_ENDPOINT="https://<account-id>.r2.cloudflarestorage.com"
export AWS_ACCESS_KEY_ID=<r2 access key id> AWS_SECRET_ACCESS_KEY=<r2 secret access key>
scripts/xd-database/upload.sh "out/v${version}" "$version"
```

### Deploy and smoke test

When the [Brazil origin](#brazil-origin) is on, copy the release there first. After every size matches, bump the active version in `src/lib/xd-database/manifest.ts`. Open a PR with
the release date, archive digests, and validation results. Merge to trigger the production deploy, then query production.

```bash
api=https://xadrez.digital/api/xd-database
start='rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
curl -fsS -G "$api/tree" --data-urlencode "fen=$start"
curl -fsS -G "$api/games" --data-urlencode "fen=$start"
curl -fsS -D - "$api/game/0"
curl -fsS -D - "$api/game/0?release=3"
```

Confirm the tree has the expected start-position total, the position games query returns a non-empty page,
and the PGNs contain the expected headers and moves for their respective IDs. Check that
`X-XD-Database-Version` reports 4 by default and 3 for the explicit legacy lookup.

### Rollback and retention

To roll back this release, set `XD_DATABASE_VERSION` back to 3 in
`src/lib/xd-database/manifest.ts`, deploy, and repeat the smoke test with v3 as the default.
During rollback, citations saved under v4 show the load-failed
status because only v3 is active. Keep their release tags so they open again after restoring v4.

Keep v3 in R2, on the Brazil origin, and locally at `~/data/xd-database/out/v3`. SIG-1552
backtests are pinned to its game IDs, and untagged saved citations and preparation PGNs
resolve against it. Answers saved before the 2026-11-28 v3 switch may cite the wrong games.
The earlier ID assignments are unrecoverable. New citations and preparation PGNs store the
release that supplied each set of IDs. Before promoting a later release, update the retained
release allowlist for saved references that must keep opening.

Keep the latest three releases in addition to any release needed for legacy citations or
backtests. Apply this rule to both R2 and the Brazil origin.

A scheduled automatic monthly build can follow as a separate issue.

## Publish v5 from v4

Use the verified local v4 release as the input. v5 keeps v4 game IDs, games,
metadata, ratings, position postings and player files. Reuse v4's local
old-to-new sidecar for v3 ID mapping. The v5 verifier compares SHA-256 digests
of all shared payload files against the actual v4 files.

```bash
xd_out="$HOME/data/xd-database/out"
(cd tools/xd-position-index && cargo build --locked --release)
xd_position_bin="$PWD/tools/xd-position-index/target/release/xd-position-index"
/usr/bin/time -v "$xd_position_bin" release-v5 "$xd_out/v4" "$xd_out/v5"
"$xd_position_bin" verify-v5 "$xd_out/v4" "$xd_out/v5"
```

Allow at least 12 GB of free space on the output filesystem. The builder
reclaims the scratch shards before copying the shared payload files.
See the [sample measurements and full-build estimates](xd-database-position-index.md#v5-all-ply-move-tree).

Upload with `scripts/xd-database/upload.sh "$xd_out/v5" 5` using the existing
R2 configuration. Follow [Copy a release](#copy-a-release) with `version=5`
and `"$xd_out/v5/"` as the local source to populate
`/srv/xd-database/v5/` in Brazil. Verify the file sizes in both locations,
then open a separate PR setting `XD_DATABASE_VERSION` to 5. Merging that PR
deploys the cutover. Keep v3 and v4 available.

Prepare two FENs from the local data, a warm position past ply 50 with a
continuation and a singleton with a legal next move. Record the expected
total and moves with `node scripts/xd-database/inspect.mjs "$xd_out/v5" --fen "$fen"`
for each position. After deploy, query `/api/xd-database/tree` with both FENs.
Confirm the warm W/D/L matches the local tree, and the singleton has total
one and exactly one move with the game's result. Both responses must report
`index: true` and `X-XD-Database-Version: 5`. Open a game from the position
games list, then compare `/api/xd-database/game/0?release=4` with the same ID
at `?release=5`: the PGNs must match and both must report version 5. The
explicit `?release=3` lookup must still report version 3.

For rollback, set the active version back to 4.

## Brazil origin

R2 has no South American region and an uncached read costs 100–200 ms. The release files can also be served
from a local SSD in São Paulo: nginx behind a Cloudflare Tunnel, protected by a Cloudflare Access service
token. R2 stays the source of truth and the fallback. Only requests that reach a South American
Cloudflare PoP (`request.cf.continent === "SA"`) use the origin; from other continents R2 is closer, and
the long hop would time out and trip the breaker.

The Worker uses the origin only when all three secrets are set:

```bash
npx wrangler secret put XD_ORIGIN_URL            # e.g. https://xd-origin.example
npx wrangler secret put XD_ORIGIN_CLIENT_ID      # sent as CF-Access-Client-Id
npx wrangler secret put XD_ORIGIN_CLIENT_SECRET  # sent as CF-Access-Client-Secret
```

It reads `<XD_ORIGIN_URL>/xd-database/v<N>/<file>` behind the same edge range cache as R2. A range must be
answered with 206 and a whole file with 200, with the exact length and without redirects, within 800 ms
(ranges) or 1,500 ms (whole files). Otherwise that read comes from R2. After 3 consecutive failures an
isolate skips the origin for 30 s, then lets one read probe it. `Server-Timing` adds
`origin;dur=…;desc="N reads"` (attempts, including failed ones) and `fallback;desc="N"`; `r2` still counts
R2 reads only. With a valid `X-XD-Staging-Key`, `__xd_origin=0` forces R2 and `__xd_origin=1` forces the
origin; both responses are private and not cached (`bench.mjs --origin 0|1`).

### Copy a release

Copy every new version to `/srv/xd-database/v<N>/` on the origin **before** the version bump (and before
staging reads of a new version). Send `manifest.json` last. Do not use `--inplace` or `--partial`: they can
leave a half-written file under its final name. Never change the files of a published version.

```bash
origin=user@xd-origin-host
ssh "$origin" "mkdir -p /srv/xd-database/v${version}"
rsync -a --chmod=D755,F644 --exclude manifest.json --exclude "*-old-to-new.u32" "out/v${version}/" "$origin:/srv/xd-database/v${version}/"
rsync -a --chmod=F644 "out/v${version}/manifest.json" "$origin:/srv/xd-database/v${version}/"
```

Check the sizes on the origin against `manifest.json`; the command prints nothing but `sizes match`.

```bash
node -e 'for (const [name, { bytes }] of Object.entries(require(process.argv[1]).files)) if (name !== "manifest.json") console.log(`${bytes} ${name}`)' \
  "$PWD/out/v${version}/manifest.json" |
  ssh "$origin" "cd /srv/xd-database/v${version} && bad=0; while read -r bytes name; do
    [ \"\$(stat -c %s \"\$name\")\" = \"\$bytes\" ] || { echo \"mismatch: \$name\"; bad=1; }
  done; [ \$bad = 0 ] && echo 'sizes match'"
```

Remove old versions from the origin under the same retention rule as R2.

### Turn the origin off

Delete the URL secret. The Worker then reads only R2, with no code change or other deploy.

```bash
npx wrangler secret delete XD_ORIGIN_URL
```

## Opening character

After building the database, run this on the build machine against the PGNs
from the same release and commit the resulting app data file.

```sh
node --import ./scripts/test-resolve.mjs scripts/xd-database/opening-character.mjs source.pgn --out src/data/opening-character.json
```

The script accepts the same input formats as the database builder. It uses the
masters profile and requires both ratings to be at least 2300 and dates from 2000
onward, and deduplicates across inputs using the builder's 40-ply game hash.
Each game can count once at each catalog position it reaches, including by
transposition. Position keys use piece placement, side to move, and castling
rights. When a position has more than 200 games, the sample keeps the 200
lowest game hashes, giving a stable shuffled sample.

- **Decisiveness** is the share of games with a winner. White's score is
  calculated alongside it for reference.
- **Closedness** is the mean count of opposing pawns blocked head-on on the c–f
  files, across positions observed every four plies from ply 16 through 60.
  The measurement also tracks files with unequal pawn counts and diagonally
  opposed pawns that can capture one another by geometry.
- **Breadth** ranks shorter shared continuations higher. For each game, measure
  how far its continuation from the first visit to the anchor matches at least
  three other sampled games, then take the median across games.
- **Endgame tendency** is the share of eligible games that became queenless by
  ply 40. Eligible games reached ply 40 or became queenless earlier. This is a
  measure of early queen removal and requires 20 eligible games.

The JSON contains sample counts and catalog-relative percentiles for anchors
with at least 30 sampled games. Ties use their average rank and a singleton
ranks at 50. An axis with insufficient observations is null and is excluded
from that axis's ranking. Ask the Master uses the deepest catalog anchor
reached on the line and describes its profile qualitatively.
