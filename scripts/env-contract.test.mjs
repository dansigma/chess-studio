import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";

// `.env.example` is the env-var contract: every variable the app reads is
// listed there (commented out when optional), nothing listed is dead, and no
// secret can reach the browser bundle.

const SOURCE_PATHS = ["src", "app", "proxy.ts", "next.config.ts", "vite.config.ts", "scripts/release-sha.mjs"];

/** Read by the build or tests only; not deploy configuration. */
const NOT_DEPLOY_CONFIG = new Map([
  ["NODE_ENV", "set by Next/Vite"],
  ["NEXT_ALIAS_WORKERD_STUB", "set by the `build` npm script"],
  ["WORKERS_CI_COMMIT_SHA", "set by Cloudflare Workers Builds"],
  ["NEXT_PUBLIC_E2E_REVIEW_FAKE", "Playwright webServer only"],
]);

const SECRET_NAME = /SECRET|SERVICE_ROLE|API_KEY|PASSWORD|PRIVATE/;

function trackedSourceFiles() {
  return execFileSync("git", ["ls-files", "--", ...SOURCE_PATHS], { encoding: "utf8" })
    .split("\n")
    .filter((file) => /\.(m?[jt]sx?)$/.test(file) && !/\.test\.[mc]?[jt]sx?$/.test(file) && !file.includes("/test-utils/"));
}

function workerBindings() {
  const config = readFileSync("cloudflare.config.ts", "utf8");
  return new Set([...config.matchAll(/^\s*([A-Z][A-Z0-9_]+):\s*bindings\./gm)].map((m) => m[1]));
}

function readsByFile() {
  const bindings = workerBindings();
  const reads = new Map();
  for (const file of trackedSourceFiles()) {
    const source = readFileSync(file, "utf8");
    const names = new Set();
    for (const m of source.matchAll(/\benv\.([A-Z][A-Z0-9_]{2,})\b|\benv\[["']([A-Z][A-Z0-9_]+)["']\]/g)) {
      const name = m[1] ?? m[2];
      if (!bindings.has(name)) names.add(name);
    }
    if (names.size > 0) reads.set(file, names);
  }
  return reads;
}

function documentedNames() {
  const example = readFileSync(".env.example", "utf8");
  return new Set([...example.matchAll(/^#?\s?([A-Z][A-Z0-9_]+)=/gm)].map((m) => m[1]));
}

test("env contract: every env var the app reads is in .env.example", () => {
  const documented = documentedNames();
  const missing = [];
  for (const [file, names] of readsByFile()) {
    for (const name of names) {
      if (!documented.has(name) && !NOT_DEPLOY_CONFIG.has(name)) missing.push(`${name} (read in ${file})`);
    }
  }
  assert.deepEqual(missing, [], "add these to .env.example with a one-line comment");
});

test("env contract: .env.example lists no variable the app no longer reads", () => {
  const read = new Set([...readsByFile().values()].flatMap((names) => [...names]));
  const dead = [...documentedNames()].filter((name) => !read.has(name));
  assert.deepEqual(dead, [], "remove these from .env.example (or the code that should read them is gone)");
});

test("env contract: no secret is NEXT_PUBLIC_ (inlined into the browser bundle)", () => {
  const all = new Set([...documentedNames(), ...[...readsByFile().values()].flatMap((names) => [...names])]);
  const leaked = [...all].filter((name) => name.startsWith("NEXT_PUBLIC_") && SECRET_NAME.test(name));
  assert.deepEqual(leaked, []);
});

test("env contract: client components read only NEXT_PUBLIC_ env (others are undefined there)", () => {
  const offenders = [];
  for (const [file, names] of readsByFile()) {
    const source = readFileSync(file, "utf8");
    if (!/^\s*["']use client["']/.test(source)) continue;
    for (const name of names) {
      // Bundlers inline NODE_ENV and NEXT_PUBLIC_*; anything else is undefined in the browser.
      if (name !== "NODE_ENV" && !name.startsWith("NEXT_PUBLIC_")) offenders.push(`${file}: ${name}`);
    }
  }
  assert.deepEqual(offenders, [], "read server env in a server module and pass the result down");
});
