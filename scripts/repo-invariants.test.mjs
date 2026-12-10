import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import test from "node:test";
import { parseMigrationFilenames } from "./check-prod-migrations.mjs";

// Repo-wide invariants that used to live only as prose in README.md.

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8" });
}

const WORKERS_ASSET_LIMIT = 25 * 1024 * 1024;

test("public/: every tracked file fits the Cloudflare Workers 25 MiB static-asset limit", () => {
  const tooBig = git("ls-files", "-z", "public")
    .split("\0")
    .filter(Boolean)
    .filter((file) => statSync(file).size > WORKERS_ASSET_LIMIT);
  assert.deepEqual(tooBig, [], "serve these from R2 (see app/engine/[...path]/route.ts) and gitignore them");
});

test("public/: the full NNUE engine binaries stay gitignored (they are served from R2)", () => {
  for (const file of ["public/engine/stockfish-19-single.wasm", "public/engine/full/stockfish-19.wasm"]) {
    assert.doesNotThrow(() => git("check-ignore", "-q", file), `${file} must be gitignored`);
  }
});

test("supabase/migrations: every file is <version>_<name>.sql with a unique version", () => {
  const files = readdirSync("supabase/migrations").filter((f) => !f.startsWith("."));
  const { malformed } = parseMigrationFilenames(files);
  assert.deepEqual(malformed, []);
});

test("component tests: files that use RTL `screen` import test-utils/dom first", () => {
  // Testing Library binds `screen` to document.body when it is imported, so
  // the happy-dom globals from src/test-utils/dom.ts must already exist.
  const offenders = [];
  const files = git("ls-files", "*.test.tsx", "*.test.ts").split("\n").filter(Boolean);
  for (const file of files) {
    const source = readFileSync(file, "utf8");
    const rtl = source.search(/import\s*\{[^}]*\bscreen\b[^}]*\}\s*from\s*["']@testing-library\/react["']/);
    if (rtl === -1) continue;
    const dom = source.search(/(?:from|import)\s*["'][^"']*test-utils\/dom(?:\.ts)?["']/);
    if (dom === -1 || dom > rtl) offenders.push(file);
  }
  assert.deepEqual(offenders, [], "import { setupDom } from test-utils/dom before @testing-library/react");
});
