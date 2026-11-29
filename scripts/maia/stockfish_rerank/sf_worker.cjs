#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");
const readline = require("readline");

const sfPath = process.argv[2];
const wasmPath = process.argv[3];

if (!sfPath || !wasmPath) {
  console.error("Usage: sf_worker.cjs <stockfish.js> <stockfish.wasm>");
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
