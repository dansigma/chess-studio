import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { tsFileUrl } from "./test-resolve.mjs";

// SIG-1727: pins the directory-vs-file resolution of `tsFileUrl` (the
// helper behind the `@/` alias and extensionless relative specifiers).
//
// Before the SIG-1727 change, any existing path — directory included —
// counted as a hit and was returned as-is, so `./foo` beside `foo.ts`
// (with a same-named `foo/` directory) resolved to the directory and
// ESM rejected it with ERR_UNSUPPORTED_DIR_IMPORT, and the `/index.ts`
// candidates below were unreachable dead code. Now only files count:
//
// - `./foo` with `foo.ts` beside the `foo/` directory → `foo.ts`
//   (file-before-directory, matching the Next bundler this hook mimics);
// - `./foo` with only `foo/index.ts` → the index file (previously an
//   error, never a successful resolution a suite could depend on —
//   ESM directory imports always failed under the old hook);
// - an exact file path is returned unchanged, and an extensionless
//   path completes to `.ts` as before;
// - nothing existing → null, so the hook falls through to Node's
//   default resolution exactly as before (e.g. a package directory
//   with only `index.js` still fails/succeeds precisely as Node would
//   decide, untouched by this helper).
const root = mkdtempSync(join(tmpdir(), "test-resolve-"));

function file(rel, content = "export {};\n") {
  const path = join(root, rel);
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, content);
}

file("both.ts");
file("both/index.ts");
file("only-index/index.ts");
file("plain.ts");

test.after(() => rmSync(root, { recursive: true, force: true }));

function urlFor(rel) {
  return new URL(pathToFileURL(join(root, rel)).href);
}

test("sibling file wins over the same-named directory (lesson case)", () => {
  const found = tsFileUrl(urlFor("both"));
  assert.equal(found?.href, pathToFileURL(join(root, "both.ts")).href);
});

test("directory index resolves when no sibling file exists", () => {
  const found = tsFileUrl(urlFor("only-index"));
  assert.equal(found?.href, pathToFileURL(join(root, "only-index/index.ts")).href);
});

test("an exact file path is returned unchanged", () => {
  const exact = urlFor("plain.ts");
  assert.equal(tsFileUrl(exact)?.href, exact.href);
});

test("an extensionless file path completes to .ts", () => {
  const found = tsFileUrl(urlFor("plain"));
  assert.equal(found?.href, pathToFileURL(join(root, "plain.ts")).href);
});

test("nothing existing returns null (hook falls through to default resolution)", () => {
  assert.equal(tsFileUrl(urlFor("nope")), null);
  assert.equal(tsFileUrl(urlFor("nope/nested")), null);
});
