import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { resolveReleaseSha } from "./release-sha.mjs";

const noGit = () => {
  throw new Error("no git");
};

test("release sha: Workers Builds env wins, trimmed, lowercased, 12 chars", () => {
  const env = { WORKERS_CI_COMMIT_SHA: " ABCDEF0123456789abcdef0123456789abcdef01 ", NEXT_PUBLIC_RELEASE_SHA: "1234567" };
  assert.equal(resolveReleaseSha({ env, git: noGit }), "abcdef012345");
});

test("release sha: NEXT_PUBLIC_RELEASE_SHA override, then git, then dev", () => {
  assert.equal(resolveReleaseSha({ env: { NEXT_PUBLIC_RELEASE_SHA: "1234567" }, git: noGit }), "1234567");
  assert.equal(resolveReleaseSha({ env: { NEXT_PUBLIC_RELEASE_SHA: "not-a-sha" }, git: () => "a1b2c3d4e5f6a\n" }), "a1b2c3d4e5f6");
  assert.equal(resolveReleaseSha({ env: {}, git: noGit }), "dev");
  assert.equal(resolveReleaseSha({ env: {}, git: () => "fatal: not a git repository" }), "dev");
});

test("release sha: next.config.ts and vite.config.ts both use the shared resolver", () => {
  for (const file of ["next.config.ts", "vite.config.ts"]) {
    const source = readFileSync(file, "utf8");
    assert.match(source, /from "\.\/scripts\/release-sha\.mjs"/, `${file} must import scripts/release-sha.mjs`);
    assert.doesNotMatch(source, /function resolveReleaseSha/, `${file} must not keep its own copy`);
  }
});
