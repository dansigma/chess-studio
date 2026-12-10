import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";

// Docs and code comments must not point at repo files that do not exist.
// Checked: `backticked/paths.ext` and [links](relative/paths.ext) in tracked
// Markdown, plus any `*.md` path cited from source. Only paths rooted in a
// top-level directory of this repo (or ./ ../ relative) are checked; URL
// paths ("/book/…"), R2 keys, other repos, gitignored outputs, and
// globs/placeholders are skipped.

const PATH_RE = /`((?:\.{1,2}\/)?[\w@.-]+(?:\/[\w@.[\]-]+)+\.[a-z]{1,5})`|\]\(((?!https?:|mailto:|#)[\w./[\]-]+\.[a-z]{1,5})(?:#[^)]*)?\)/g;
const MD_IN_SOURCE_RE = /((?:\.{1,2}\/)?[\w@.-]+(?:\/[\w@.-]+)*\/[\w@.-]+\.md)\b/g;

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8" });
}

function ignored(paths) {
  if (paths.length === 0) return new Set();
  try {
    return new Set(execFileSync("git", ["check-ignore", "--no-index", "--stdin"], { input: paths.join("\n"), encoding: "utf8" }).split("\n").filter(Boolean));
  } catch {
    return new Set(); // exit 1: nothing ignored
  }
}

const TOP_LEVEL = new Set(git("ls-files").split("\n").filter((f) => f.includes("/")).map((f) => f.split("/")[0]));

function missingRefs(file, rawRefs) {
  const candidates = [];
  for (const raw of rawRefs) {
    const ref = raw.replace(/^@\//, "");
    if (ref.startsWith("/") || /[<>*{}$]/.test(ref)) continue;
    if (!ref.startsWith(".") && !TOP_LEVEL.has(ref.split("/")[0])) continue;
    const local = join(dirname(file), ref);
    if (existsSync(ref) || existsSync(local)) continue;
    candidates.push({ ref, repoPath: ref.startsWith(".") ? local : ref });
  }
  const skip = ignored(candidates.map((c) => c.repoPath));
  return candidates.filter((c) => !skip.has(c.repoPath)).map((c) => `${file} -> ${c.ref}`);
}

test("docs: every repo path cited in tracked Markdown exists", () => {
  const broken = [];
  for (const file of git("ls-files", "*.md").split("\n").filter(Boolean)) {
    const refs = new Set([...readFileSync(file, "utf8").matchAll(PATH_RE)].map((m) => m[1] ?? m[2]));
    broken.push(...missingRefs(file, refs));
  }
  assert.deepEqual(broken, [], "fix or drop these references");
});

test("source: every *.md file cited from code exists", () => {
  const broken = [];
  const files = git("ls-files", "*.ts", "*.tsx", "*.mjs", "*.sql", "*.yml").split("\n").filter(Boolean);
  for (const file of files) {
    const refs = new Set([...readFileSync(file, "utf8").matchAll(MD_IN_SOURCE_RE)].map((m) => m[1]));
    broken.push(...missingRefs(file, refs));
  }
  assert.deepEqual(broken, [], "fix or drop these references");
});
