// Run from the repository root with Node and Cargo available.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateRawSync, gzipSync, inflateRawSync } from "node:zlib";
import { buildDatabase } from "../../../../scripts/xd-database/build.mjs";
import { otb, source } from "../../../../scripts/opening-book/test-helpers.mjs";
import { decodeGamesIndex, encodeGamesIndex, gameFromLine, gameToLine } from "../../../../src/lib/xd-database/format.ts";

const root = mkdtempSync(join(tmpdir(), "xd-v4-fixture-"));
const deep = ["c4 e5 Nc3 Nf6", ...Array(12).fill("Nb1 Ng8 Nc3 Nf6"), "d4"].join(" ");
try {
  const fixture = Array.from({ length: 600 }, (_, i) => {
    const elo = i === 599 ? undefined : String(2850 - i);
    return otb(i % 2 ? "Nf3 Nc6 e4 e5" : "e4 e5 Nf3 Nc6", {
      White: i % 2 ? "Costa, Camila" : "Silva, Ana",
      Black: "Lima, Bruno",
      WhiteElo: elo,
      BlackElo: elo,
      Date: i === 599 ? "1998.??.??" : i < 256 ? "2024.01.01" : i < 512 ? "2010.01.01" : "2020.01.01",
      Result: i < 256 ? "1-0" : i < 512 ? "1/2-1/2" : "0-1",
      Round: String(i + 1),
    });
  }).join("") + otb(deep, { White: "Costa, Camila", Black: "Souza, Diego" });
  const manifest = await buildDatabase([source(fixture)], {
    outDir: root, version: 3, workers: 2, bucketBits: 2, maxPly: 3, pageBytes: 128,
    buildDate: "2026-01-01T00:00:00.000Z",
  });
  if (manifest.stats.gamesKept !== 601) throw new Error("Unexpected fixture game count");

  // The production v3 builder drops undated input. Remove the date from one
  // stored game so the v4 release can exercise its unknown-year representation.
  const v3 = join(root, "v3");
  const data = readFileSync(join(v3, "games.bin"));
  const index = decodeGamesIndex(readFileSync(join(v3, "games.idx")));
  const offsets = [0];
  const blocks = index.offsets.slice(1).map((end, block) => {
    const compressed = data.subarray(index.offsets[block], end);
    const lines = inflateRawSync(compressed).toString().split("\n");
    const updated = lines.map((line) => {
      const game = gameFromLine(line);
      return game.date === "1998.??.??" ? gameToLine({ ...game, date: null }) : line;
    });
    const bytes = deflateRawSync(updated.join("\n"));
    offsets.push(offsets.at(-1) + bytes.length);
    return bytes;
  });
  writeFileSync(join(v3, "games.bin"), Buffer.concat(blocks));
  writeFileSync(join(v3, "games.idx"), encodeGamesIndex({ ...index, offsets }));

  const v4 = join(root, "v4");
  const cargo = ["run", "--quiet", "--locked", "--release", "--manifest-path", "tools/xd-position-index/Cargo.toml", "--"];
  for (const command of ["release", "verify"]) execFileSync("cargo", [...cargo, command, v3, v4], { stdio: "inherit" });
  const destination = new URL("./v4/", import.meta.url);
  // Keep the sparse 512 KiB cold directory compact in Git. Tests expand it
  // before serving bytes at the offsets from the release.
  for (const file of readdirSync(v4)) {
    if (file === "cold.idx") {
      writeFileSync(new URL("cold.idx.gz", destination), gzipSync(readFileSync(join(v4, file))));
    } else {
      copyFileSync(join(v4, file), new URL(file, destination));
    }
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}
