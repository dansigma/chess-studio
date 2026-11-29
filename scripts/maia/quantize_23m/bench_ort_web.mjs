#!/usr/bin/env node
/**
 * Benchmark onnxruntime-web WASM inference in Node at batch=1 on HumanFish Nov 2026 positions.
 * Uses the exact runtime shipped in public/engine/maia/ort/1.31.1/.
 */

import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { Chess } from "chess.js";
import { env, InferenceSession, Tensor } from "onnxruntime-web/wasm";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, "../../..");

const HISTORY_LENGTH = 8;
const BOARD_SQUARES = 64;
const TOKEN_WIDTH = HISTORY_LENGTH * 12 + 1;
const FILES = "abcdefgh";
const PIECES = "pnbrqk";

function squareIndex(square, mirror) {
  const rank = Number(square[1]);
  return (mirror ? 8 - rank : rank - 1) * 8 + FILES.indexOf(square[0]);
}

function encodeHistory(fens) {
  const history = fens.slice(-HISTORY_LENGTH);
  const padding = HISTORY_LENGTH - history.length;
  const tokens = new Float32Array(BOARD_SQUARES * TOKEN_WIDTH);

  history.forEach((fen, index) => {
    const board = new Chess(fen);
    const mirror = board.turn() === "b";
    for (const rank of board.board()) {
      for (const piece of rank) {
        if (!piece) continue;
        const square = squareIndex(piece.square, mirror);
        const channel = PIECES.indexOf(piece.type) + (piece.color === board.turn() ? 0 : 6);
        const firstSlot = index === 0 ? 0 : padding + index;
        for (let slot = firstSlot; slot <= padding + index; slot++) {
          tokens[square * TOKEN_WIDTH + slot * 12 + channel] = 1;
        }
      }
    }
  });
  return tokens;
}

function encodePositionFromMoves(movesUci) {
  const board = new Chess();
  const n = movesUci.length;
  const startCapture = Math.max(0, n - (HISTORY_LENGTH - 1));
  const fens = [];
  if (startCapture === 0) {
    fens.push(board.fen());
  }
  for (let i = 0; i < n; i++) {
    const uci = movesUci[i];
    const from = uci.slice(0, 2);
    const to = uci.slice(2, 4);
    const promotion = uci.length > 4 ? uci[4] : undefined;
    board.move({ from, to, promotion });
    if (i + 1 >= startCapture) {
      fens.push(board.fen());
    }
  }
  return encodeHistory(fens);
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = (p / 100) * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

function parseArgs(argv) {
  const args = {
    model: "",
    threads: 1,
    positions: "/home/danilo/data/maia/humanfish-nov2026/positions.jsonl",
    limit: 100,
    warmup: 5,
    label: "",
  };
  for (let i = 2; i < argv.length; i++) {
    const key = argv[i];
    const val = argv[++i];
    if (key === "--model") args.model = val;
    else if (key === "--threads") args.threads = Number(val);
    else if (key === "--positions") args.positions = val;
    else if (key === "--limit") args.limit = Number(val);
    else if (key === "--warmup") args.warmup = Number(val);
    else if (key === "--label") args.label = val;
    else throw new Error(`Unknown arg: ${key}`);
  }
  if (!args.model) throw new Error("--model is required");
  return args;
}

async function main() {
  const args = parseArgs(process.argv);

  env.wasm.numThreads = args.threads;
  env.wasm.proxy = false;
  const ortDir = resolve(REPO_ROOT, "public/engine/maia/ort/1.31.1");
  env.wasm.wasmBinary = await readFile(resolve(ortDir, "ort-wasm-simd-threaded.wasm"));
  env.wasm.wasmPaths = `${ortDir}/`;

  const rawLines = (await readFile(args.positions, "utf8"))
    .split("\n")
    .filter((l) => l.trim().length > 0)
    .slice(0, args.limit);

  const encoded = rawLines.map((line) => {
    const pos = JSON.parse(line);
    const elo = pos.side_to_move === "white" ? pos.white_elo : pos.black_elo;
    return {
      tokens: encodePositionFromMoves(pos.moves_uci),
      elo: BigInt(elo),
    };
  });

  const modelBytes = await readFile(args.model);
  const tLoad0 = performance.now();
  const session = await InferenceSession.create(modelBytes, {
    executionProviders: ["wasm"],
  });
  const loadMs = performance.now() - tLoad0;

  for (let i = 0; i < Math.min(args.warmup, encoded.length); i++) {
    const item = encoded[i];
    const rating = new Tensor("int64", BigInt64Array.of(item.elo), [1]);
    await session.run(
      {
        tokens: new Tensor("float32", item.tokens, [1, BOARD_SQUARES, TOKEN_WIDTH]),
        self_elo: rating,
        oppo_elo: rating,
      },
      ["move_logits", "value_logits"],
    );
  }

  const latencies = [];
  for (const item of encoded) {
    const rating = new Tensor("int64", BigInt64Array.of(item.elo), [1]);
    const tokensTensor = new Tensor("float32", item.tokens, [1, BOARD_SQUARES, TOKEN_WIDTH]);
    const t0 = performance.now();
    await session.run(
      {
        tokens: tokensTensor,
        self_elo: rating,
        oppo_elo: rating,
      },
      ["move_logits", "value_logits"],
    );
    latencies.push(performance.now() - t0);
  }

  const sorted = [...latencies].sort((a, b) => a - b);
  const meanMs = latencies.reduce((a, b) => a + b, 0) / latencies.length;
  const result = {
    label: args.label || args.model,
    model: args.model,
    threads: args.threads,
    n: latencies.length,
    load_ms: Number(loadMs.toFixed(2)),
    median_ms: Number(percentile(sorted, 50).toFixed(2)),
    p95_ms: Number(percentile(sorted, 95).toFixed(2)),
    mean_ms: Number(meanMs.toFixed(2)),
    min_ms: Number(sorted[0].toFixed(2)),
    max_ms: Number(sorted[sorted.length - 1].toFixed(2)),
  };
  console.log(JSON.stringify(result));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
