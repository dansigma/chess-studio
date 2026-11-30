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
