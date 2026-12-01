# PlentyChess WASM Build

Reproducible Emscripten (WASM + pthreads + SIMD128) build of [PlentyChess](https://github.com/Yoshie2000/PlentyChess) (GPL-3.0) for browser Web Workers and Node `worker_threads`.

## Pinned Versions

- **PlentyChess commit:** `fb2e2b2` (2026-11-07)
- **NNUE network:** `0179r` (from `network.txt`, processed with `make process-net arch=ssse3 CXX=g++`)
- **Emscripten (`emsdk`):** `7.0.1` (installed automatically into `~/.cache/chess-studio/emsdk`)
- **Expected `bench` node count:** `3,788,658`

## Build

```bash
bash scripts/engine/plentychess/build.sh
```

This clones PlentyChess at `fb2e2b2` into a temporary directory, applies `patches/*.patch`, downloads and permutes the `0179r` network, compiles with `emcc`/`em++`, and writes:

- `public/engine/plentychess/plentychess-fb2e2b2-0179r.js` (committed)
- `public/engine/plentychess/plentychess-fb2e2b2-0179r.wasm` (gitignored; local testing only)

## Smoke Test

```bash
node scripts/engine/plentychess/smoke.mjs
```

Verifies:
1. `bench` against the WASM build produces `3,788,658` nodes.
2. Driving the worker via `postMessage` (`post.js`) handles `uci`, `setoption name Threads value 4`, `Hash`, `MultiPV`, `isready`, `ucinewgame`, `go movetime 2000`, `go depth 8`, and `go infinite` + `stop`.

## Production Hosting (R2)

The `.wasm` binary is ~85 MB (above Cloudflare Pages/Workers static asset limits) and is **not** committed to git (`public/engine/plentychess/*.wasm` is gitignored). In production it is served by `app/engine/[...path]/route.ts` from the `chess-studio-engine` R2 bucket at key:

```
engine/plentychess/plentychess-fb2e2b2-0179r.wasm
```

## Architecture Notes

- **NNUE embedding (`patches/01-nnue-embed.patch`):** Replaces `incbin` (unsupported by Emscripten assembly) with C23 `#embed "../processed.bin"` under `__EMSCRIPTEN__`.
- **Non-blocking UCI (`patches/02-uci-emscripten.patch`):** Exports `uci_command(const char*)` and returns from `main()` with `-sEXIT_RUNTIME=0` instead of blocking in `std::getline(std::cin, ...)`.
- **Pthread pool (`-sPTHREAD_POOL_SIZE=32`):** Pre-spawns enough pthread workers so `ThreadPool::resize()` and `TT.clear()` never deadlock waiting for the worker event loop to create threads.
- **Worker glue (`post.js`):** On the main worker (`!ENVIRONMENT_IS_PTHREAD`), queues incoming `postMessage` strings until `main()` finishes (`postRun`), dispatches them to `uci_command`, and posts each `stdout` line back via `postMessage`.
