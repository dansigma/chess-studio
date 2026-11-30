# Xadrez Digital v4.1 test release

From the repo root, install npm dependencies and run:

```sh
source ~/.cargo/env
node --experimental-strip-types app/api/xd-database/fixtures/regenerate-v4.mjs
```

The generator builds a v3 database from synthetic PGNs with the JavaScript
builder, removes one stored date to model an unknown year, then runs the Rust
`release` and `verify` commands. Its 601 games include 600 that transpose to
the same position, across three posting blocks, plus one unique position at ply
53. The cold directory is stored gzip-compressed in Git and expanded by the test
source. The tests run without Cargo.

## v5 all-ply tree

```sh
node app/api/xd-database/fixtures/regenerate-v5.mjs
```

The generator builds v3 and v4 from four synthetic games, builds v5 from v4,
and runs `verify-v5` against the generated v4 payload. The v5 fixture retains
the old tree pages alongside the new ones for reader compatibility tests.
Three games reach the same warm position at ply 53 by two move orders. One
ends there. The fourth game supplies a cold continuation and terminal hit.
