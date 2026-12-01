import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../..");
const ENGINE_DIR = path.join(REPO_ROOT, "public/engine/plentychess");
const ENGINE_BASE = "plentychess-fb2e2b2-0179r";
const EXPECTED_BENCH_NODES = 3788658;

// Root package.json sets "type": "module", so Node treats .js as ESM (and resolves symlinks).
// Copy the .js to a .cjs file in a temp directory alongside a symlinked .wasm so Node runs it as CommonJS.
const tempDir = mkdtempSync(path.join(os.tmpdir(), "plentychess-smoke-"));
const WORKER_PATH = path.join(tempDir, `${ENGINE_BASE}.cjs`);
copyFileSync(path.join(ENGINE_DIR, `${ENGINE_BASE}.js`), WORKER_PATH);
symlinkSync(path.join(ENGINE_DIR, `${ENGINE_BASE}.wasm`), path.join(tempDir, `${ENGINE_BASE}.wasm`));

async function runBench() {
  console.log("==> Running bench...");
  const child = spawn(process.execPath, [WORKER_PATH, "bench"], {
    stdio: ["ignore", "pipe", "pipe"],
  });

  let stdout = "";
  let stderr = "";
  let settled = false;

  const benchResult = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill("SIGKILL");
        reject(new Error(`bench timed out.\nstdout:\n${stdout}\nstderr:\n${stderr}`));
      }
    }, 120_000);

    const parseBench = () => {
      const combined = `${stdout}\n${stderr}`;
      const nodesMatch = combined.match(/Nodes searched\s*:\s*(\d+)/);
      const npsMatch = combined.match(/Nodes\/second\s*:\s*(\d+)/);
      if (!nodesMatch) return null;
      return {
        nodes: Number(nodesMatch[1]),
        nps: npsMatch ? Number(npsMatch[1]) : null,
        raw: `Nodes searched: ${nodesMatch[1]}${npsMatch ? ` (${npsMatch[1]} nps)` : ""}`,
      };
    };

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString("utf8");
    });

    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
      const parsed = parseBench();
      if (parsed && !settled) {
        settled = true;
        clearTimeout(timeout);
        child.kill("SIGKILL");
        resolve(parsed);
      }
    });

    child.on("error", (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timeout);
        reject(err);
      }
    });

    child.on("exit", (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timeout);
        const parsed = parseBench();
        if (parsed) {
          resolve(parsed);
        } else {
          reject(
            new Error(
              `bench exited (${code}) without node count.\nstdout:\n${stdout}\nstderr:\n${stderr}`,
            ),
          );
        }
      }
    });
  });

  console.log(`  bench result: ${benchResult.raw}`);
  assert.equal(
    benchResult.nodes,
    EXPECTED_BENCH_NODES,
    `Expected bench nodes ${EXPECTED_BENCH_NODES}, got ${benchResult.nodes}`,
  );
  console.log(`  PASS: bench node count == ${EXPECTED_BENCH_NODES}`);
}

function createUciDriver(workerPath) {
  const worker = new Worker(workerPath);
  const waiters = [];

  worker.on("message", (msg) => {
    const line = String(msg);
    for (let i = 0; i < waiters.length; i++) {
      const w = waiters[i];
      if (w.onLine) {
        w.onLine(line);
      }
      if (w.predicate(line)) {
        waiters.splice(i, 1);
        clearTimeout(w.timer);
        w.resolve(line);
        break;
      }
    }
  });

  worker.on("error", (err) => {
    while (waiters.length > 0) {
      const w = waiters.shift();
      clearTimeout(w.timer);
      w.reject(err);
    }
  });

  function send(cmd) {
    worker.postMessage(cmd);
  }

  function waitFor(predicate, { timeoutMs = 30_000, onLine } = {}) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = waiters.indexOf(entry);
        if (idx !== -1) waiters.splice(idx, 1);
        reject(new Error(`Timed out waiting for UCI response after ${timeoutMs}ms`));
      }, timeoutMs);
      const entry = { predicate, resolve, reject, timer, onLine };
      waiters.push(entry);
    });
  }

  async function close() {
    await worker.terminate();
  }

  return { send, waitFor, close };
}

async function runWorkerUciChecks() {
  console.log("==> Running UCI worker_threads checks...");
  const driver = createUciDriver(WORKER_PATH);

  try {
    driver.send("uci");
    await driver.waitFor((line) => line === "uciok");
    console.log("  PASS: uci -> uciok");

    driver.send("setoption name Threads value 4");
    driver.send("setoption name Hash value 32");
    driver.send("setoption name MultiPV value 2");
    driver.send("isready");
    await driver.waitFor((line) => line === "readyok");
    console.log("  PASS: setoption (Threads=4, Hash=32, MultiPV=2) + isready -> readyok");

    driver.send("ucinewgame");
    driver.send("isready");
    await driver.waitFor((line) => line === "readyok");
    console.log("  PASS: ucinewgame + isready -> readyok");

    driver.send("position startpos");

    // 1. go movetime 2000
    let lastInfo = null;
    driver.send("go movetime 2000");
    const movetimeBest = await driver.waitFor(
      (line) => line.startsWith("bestmove "),
      {
        timeoutMs: 30_000,
        onLine: (line) => {
          if (line.startsWith("info ") && line.includes(" pv ")) {
            lastInfo = line;
          }
        },
      },
    );
    assert.ok(lastInfo, "Expected at least one info line before bestmove for go movetime");
    console.log(`  [movetime] ${lastInfo}`);
    console.log(`  [movetime] ${movetimeBest}`);

    // 2. go depth 8
    lastInfo = null;
    driver.send("go depth 8");
    const depthBest = await driver.waitFor(
      (line) => line.startsWith("bestmove "),
      {
        timeoutMs: 30_000,
        onLine: (line) => {
          if (line.startsWith("info ") && line.includes(" pv ")) {
            lastInfo = line;
          }
        },
      },
    );
    assert.ok(lastInfo, "Expected at least one info line before bestmove for go depth");
    console.log(`  [depth 8]  ${lastInfo}`);
    console.log(`  [depth 8]  ${depthBest}`);

    // 3. go infinite + stop after 1s
    lastInfo = null;
    driver.send("go infinite");
    const infinitePromise = driver.waitFor(
      (line) => line.startsWith("bestmove "),
      {
        timeoutMs: 30_000,
        onLine: (line) => {
          if (line.startsWith("info ") && line.includes(" pv ")) {
            lastInfo = line;
          }
        },
      },
    );
    await new Promise((r) => setTimeout(r, 1000));
    driver.send("stop");
    const infiniteBest = await infinitePromise;
    assert.ok(lastInfo, "Expected at least one info line before bestmove for go infinite");
    console.log(`  [infinite] ${lastInfo}`);
    console.log(`  [infinite] ${infiniteBest}`);
    console.log("  PASS: go movetime, go depth, go infinite + stop");
  } finally {
    await driver.close();
  }
}

try {
  await runBench();
  await runWorkerUciChecks();
  console.log("==> All PlentyChess WASM smoke checks passed.");
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}
