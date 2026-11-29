import assert from "node:assert/strict";
import { test } from "node:test";
import type { EngineLine } from "@/src/engine/stockfish-client";
import {
  MAIA_CLASSICAL_RERANK,
  MAIA_CLASSICAL_RERANK_23M_INT8_BY_BAND,
  resolveMaiaClassicalRerank,
} from "./classical-rerank.ts";
import { MAIA_ELOS } from "./protocol.ts";
import {
  computeDcp,
  extractSfScores,
  rerankMoves,
  rerankTopK,
  scoreToEffectiveCp,
  transformDcp,
  type SfScore,
} from "./rerank.ts";

test("mate handling and dcp ordering match Python rerank_math", () => {
  const sM1 = scoreToEffectiveCp({ kind: "mate", value: 1 });
  const sM5 = scoreToEffectiveCp({ kind: "mate", value: 5 });
  const sP500 = scoreToEffectiveCp({ kind: "cp", value: 500 });
  const s0 = scoreToEffectiveCp({ kind: "cp", value: 0 });
  const sN500 = scoreToEffectiveCp({ kind: "cp", value: -500 });
  const sMn5 = scoreToEffectiveCp({ kind: "mate", value: -5 });
  const sMn1 = scoreToEffectiveCp({ kind: "mate", value: -1 });

  assert.ok(sM1 > sM5);
  assert.ok(sM5 > sP500);
  assert.ok(sP500 > s0);
  assert.ok(s0 > sN500);
  assert.ok(sN500 > sMn5);
  assert.ok(sMn5 > sMn1);

  const dcp = computeDcp({ e2e4: sM1, d2d4: sP500, g1f3: sMn1 });
  assert.equal(dcp.e2e4, 0);
  assert.ok(dcp.g1f3 > dcp.d2d4);
  assert.ok(dcp.d2d4 > 0);
});

test("rerankTopK preserves mass, respects w=0 identity, and matches exact log-ratio", () => {
  const topk = [
    { uci: "e2e4", prob: 0.5 },
    { uci: "d2d4", prob: 0.3 },
    { uci: "c2c4", prob: 0.1 },
  ];
  const outsideMass = 0.1;
  const sfScores: Record<string, SfScore> = {
    e2e4: { kind: "cp", value: -250 },
    d2d4: { kind: "cp", value: 40 },
    c2c4: { kind: "cp", value: 10 },
  };

  const identity = rerankTopK(topk, sfScores, { w: 0, transform: "tanh", scale: 100 });
  const byUciId = Object.fromEntries(identity.map((m) => [m.uci, m.prob]));
  for (const m of topk) {
    assert.ok(Math.abs(byUciId[m.uci] - m.prob) < 1e-12);
  }

  const reranked = rerankTopK(topk, sfScores, { w: -3.0, transform: "tanh", scale: 100 });
  const sumReranked = reranked.reduce((s, m) => s + m.prob, 0);
  assert.ok(Math.abs(sumReranked + outsideMass - 1.0) < 1e-12);

  const byUci = Object.fromEntries(reranked.map((m) => [m.uci, m.prob]));
  assert.ok(byUci.d2d4 > byUci.e2e4);
  assert.equal(reranked[0].uci, "d2d4");

  const expectedRatio = (0.1 / 0.3) * Math.exp(-3.0 * transformDcp(30, "tanh", 100));
  assert.ok(Math.abs(byUci.c2c4 / byUci.d2d4 - expectedRatio) < 1e-12);

  assert.ok(Math.abs(transformDcp(150, "clip", 300) - 0.5) < 1e-12);
  assert.ok(Math.abs(transformDcp(900, "clip", 300) - 1.0) < 1e-12);
});

test("rerankTopK handles partial scores and empty scores", () => {
  const topk = [
    { uci: "e2e4", prob: 0.5 },
    { uci: "d2d4", prob: 0.3 },
    { uci: "c2c4", prob: 0.1 },
  ];
  const empty = rerankTopK(topk, {}, { w: -4.0, transform: "tanh", scale: 200 });
  for (let i = 0; i < topk.length; i++) {
    assert.equal(empty[i].uci, topk[i].uci);
    assert.ok(Math.abs(empty[i].prob - topk[i].prob) < 1e-12);
  }

  // Only e2e4 and d2d4 scored; c2c4 is missing so it gets dcp=0.
  const partial = rerankTopK(
    topk,
    { e2e4: { kind: "cp", value: -300 }, d2d4: { kind: "cp", value: 20 } },
    { w: -4.0, transform: "tanh", scale: 200 },
  );
  const byUci = Object.fromEntries(partial.map((m) => [m.uci, m.prob]));
  assert.ok(byUci.d2d4 > byUci.e2e4);
  assert.ok(Math.abs(partial.reduce((s, m) => s + m.prob, 0) - 0.9) < 1e-12);
});

test("rerankMoves keeps outside moves at original probability", () => {
  const moves = [
    { uci: "a2a3", prob: 0.45 },
    { uci: "e2e4", prob: 0.25 },
    { uci: "d2d4", prob: 0.12 },
    { uci: "g1f3", prob: 0.08 },
    { uci: "c2c4", prob: 0.05 },
  ];
  const sfScores: Record<string, SfScore> = {
    a2a3: { kind: "cp", value: -500 },
    e2e4: { kind: "cp", value: 20 },
    d2d4: { kind: "cp", value: 15 },
  };
  const out = rerankMoves(moves, sfScores, { w: -5.0, transform: "tanh", scale: 100 }, 3);
  const byUci = Object.fromEntries(out.map((m) => [m.uci, m.prob]));
  assert.equal(byUci.g1f3, 0.08);
  assert.equal(byUci.c2c4, 0.05);
  assert.ok(out.slice(0, 3).some((m) => m.uci === "g1f3"));
});

test("extractSfScores prefers exact scores over bound lines", () => {
  const lines: EngineLine[] = [
    { multipv: 1, depth: 10, scoreCp: 35, mate: null, pvUci: ["e2e4"], pvSan: ["e4"], bound: null },
    { multipv: 1, depth: 10, scoreCp: 90, mate: null, pvUci: ["e2e4"], pvSan: ["e4"], bound: "lower" },
    { multipv: 2, depth: 10, scoreCp: null, mate: 3, pvUci: ["d2d4"], pvSan: ["d4"], bound: null },
  ];
  assert.deepEqual(extractSfScores(lines), {
    e2e4: { kind: "cp", value: 35 },
    d2d4: { kind: "mate", value: 3 },
  });
});

test("rerankTopK matches Python rerank_math.py outputs on cross-check fixtures", () => {
  const fixtures: Array<{
    name: string;
    topk: Array<{ uci: string; prob: number }>;
    sf: Record<string, SfScore>;
    expected: Array<[string, number]>;
  }> = [
    {
      name: "blunder_demoted",
      topk: [
        { uci: "e2e4", prob: 0.42 },
        { uci: "d2d4", prob: 0.28 },
        { uci: "g1f3", prob: 0.14 },
        { uci: "c2c4", prob: 0.08 },
        { uci: "b1c3", prob: 0.03 },
      ],
      sf: {
        e2e4: { kind: "cp", value: -280 },
        d2d4: { kind: "cp", value: 35 },
        g1f3: { kind: "cp", value: 20 },
        c2c4: { kind: "cp", value: -15 },
        b1c3: { kind: "cp", value: -40 },
      },
      expected: [
        ["d2d4", 0.5713964628437742],
        ["g1f3", 0.22051567227773863],
        ["c2c4", 0.07080529492792116],
        ["e2e4", 0.06885639752768886],
        ["b1c3", 0.018426172422877148],
      ],
    },
    {
      name: "mate_vs_cp",
      topk: [
        { uci: "d1h5", prob: 0.3 },
        { uci: "e2e4", prob: 0.35 },
        { uci: "g1f3", prob: 0.2 },
        { uci: "f1c4", prob: 0.1 },
        { uci: "b1c3", prob: 0.02 },
      ],
      sf: {
        d1h5: { kind: "mate", value: 2 },
        e2e4: { kind: "cp", value: 120 },
        g1f3: { kind: "cp", value: 80 },
        f1c4: { kind: "mate", value: -3 },
        b1c3: { kind: "cp", value: 0 },
      },
      expected: [
        ["d1h5", 0.8317898844185705],
        ["e2e4", 0.07219931410970185],
        ["g1f3", 0.04125675091982963],
        ["f1c4", 0.02062837545991483],
        ["b1c3", 0.004125675091982962],
      ],
    },
    {
      name: "partial_scores",
      topk: [
        { uci: "e7e5", prob: 0.4 },
        { uci: "c7c5", prob: 0.3 },
        { uci: "e7e6", prob: 0.15 },
        { uci: "c7c6", prob: 0.08 },
        { uci: "d7d5", prob: 0.04 },
      ],
      sf: {
        e7e5: { kind: "cp", value: -150 },
        c7c5: { kind: "cp", value: 10 },
        e7e6: { kind: "cp", value: -5 },
      },
      expected: [
        ["c7c5", 0.49542452764603234],
        ["e7e6", 0.19119627068222808],
        ["c7c6", 0.1321132073722753],
        ["e7e5", 0.08520939061332672],
        ["d7d5", 0.0660566036861377],
      ],
    },
  ];

  for (const fixture of fixtures) {
    const actual = rerankTopK(fixture.topk, fixture.sf, MAIA_CLASSICAL_RERANK.base);
    assert.equal(actual.length, fixture.expected.length, fixture.name);
    for (let i = 0; i < actual.length; i++) {
      assert.equal(actual[i].uci, fixture.expected[i][0], `${fixture.name}[${i}] uci`);
      assert.ok(
        Math.abs(actual[i].prob - fixture.expected[i][1]) < 1e-12,
        `${fixture.name}[${i}] prob: ${actual[i].prob} vs ${fixture.expected[i][1]}`,
      );
    }
  }
});

test("resolveMaiaClassicalRerank maps every band to its 23M int8 constants", () => {
  for (const band of MAIA_ELOS) {
    assert.equal(resolveMaiaClassicalRerank(band), MAIA_CLASSICAL_RERANK_23M_INT8_BY_BAND[band]);
  }
  assert.equal(resolveMaiaClassicalRerank(1500), MAIA_CLASSICAL_RERANK_23M_INT8_BY_BAND[1800]);
  assert.equal(resolveMaiaClassicalRerank(2100), MAIA_CLASSICAL_RERANK_23M_INT8_BY_BAND[2200]);
  assert.equal(resolveMaiaClassicalRerank(3000), MAIA_CLASSICAL_RERANK_23M_INT8_BY_BAND[2600]);
  assert.equal(MAIA_CLASSICAL_RERANK.base23mInt8.w, -2.2549);
});
