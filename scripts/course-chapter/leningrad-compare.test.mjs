import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Chess } from "chess.js";
import {
  buildMarkdown,
  collectGenerated,
  parseReferencePgn,
  positionKey,
  sampleComments,
} from "./leningrad-compare.mjs";

// Synthetic reference chapter written for this test (Leningrad Dutch moves
// only; the sentinel comment must never appear in any output).
const REFERENCE_PGN = `[Event "Synthetic reference A"]
1.d4 f5 2.c4 Nf6 3.Nc3 g6 4.Nf3 Bg7 {SENTINEL_REFERENCE_COMMENT} 5.Bf4 (5.Bg5 e6) e6 6.e3 d6 *

[Event "Synthetic reference B"]
1.d4 f5 2.c4 Nf6 3.Nc3 g6 4.Nf3 Bg7 5.Bf4 e6 6.Ne5 d6 *

[Event "Synthetic reference C"]
1.d4 f5 2.c4 Nf6 3.Nc3 g6 4.Nf3 Bg7 5.e3 e6 *
`;

const ROOT_MOVES = ["d4", "f5", "c4", "Nf6", "Nc3", "g6", "Nf3", "Bg7"];

function move(nodeId, san, uci, label, role, by, comment) {
  return { nodeId, san, uci, label, role, by, comment: comment ?? null, games: 100, share: 0.5 };
}

function syntheticReport() {
  return {
    kind: "ai-chapter-report-export",
    version: 1,
    exportedAt: "2026-12-06T12:00:00.000Z",
    context: {
      rootLine: "1.d4 f5 2.c4 Nf6 3.Nc3 g6 4.Nf3 Bg7",
      rootMoves: ROOT_MOVES,
      startFen: "rnbqkb1r/pp1p1p1p/6p1/2p2p2/2PP4/2N2N2/PP2PPPP/R1BQKB1R w KQkq - 0 5",
      side: "black",
      level: "beginner",
      eloLabel: "u1600",
      maiaElo: 1800,
      profile: "pratica",
      language: "pt-br",
      courseId: "course-1",
    },
    thresholds: {
      minOpponentShare: 0.05,
      minGames: 20,
      minPracticalGames: 10,
      minMaiaProb: 0.05,
      minExpectedScoreLoss: 0.1,
      trapMaxPerChapter: 8,
      trapMaxPerPosition: 2,
      maxRefutationPlies: 6,
      concessionCp: 60,
      budget: { preset: "medium", maxDepth: 12, maxNodes: 180, maxLines: 20 },
    },
    stats: { rootGames: 4242, nodes: 9, traps: 1 },
    traps: [{
      nodeId: "c1f4/e7e6/f3e5",
      label: "6.Ne5",
      san: "Ne5",
      maiaProb: 0.12,
      expectedScoreLoss: 0.2,
      refutationMove: { san: "d6", label: "6...d6" },
      popular: false,
    }],
    metrics: {
      stagesMs: { tree: 1000, traps: 200, writing: 3000, validation: 50, regeneration: 0 },
      llmCalls: 3,
      promptTokens: 5000,
      completionTokens: 1500,
      totalTokens: 6500,
      cost: 0.05,
      validation: { passed: 8, regenerated: 1, flagged: 0, stillFailing: 0, total: 9 },
    },
    lines: [
      {
        id: "leaf-main",
        isMain: true,
        isTrap: false,
        moves: [
          move("root", null, null, null, "main", null, "Root comment."),
          move("c1f4", "Bf4", "c1f4", "5.Bf4", "main", "opponent", "Main bishop move."),
          move("c1f4/e7e6", "e6", "e7e6", "5...e6", "main", "our"),
          move("c1f4/e7e6/e2e3", "e3", "e2e3", "6.e3", "main", "opponent"),
          move("c1f4/e7e6/e2e3/d7d6", "d6", "d7d6", "6...d6", "main", "our"),
          move("c1f4/e7e6/e2e3/d7d6/d1d2", "Qd2", "d1d2", "7.Qd2", "main", "opponent", "Generated | branch\ncomment."),
        ],
      },
      {
        id: "leaf-dev",
        isMain: false,
        isTrap: false,
        moves: [
          move("c1g5", "Bg5", "c1g5", "5.Bg5", "deviation", "opponent", "Deviation comment."),
          move("c1g5/e7e6", "e6", "e7e6", "5...e6", "main", "our"),
        ],
      },
      {
        id: "leaf-trap",
        isMain: false,
        isTrap: true,
        moves: [
          move("c1f4", "Bf4", "c1f4", "5.Bf4", "main", "opponent", "Main bishop move."),
          move("c1f4/e7e6", "e6", "e7e6", "5...e6", "main", "our"),
          move("c1f4/e7e6/f3e5", "Ne5", "f3e5", "6.Ne5", "trap", "opponent", "Trap comment."),
          move("c1f4/e7e6/f3e5/d7d6", "d6", "d7d6", "6...d6", "refutation", "our"),
        ],
      },
    ],
  };
}

test("parseReferencePgn reads games and variations by moves only, discarding comments", () => {
  const reference = parseReferencePgn(REFERENCE_PGN);
  assert.equal(reference.games, 3);
  const labels = [...reference.moves.values()].map((m) => m.label);
  for (const expected of ["5.Bf4", "5.Bg5", "5...e6", "6.e3", "6...d6", "6.Ne5", "5.e3"]) {
    assert.ok(labels.includes(expected), `expected reference to contain ${expected}`);
  }
  assert.ok(!JSON.stringify([...reference.moves.values()]).includes("SENTINEL"));
});

test("transpositions match by position key: 4.Bf4 ordering reaches the same 6.e3 parent", () => {
  const transposed = parseReferencePgn(
    '1.d4 f5 2.c4 Nf6 3.Nc3 g6 4.Bf4 Bg7 5.Nf3 e6 6.e3 *',
  );
  const main = parseReferencePgn(
    "1.d4 f5 2.c4 Nf6 3.Nc3 g6 4.Nf3 Bg7 5.Bf4 e6 6.e3 *",
  );
  const e3Key = (parsed) => [...parsed.moves.keys()].find((k) => k.endsWith("|e3"));
  assert.ok(e3Key(transposed));
  assert.equal(e3Key(transposed), e3Key(main));

  const board = new Chess();
  for (const san of [...ROOT_MOVES, "Bf4", "e6"]) board.move(san);
  assert.equal(positionKey(board.fen()), e3Key(main).split("|")[0]);
});

test("collectGenerated rejects malformed exports", () => {
  assert.throws(() => collectGenerated({}), /Invalid report export/);
  assert.throws(() => collectGenerated(null), /Invalid report export/);
});

test("buildMarkdown reports deviations, traps, reference-only and generated-only moves without reference comments", () => {
  const reference = parseReferencePgn(REFERENCE_PGN);
  const markdown = buildMarkdown({
    generated: [{ name: "leningrad-u1600-report.json", report: syntheticReport() }],
    reference,
    referenceName: "course-chapter-data/leningrad-reference.pgn",
    seed: "test-seed",
  });

  assert.ok(!markdown.includes("SENTINEL"), "reference comment text must never be printed");
  assert.ok(markdown.includes("White deviations found"));
  assert.match(markdown, /- 5\.Bg5/);
  assert.match(markdown, /Traps found \(1\)/);
  assert.match(markdown, /\| 6\.Ne5 \| 12% \| 20% \| yes \|/);
  assert.match(markdown, /In the reference only \(2\)\n\n- 5\.e3\n- 5\.\.\.e6/);
  assert.match(markdown, /In the generated chapter only \(1\)\n\n- 7\.Qd2 \(main\)/);
  // Root prefix moves are not reported as missing.
  assert.ok(!markdown.includes("- 5.Bf4\n"));
  // Metrics, thresholds and the thin-u1600 root game count are surfaced.
  assert.ok(markdown.includes("Root games in Base XD | 4242"));
  assert.ok(markdown.includes("LLM calls | 3"));
  assert.ok(markdown.includes("minOpponentShare | 5%"));
  // Rating sheet has empty 1-5 columns and escapes pipes/newlines in comments.
  assert.ok(markdown.includes("Clarity (1–5)"));
  assert.ok(markdown.includes("Generated \\| branch comment."));
  assert.ok(markdown.split("\n").some((line) => line.includes("Generated \\| branch comment.")));
});

test("reference mistakes marked ? / ?? / $2 / $4 are listed and matched to generated traps", () => {
  const reference = parseReferencePgn(
    "1.d4 f5 2.c4 Nf6 3.Nc3 g6 4.Nf3 Bg7 5.Bf4 e6 6.Ne5? {SENTINEL} d6 (6...O-O 7.e4 $2) *\n\n" +
      "1.d4 f5 2.c4 Nf6 3.Nc3 g6 4.Nf3 Bg7 5.e3!? e6 6.Bd3 $4 *\n\n" +
      "1.e4?? e5 *",
  );
  const marked = [...reference.moves.values()].filter((m) => m.marked).map((m) => m.label).sort();
  assert.deepEqual(marked, ["1.e4", "6.Bd3", "6.Ne5", "7.e4"]);
  assert.ok(!reference.moves.get([...reference.moves.keys()].find((k) => k.endsWith("|e3"))).marked, "!? is not a mistake");

  const markdown = buildMarkdown({ generated: [{ name: "u1600.json", report: syntheticReport() }], reference });
  assert.match(markdown, /Mistakes marked in the reference \(3\)/, "moves outside the chapter root are left out");
  assert.match(markdown, /\| 6\.Ne5 \| white \| yes \| yes \|/);
  assert.match(markdown, /\| 7\.e4 \| white \| no \| no \|/);
  assert.ok(!markdown.includes("1.e4"));
  assert.ok(!markdown.includes("SENTINEL"));
});

test("games without a result token still start from the initial position at the next header", () => {
  const reference = parseReferencePgn(
    '[Event "A"]\n[Result "*"]\n\n1. d4 f5 2. c4 Nf6 3. Nc3 g6 4. Nf3 Bg7 5. Bg5\n\n' +
      '[Event "B"]\n[Result "*"]\n\n1. d4 f5 2. c4 Nf6 3. Nc3 g6 4. Nf3 Bg7 5. e3\n',
  );
  assert.equal(reference.games, 2);
  const labels = [...reference.moves.values()].map((m) => m.label);
  assert.ok(labels.includes("5.Bg5"));
  assert.ok(labels.includes("5.e3"));
});

test("reference-only moves are scoped to positions reachable from the chapter root", () => {
  const reference = parseReferencePgn(
    "1.d4 f5 2.Nf3 Nf6 3.c4 g6 4.Nc3 Bg7 5.Bg5 e6 *\n\n1.e4 e5 2.Nf3 Nc6 *",
  );
  const markdown = buildMarkdown({ generated: [{ name: "u1600.json", report: syntheticReport() }], reference });
  // 2.Nf3 move order transposes into the root; only post-root moves count.
  assert.match(markdown, /In the reference only \(0\)/);
  assert.ok(!markdown.includes("Nc6"));
});

test("sampleComments is deterministic, capped and stratified across trunk, deviations and traps", () => {
  const nodes = new Map();
  const add = (id, role) => nodes.set(id, { nodeId: id, label: id, role, comment: `Comment ${id}` });
  for (let i = 0; i < 30; i += 1) add(`main-${i}`, "main");
  for (let i = 0; i < 6; i += 1) add(`dev-${i}`, "deviation");
  for (let i = 0; i < 3; i += 1) add(`trap-${i}`, "trap");
  add("ref-0", "refutation");

  const first = sampleComments(nodes, { seed: "seed-a", count: 20 });
  const second = sampleComments(nodes, { seed: "seed-a", count: 20 });
  assert.deepEqual(first, second);
  assert.equal(first.length, 20);
  const strata = new Set(first.map((n) => n.stratum));
  assert.deepEqual([...strata].sort(), ["deviation", "trap", "trunk"]);
  assert.ok(first.filter((n) => n.stratum === "trunk").length >= Math.floor(20 * (30 / 40)) - 1);
  assert.equal(sampleComments(nodes, { seed: "seed-a", count: 0 }).length, 0);
  assert.equal(sampleComments(nodes, { seed: "seed-a", count: 500 }).length, 40);
});

test("CLI compares report files against a reference PGN and writes markdown", () => {
  const dir = mkdtempSync(join(tmpdir(), "leningrad-compare-"));
  const reportPath = join(dir, "leningrad-u1600-report.json");
  const referencePath = join(dir, "reference.pgn");
  const outPath = join(dir, "compare.md");
  writeFileSync(reportPath, JSON.stringify(syntheticReport()));
  writeFileSync(referencePath, REFERENCE_PGN);
  const scriptPath = fileURLToPath(new URL("./leningrad-compare.mjs", import.meta.url));
  const run = spawnSync(
    process.execPath,
    [scriptPath, "--report", reportPath, "--reference", referencePath, "--out", outPath, "--seed", "cli-seed"],
    { encoding: "utf8" },
  );
  assert.equal(run.status, 0, run.stderr);
  const markdown = readFileSync(outPath, "utf8");
  assert.ok(markdown.includes("White deviations found"));
  assert.ok(!markdown.includes("SENTINEL"));
});
