// Usage: node scripts/xd-database/position-index-fixture.mjs <v3 dir> <out.jsonl> [positions]
import { createWriteStream } from "node:fs";
import { once } from "node:events";
import { finished } from "node:stream/promises";
import { Chess } from "chess.js";
import { bookKey } from "../../src/chess/opening-book.ts";
import { XdDatabaseReader } from "../../src/lib/xd-database/reader.ts";
import { localSource } from "./local-source.mjs";

const [dir, out, requested = "100000"] = process.argv.slice(2);
const target = Number(requested);
if (!dir || !out || !Number.isSafeInteger(target) || target < 8) {
  throw new Error("Usage: position-index-fixture.mjs <v3 dir> <out.jsonl> [positions >= 8]");
}

const reader = new XdDatabaseReader(localSource(dir));
const gameCount = await reader.gameCount();
const output = createWriteStream(out, { flags: "wx" });
const done = finished(output);
done.catch(() => {}); // Observed below, even if backpressure or a fixture assertion fails.
const positions = new Set();

async function emit(board, san, { expectedEp, allowInvalid = false } = {}) {
  const before = board.fen();
  if (san) {
    try {
      board.move(san, { strict: true });
    } catch (error) {
      if (allowInvalid) return false;
      throw error;
    }
  }
  const after = board.fen();
  if (expectedEp !== undefined && after.split(" ")[3] !== expectedEp) {
    throw new Error(`Unexpected en passant field in ${after}`);
  }
  const position = after.split(" ").slice(0, 4).join(" ");
  if (positions.has(position)) return true;
  positions.add(position);
  if (!output.write(JSON.stringify([before, san, after, bookKey(after).toString()]) + "\n")) {
    await once(output, "drain");
  }
  return true;
}

try {
  await emit(new Chess(), "e4", { expectedEp: "-" });
  await emit(new Chess("k7/3p4/8/4P3/8/8/8/4K3 b - - 0 1"), "d5", { expectedEp: "d6" });
  await emit(new Chess("k3r3/3p4/8/4P3/8/8/8/4K3 b - - 0 1"), "d5", { expectedEp: "-" });
  await emit(new Chess("r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1"), "O-O-O");
  for (const piece of ["Q", "R", "B", "N"]) {
    await emit(new Chess("4k3/P7/8/8/8/8/8/4K3 w - - 0 1"), `a8=${piece}${"QR".includes(piece) ? "+" : ""}`);
  }

  // A deterministic permutation of v3 IDs. The multiplier is coprime to
  // the v3 count, and the Set also handles other v3 builds with a different count.
  const attempted = new Set();
  for (let i = 0; positions.size < target && i < gameCount; i += 1) {
    let id = (i * 65537) % gameCount;
    while (attempted.has(id)) id = (id + 1) % gameCount;
    attempted.add(id);
    const game = await reader.game(id);
    const board = new Chess();
    await emit(board, "");
    for (const san of game.moves.split(/\s+/).filter(Boolean)) {
      if (positions.size === target) break;
      // Follow the same policy as the Rust builder for a malformed tail.
      if (!(await emit(board, san, { allowInvalid: true }))) break;
    }
  }
  if (positions.size !== target) throw new Error(`Only exported ${positions.size} of ${target} requested positions`);
  output.end();
  await done;
  console.log(`fixture_positions=${positions.size}`);
} catch (error) {
  output.destroy();
  await done.catch(() => {});
  throw error;
}
