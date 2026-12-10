// scripts/lichess-puzzles/backfill-last-move.test.mjs
// SIG-1759: fixture tests for the intro backfill. Covers exact landing,
// move-clock insensitivity (same identity as compilePuzzle), off-target and
// illegal first moves, ids missing from the Lichess dump, and ids present
// only in the dump.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { splitCsvLine } from "./build-subset.mjs";
import { OUTPUT_HEADER, backfillLastMove, matchIntro } from "./backfill-last-move.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const lichessFixture = join(here, "fixtures", "backfill-lichess.csv");
const idsFixture = join(here, "fixtures", "backfill-ids.csv");

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

describe("matchIntro", () => {
  it("matches when the first UCI move lands on the stored FEN", () => {
    const outcome = matchIntro(
      { FEN: START, Moves: "d2d4 d7d5" },
      "rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1",
    );
    assert.deepEqual(outcome, { kind: "matched", initialFen: START, lastMove: "d2d4" });
  });

  it("ignores move clocks, like compilePuzzle", () => {
    const outcome = matchIntro(
      { FEN: START, Moves: "e2e4 e7e5" },
      "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 7 12",
    );
    assert.equal(outcome.kind, "matched");
  });

  it("mismatches when the move lands elsewhere, is illegal, or is not UCI", () => {
    const stored = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1";
    assert.equal(matchIntro({ FEN: START, Moves: "d2d4 d7d5" }, stored).kind, "mismatched");
    assert.equal(matchIntro({ FEN: START, Moves: "a1a8 b8c6" }, stored).kind, "mismatched");
    assert.equal(matchIntro({ FEN: START, Moves: "e2e9 e7e5" }, stored).kind, "mismatched");
    assert.equal(matchIntro({ FEN: START, Moves: "" }, stored).kind, "mismatched");
  });

  it("reports an empty stored FEN explicitly instead of a generic landing miss", () => {
    const outcome = matchIntro({ FEN: START, Moves: "e2e4 e7e5" }, "");
    assert.equal(outcome.kind, "mismatched");
    assert.match(outcome.reason, /empty stored FEN/);
  });
});

describe("backfillLastMove on the fixture", () => {
  it("writes only matched rows and reports matched/mismatched/missing counts", async () => {
    const dir = mkdtempSync(join(tmpdir(), "puzzles-backfill-"));
    const out = join(dir, "out.csv");
    const counts = await backfillLastMove(lichessFixture, idsFixture, out);
    // match-1 exact, clock-2 clocks differ; mismatch-3 off-target,
    // illegal-4 illegal first move; missing-6 absent from the dump;
    // extra-5 is in the dump but not stored, so it is ignored entirely.
    assert.deepEqual(counts, { matched: 2, mismatched: 2, missing: 1, total: 5 });

    const lines = readFileSync(out, "utf8").trim().split("\n");
    assert.equal(lines[0], OUTPUT_HEADER);
    const rows = lines.slice(1).map((line) => splitCsvLine(line));
    assert.deepEqual(rows, [
      ["match-1", START, "d2d4"],
      ["clock-2", START, "e2e4"],
    ]);
  });
});
