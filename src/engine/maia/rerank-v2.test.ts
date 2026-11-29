import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { MaiaChances, MaiaMove } from "./protocol";
import { extractRerankV2Features, parseRerankV2Weights, rerankV2Probs, type RerankV2Stockfish } from "./rerank-v2";

type Fixture = {
  id: string;
  fen: string;
  band: number;
  previousUci: string | null;
  policy: MaiaMove[];
  chances: MaiaChances;
  sf: RerankV2Stockfish;
  candidates: string[];
  features: number[][];
  otherMass: number;
  candProbs: number[];
  otherProb: number;
};

const fixture: { weights: Record<string, unknown>; positions: Fixture[] } =
  JSON.parse(readFileSync(new URL("./fixtures/rerank-v2.json", import.meta.url), "utf8"));

test("Maia v2 matches Python features and MLP probabilities on 50 release-model Nov positions", () => {
  const weights = parseRerankV2Weights(fixture.weights);
  assert.equal(fixture.positions.length, 50);
  for (const row of fixture.positions) {
    const near = (actual: number, expected: number, label: string) => {
      assert.ok(Math.abs(actual - expected) <= 1e-5, `${row.id} ${label}: ${actual} vs ${expected}`);
    };
    const inputs = extractRerankV2Features(row.fen, row.band, row.previousUci ?? undefined, row.policy, row.chances, row.sf);
    assert.deepEqual(inputs.candidates.map(({ uci }) => uci), row.candidates);
    near(inputs.otherMass, row.otherMass, "other mass");
    assert.equal(inputs.features.length, row.features.length);
    inputs.features.forEach((features, j) => {
      assert.equal(features.length, row.features[j].length);
      features.forEach((value, k) => near(value, row.features[j][k], `candidate ${j}, feature ${k}`));
    });

    const { candProbs, otherProb } = rerankV2Probs(weights, inputs);
    assert.equal(candProbs.length, row.candProbs.length);
    candProbs.forEach((p, j) => near(p, row.candProbs[j], `candidate probability ${j}`));
    near(otherProb, row.otherProb, "other probability");
  }
});

test("Maia v2 rejects a changed feature order and malformed weights", () => {
  const features = [...(fixture.weights.features as string[])].reverse();
  assert.throws(() => parseRerankV2Weights({ ...fixture.weights, features }), /Invalid/);
  assert.throws(() => parseRerankV2Weights({ ...fixture.weights, W2: [[1]] }), /Invalid/);
});
