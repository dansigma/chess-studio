#!/usr/bin/env node
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import readline from "node:readline";

// stockfish.js is a UMD build that expects a CommonJS wrapper.
const require = createRequire(import.meta.url);

const sfPath = process.argv[2];
const wasmPath = process.argv[3];

if (!sfPath || !wasmPath) {
  console.error("Usage: sf_worker.mjs <stockfish.js> <stockfish.wasm>");
  process.exit(2);
}

const code = fs.readFileSync(sfPath, "utf8");
const mod = { exports: {} };
const fn = new Function("exports", "require", "module", "__filename", "__dirname", code);
fn(mod.exports, require, mod, sfPath, path.dirname(sfPath));

const Stockfish = mod.exports;
const engine = {
  locateFile: (f) => (f.includes(".wasm") ? wasmPath : sfPath),
  listener: (line) => process.stdout.write(line + "\n"),
};

Stockfish()(engine).then((sf) => {
  const rl = readline.createInterface({ input: process.stdin, terminal: false });
  rl.on("line", (line) => {
    const cmd = line.trim();
    if (!cmd) return;
    sf.ccall("command", null, ["string"], [cmd]);
    if (cmd === "quit") {
      process.exit(0);
    }
  });
});
