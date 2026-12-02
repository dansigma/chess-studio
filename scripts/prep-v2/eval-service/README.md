# Preparação v2 — Evaluation Service (`eval-service`)

Local evaluation service running on the desktop (`RTX 3090`, 24-core WSL Ubuntu 24.04) that combines **Stockfish 19** (MultiPV, cp/mate kept separate, WDL, depth, nodes) with the **Full Maia3-23M stack** (fine-tuned `ft.onnx` + raw FIDE Elo for both players + temperature scaling + `rerank-v2` MLP + classical/combined calibration) backed by a persistent **SQLite WAL** cache.

## Endpoints & CLI

- `GET /health` — returns Stockfish version/net, worker/thread pool config, active ONNX provider (`CUDAExecutionProvider` or `CPUExecutionProvider`), default temperature, and cache entry count.
- `POST /eval` — evaluates a single position:
  - Request: `{ fen, history_fens?, elo=2000, oppo_elo?, budget="search"|"deep_leaf", depth?, nodes?, multipv=5, previous_uci?, use_cache=true }`
  - Budgets: `"search"` (depth 20 by default, configurable) and `"deep_leaf"` (depth 30).
  - Returns Stockfish MultiPV lines (`move`, `pv`, `cp` or `mate` kept strictly separate, `wdl`, `depth`, `nodes`) and Full Maia (`moves` covering every legal move summing to `1.0`, `chances`, `raw_chances`, `expected_score_stm`, `expected_score_white`, `temperature`).
- `POST /eval/batch` — evaluates a list of positions concurrently across the Stockfish worker pool.
- CLI: `eval-position --fen "..." --elo 2000 --budget search --pretty`

## Cache Key & Normalization

- **Position key:** Exact match with `bookKey` in `src/chess/opening-book.ts` (`fnv1a64PositionHash` over the normalized 4-field FEN: piece placement, side to move, castling rights, and en passant square **only when legal**; halfmove/fullmove clocks ignored). Transpositions share the same position key.
- **Full cache key:** SHA-256 over `(position_key, sf_binary_sha256, sf_version, sf_net, budget, depth, nodes, multipv, maia_sha256, rerank_sha256, elo, oppo_elo, temperature)`.
- **Shallow never satisfies deep:** `budget`, `depth`, and `nodes` are part of the primary key, so a depth-20 `"search"` entry is never returned for a depth-30 `"deep_leaf"` request.
- **Temperature:** Reads `scripts/prep-v2/calibration/maia-temperature-v1.json` when present (defaults to `1.0` otherwise) and records the exact temperature used in the cache key and SQLite row.
- **SQLite WAL:** `PRAGMA journal_mode=WAL`, `PRAGMA synchronous=NORMAL`, `PRAGMA busy_timeout=30000` for safe concurrent access across workers.

## Running as a systemd User Unit (`prep-v2-eval`)

The service binds only to `127.0.0.1:8765` inside WSL. CUDA under `systemd-run --user` requires `/usr/lib/wsl/lib` on both `PATH` and `LD_LIBRARY_PATH` (with CPU fallback automatic if CUDA is unavailable).

Start:
```bash
systemd-run --user --unit=prep-v2-eval --collect \
  --setenv=PATH=/usr/lib/wsl/lib:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
  --setenv=LD_LIBRARY_PATH=/usr/lib/wsl/lib \
  --setenv=PREP_V2_SF_WORKERS=24 \
  --setenv=PREP_V2_SF_THREADS=1 \
  --working-directory=/home/danilo/prep-v2/eval-service \
  /home/danilo/prep-v2/eval-service/.venv/bin/uvicorn eval_service.app:app --host 127.0.0.1 --port 8765
```

Check status / logs / stop:
```bash
systemctl --user status prep-v2-eval
journalctl --user -u prep-v2-eval -n 50 --no-pager
systemctl --user stop prep-v2-eval
```

### Reaching the Service from the VM

WSL2 forwards `127.0.0.1:8765` to Windows localhost, so an SSH tunnel from the VM reaches it directly:
```bash
ssh -N -L 8765:127.0.0.1:8765 Danilo@desktop
```
Then on the VM:
```bash
curl -s http://127.0.0.1:8765/health
```

## Benchmark (Desktop: RTX 3090, 24 cores, 15 GiB RAM)

Measured with `bench.py` (MultiPV 5, Stockfish 19 + Full Maia3-23M on `CUDAExecutionProvider`).
Note: Another agent's SIG-1622 PGN sampling job (`sample_heldout.py`, ~1 CPU core) was running concurrently on the desktop during these benchmarks.

### `search` budget (depth 20, 24 positions)

| Split (N processes × T threads) | Cores | Elapsed (s) | Throughput (pos/s) | Throughput (pos/hour) |
| --- | ---: | ---: | ---: | ---: |
| `24x1` | 24 | 12.685 | 1.892 | **6,811.3** |
| `12x2` | 24 | 19.114 | 1.256 | 4,520.3 |
| `8x3` | 24 | 27.989 | 0.857 | 3,086.9 |
| `6x4` | 24 | 33.582 | 0.715 | 2,572.8 |

### `deep_leaf` budget (depth 30, 4 opening positions)

| Split (N processes × T threads) | Cores | Elapsed (s) | Throughput (pos/s) | Throughput (pos/hour) |
| --- | ---: | ---: | ---: | ---: |
| `4x6` | 24 | 118.727 | 0.034 | **121.3** |

*(Note: during `deep_leaf` benchmarking, SIG-1622's `run_sf_heldout.py --workers 12` was also running concurrently on the desktop, sharing CPU cores.)*

**Chosen production split:** `24x1` (`PREP_V2_SF_WORKERS=24`, `PREP_V2_SF_THREADS=1`), because independent position parallelism across 24 single-threaded Stockfish processes scales far better than LazySMP multi-threading per position for tree search (`6,811.3 pos/hour` at depth 20).

## Examples (Depth 20 & 30, Elo 2000 & 2400, + Cache Hit)

Generated against the live `prep-v2-eval` service (`examples.py --url http://127.0.0.1:8765`) with 8-ply history:

### Start position
FEN: `rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1` | `position_key`: `e7550032f70614fc`

- **search** (depth 20, 2,052,173 nodes, 5039.0 ms) | **Elo 2000** (T=1.0, E[score_stm]=0.5411):
  - SF #1: `d2d4` (cp 31, WDL=[61, 934, 5], PV=`d2d4 g8f6 c2c4 e7e6 g1f3 b7b6`)
  - Maia top-3 (sum=1.0): `e2e4` (0.471), `d2d4` (0.347), `g1f3` (0.088)
- **search** (depth 20, 2,052,173 nodes, 5126.4 ms) | **Elo 2400** (T=1.0, E[score_stm]=0.5313):
  - SF #1: `d2d4` (cp 31, WDL=[61, 934, 5], PV=`d2d4 g8f6 c2c4 e7e6 g1f3 b7b6`)
  - Maia top-3 (sum=1.0): `e2e4` (0.403), `d2d4` (0.385), `g1f3` (0.135)
- **deep_leaf** (depth 30, 28,479,846 nodes, 44567.8 ms) | **Elo 2000** (T=1.0, E[score_stm]=0.5353):
  - SF #1: `e2e4` (cp 22, WDL=[43, 949, 8], PV=`e2e4 e7e5 g1f3 b8c6 f1b5 g8f6`)
  - Maia top-3 (sum=1.0): `e2e4` (0.491), `d2d4` (0.333), `g1f3` (0.083)
- **deep_leaf** (depth 30, 28,479,846 nodes, 44410.9 ms) | **Elo 2400** (T=1.0, E[score_stm]=0.5247):
  - SF #1: `e2e4` (cp 22, WDL=[43, 949, 8], PV=`e2e4 e7e5 g1f3 b8c6 f1b5 g8f6`)
  - Maia top-3 (sum=1.0): `e2e4` (0.435), `d2d4` (0.358), `g1f3` (0.132)
- **Cache hit demo** (`search`, Elo 2000, 2nd call): `cache_hit=True`, elapsed **0.28 ms**

### Sicilian Najdorf (1.e4 c5 2.Nf3 d6 3.d4 cxd4 4.Nxd4 Nf6 5.Nc3 a6)
FEN: `rnbqkb1r/1p2pppp/p2p1n2/8/3NP3/2N5/PPP2PPP/R1BQKB1R w KQkq - 0 6` | `position_key`: `92eb601f769d87d8`

- **search** (depth 20, 2,981,791 nodes, 6679.0 ms) | **Elo 2000** (T=1.0, E[score_stm]=0.5382):
  - SF #1: `c1e3` (cp 34, WDL=[62, 934, 4], PV=`c1e3 e7e5 d4b3 c8e6 f2f3 f8e7`)
  - Maia top-3 (sum=1.0): `c1e3` (0.319), `c1g5` (0.242), `f1e2` (0.140)
- **search** (depth 20, 2,981,791 nodes, 6308.8 ms) | **Elo 2400** (T=1.0, E[score_stm]=0.5334):
  - SF #1: `c1e3` (cp 34, WDL=[62, 934, 4], PV=`c1e3 e7e5 d4b3 c8e6 f2f3 f8e7`)
  - Maia top-3 (sum=1.0): `c1e3` (0.408), `c1g5` (0.178), `h2h3` (0.110)
- **deep_leaf** (depth 30, 40,077,671 nodes, 63797.9 ms) | **Elo 2000** (T=1.0, E[score_stm]=0.5389):
  - SF #1: `c1e3` (cp 35, WDL=[65, 931, 4], PV=`c1e3 e7e5 d4b3 c8e6 d1d2 b8d7`)
  - Maia top-3 (sum=1.0): `c1e3` (0.311), `c1g5` (0.217), `f1e2` (0.145)
- **deep_leaf** (depth 30, 40,077,671 nodes, 63529.9 ms) | **Elo 2400** (T=1.0, E[score_stm]=0.5341):
  - SF #1: `c1e3` (cp 35, WDL=[65, 931, 4], PV=`c1e3 e7e5 d4b3 c8e6 d1d2 b8d7`)
  - Maia top-3 (sum=1.0): `c1e3` (0.398), `c1g5` (0.171), `h2h3` (0.122)
- **Cache hit demo** (`search`, Elo 2000, 2nd call): `cache_hit=True`, elapsed **0.41 ms**

### Queen's Gambit Declined (1.d4 d5 2.c4 e6 3.Nc3 Nf6)
FEN: `rnbqkb1r/ppp2ppp/4pn2/3p4/2PP4/2N5/PP2PPPP/R1BQKBNR w KQkq - 2 4` | `position_key`: `4ce9a72ff9c29c74`

- **search** (depth 20, 2,009,043 nodes, 4456.0 ms) | **Elo 2000** (T=1.0, E[score_stm]=0.5342):
  - SF #1: `g1f3` (cp 23, WDL=[44, 948, 8], PV=`g1f3 f8b4 c1g5 h7h6 d1a4 b8c6`)
  - Maia top-3 (sum=1.0): `c4d5` (0.376), `c1g5` (0.306), `g1f3` (0.276)
- **search** (depth 20, 2,009,043 nodes, 4825.8 ms) | **Elo 2400** (T=1.0, E[score_stm]=0.5256):
  - SF #1: `g1f3` (cp 23, WDL=[44, 948, 8], PV=`g1f3 f8b4 c1g5 h7h6 d1a4 b8c6`)
  - Maia top-3 (sum=1.0): `c4d5` (0.489), `g1f3` (0.304), `c1g5` (0.192)
- **deep_leaf** (depth 30, 28,832,485 nodes, 45638.5 ms) | **Elo 2000** (T=1.0, E[score_stm]=0.5323):
  - SF #1: `c4d5` (cp 20, WDL=[39, 953, 8], PV=`c4d5 e6d5 c1g5 f8e7 e2e3 h7h6`)
  - Maia top-3 (sum=1.0): `c4d5` (0.378), `c1g5` (0.309), `g1f3` (0.269)
- **deep_leaf** (depth 30, 28,832,485 nodes, 45785.9 ms) | **Elo 2400** (T=1.0, E[score_stm]=0.5234):
  - SF #1: `c4d5` (cp 20, WDL=[39, 953, 8], PV=`c4d5 e6d5 c1g5 f8e7 e2e3 h7h6`)
  - Maia top-3 (sum=1.0): `c4d5` (0.493), `g1f3` (0.296), `c1g5` (0.194)
- **Cache hit demo** (`search`, Elo 2000, 2nd call): `cache_hit=True`, elapsed **0.41 ms**

### Sharp tactical: Traxler / Fried Liver (1.e4 e5 2.Nf3 Nc6 3.Bc4 Nf6 4.Ng5 Bc5 5.Nxf7)
FEN: `r1bqk2r/pppp1Npp/2n2n2/2b1p3/2B1P3/8/PPPP1PPP/RNBQK2R b KQkq - 0 5` | `position_key`: `d6a3ba5a4b91a250`

- **search** (depth 20, 4,978,008 nodes, 9022.3 ms) | **Elo 2000** (T=1.0, E[score_stm]=0.4695):
  - SF #1: `c5f2` (cp -71, WDL=[1, 762, 237], PV=`c5f2 e1f1 d8e7 f7h8 d7d5 e4d5`)
  - Maia top-3 (sum=1.0): `c5f2` (0.959), `d8e7` (0.036), `h8f8` (0.001)
- **search** (depth 20, 4,978,008 nodes, 9562.1 ms) | **Elo 2400** (T=1.0, E[score_stm]=0.4623):
  - SF #1: `c5f2` (cp -71, WDL=[1, 762, 237], PV=`c5f2 e1f1 d8e7 f7h8 d7d5 e4d5`)
  - Maia top-3 (sum=1.0): `c5f2` (0.876), `d8e7` (0.110), `h8f8` (0.003)
- **deep_leaf** (depth 30, 161,704,568 nodes, 211819.3 ms) | **Elo 2000** (T=1.0, E[score_stm]=0.4959):
  - SF #1: `c5f2` (cp -35, WDL=[4, 929, 67], PV=`c5f2 e1f2 f6e4 f2e3 d8h4 g2g3`)
  - Maia top-3 (sum=1.0): `c5f2` (0.987), `d8e7` (0.011), `h8f8` (0.001)
- **deep_leaf** (depth 30, 161,704,568 nodes, 211446.5 ms) | **Elo 2400** (T=1.0, E[score_stm]=0.4943):
  - SF #1: `c5f2` (cp -35, WDL=[4, 929, 67], PV=`c5f2 e1f2 f6e4 f2e3 d8h4 g2g3`)
  - Maia top-3 (sum=1.0): `c5f2` (0.965), `d8e7` (0.029), `h8f8` (0.002)
- **Cache hit demo** (`search`, Elo 2000, 2nd call): `cache_hit=True`, elapsed **0.43 ms**
