// Run from the repository root with Node and Cargo available.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { buildDatabase } from "../../../../scripts/xd-database/build.mjs";
import { otb, source } from "../../../../scripts/opening-book/test-helpers.mjs";

const root = mkdtempSync(join(tmpdir(), "xd-v5-fixture-"));
const repeat = " Nb1 Ng8 Nc3 Nf6".repeat(12);
const deep = "c4 e5 Nc3 Nf6" + repeat + " d4";
const transposed = "c4 Nf6 Nc3 e5" + repeat + " d4";
try {
  const pgn = otb(deep + " exd4", { White: "Silva, Ana", WhiteElo: "2400", BlackElo: "2401" })
    + otb(transposed + " exd4", { White: "Costa, Camila", WhiteElo: "2200", BlackElo: undefined, Result: "1/2-1/2" })
    + otb(deep, { White: "Lima, Bruno", Result: "0-1" })
    + otb("c4 c5 g3", { White: "Souza, Diego", Result: "0-1" });
  const manifest = await buildDatabase([source(pgn)], {
    outDir: root, version: 3, workers: 2, bucketBits: 2, maxPly: 50, pageBytes: 128,
    buildDate: "2026-01-01T00:00:00.000Z",
  });
  if (manifest.stats.gamesKept !== 4) throw new Error("Unexpected fixture game count");
  const v3 = join(root, "v3");
  const v4 = join(root, "v4");
  const v5 = join(root, "v5");
  const cargo = ["run", "--quiet", "--locked", "--release", "--"];
  for (const [command, input, output] of [
    ["release", v3, v4], ["release-v5", v4, v5], ["verify-v5", v4, v5],
  ]) {
    execFileSync("cargo", [...cargo, command, input, output], { cwd: "tools/xd-position-index", stdio: "inherit" });
  }
  const destination = new URL("./v5/", import.meta.url);
  mkdirSync(destination, { recursive: true });
  for (const file of readdirSync(v5)) {
    if (file === "cold.idx") {
      writeFileSync(new URL("cold.idx.gz", destination), gzipSync(readFileSync(join(v5, file))));
    } else {
      copyFileSync(join(v5, file), new URL(file, destination));
    }
  }
  for (const file of ["tree.idx", "tree.bin"]) {
    copyFileSync(join(v4, file), new URL("legacy-" + file, destination));
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}
