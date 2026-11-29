import assert from "node:assert/strict";
import { test } from "node:test";
import { analyzeMaia, chancesFromValue, type RunMaiaModel } from "./inference.ts";
import { createMaiaFeeds } from "./model-feeds.ts";
import type { MaiaPosition } from "./protocol.ts";

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

function fakeModel(): { run: RunMaiaModel; calls: () => number } {
  let calls = 0;
  const run: RunMaiaModel = async () => {
    calls++;
    // Distinct logits so the ranking is deterministic.
    return {
      moveLogits: Float32Array.from({ length: 4096 + 256 }, (_, index) => index / 1000),
      valueLogits: Float32Array.of(0, 0, 0),
    };
  };
  return { run, calls: () => calls };
}

const ratingCases = [
  { name: "base with one rating", ratings: { elo: 1500 }, self: 1500n, opponent: 1500n },
  { name: "fine-tuned with one rating", ratings: { model: "ft", elo: 2137 }, self: 2137n, opponent: 2137n },
  { name: "base with two ratings", ratings: { elo: 1200, oppoElo: 2300 }, self: 1200n, opponent: 2300n },
  { name: "base with out-of-range ratings", ratings: { model: "base", elo: 1499.6, oppoElo: 9000 }, self: 1500n, opponent: 5000n },
  { name: "fine-tuned with two ratings", ratings: { model: "ft", elo: 2137, oppoElo: 2741 }, self: 2137n, opponent: 2741n },
  { name: "fine-tuned with out-of-range ratings", ratings: { model: "ft", elo: 6000, oppoElo: -100 }, self: 5000n, opponent: 0n },
] satisfies { name: string; ratings: Omit<MaiaPosition, "fens" | "lines">; self: bigint; opponent: bigint }[];

for (const { name, ratings, self, opponent } of ratingCases) {
  test(`Maia fills the ONNX rating inputs for ${name}`, async () => {
    const { run, calls } = fakeModel();
    await analyzeMaia({ fens: [START], lines: 3, ...ratings }, (tokens, elo, oppoElo) => {
      const feeds = createMaiaFeeds(tokens, elo, oppoElo);
      assert.deepEqual(feeds.self_elo.data, BigInt64Array.of(self));
      assert.deepEqual(feeds.oppo_elo.data, BigInt64Array.of(opponent));
      return run(tokens, elo, oppoElo);
    });
    assert.equal(calls(), 1);
  });
}

for (const lines of [1, 3, 5]) {
  test(`Maia returns at least 5 (max(5, ${lines})) most likely moves from one model pass`, async () => {
    const { run, calls } = fakeModel();
    const { moves } = await analyzeMaia({ fens: [START], elo: 1500, lines }, run);
    assert.equal(moves.length, Math.max(5, lines));
    assert.equal(calls(), 1);
    assert.ok(moves.every((move, index) => index === 0 || moves[index - 1].prob >= move.prob));
  });
}

test("Maia rejects a model whose move output is smaller than the vocabulary", async () => {
  const run: RunMaiaModel = async () => ({ moveLogits: new Float32Array(10), valueLogits: new Float32Array(3) });
  await assert.rejects(analyzeMaia({ fens: [START], elo: 1500, lines: 3 }, run), /vocabulary/);
});

test("Maia skips the model when the side to move has no legal move", async () => {
  let calls = 0;
  const run: RunMaiaModel = async () => {
    calls++;
    return { moveLogits: new Float32Array(), valueLogits: new Float32Array() };
  };
  const stalemate = "7k/5Q2/6K1/8/8/8/8/8 b - - 0 1";
  assert.deepEqual(await analyzeMaia({ fens: [stalemate], elo: 1500, lines: 3 }, run), { moves: [], chances: null });
  assert.equal(calls, 0);
});

test("position chances map the side to move's [loss, draw, win] to White and Black", () => {
  const logits = Float32Array.of(Math.log(0.2), Math.log(0.3), Math.log(0.5));
  const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`);
  const white = chancesFromValue(logits, "w");
  assert.ok(white);
  near(white.white, 0.5); near(white.draw, 0.3); near(white.black, 0.2);
  const black = chancesFromValue(logits, "b");
  assert.ok(black);
  near(black.white, 0.2); near(black.draw, 0.3); near(black.black, 0.5);
  assert.equal(chancesFromValue(new Float32Array(2), "w"), null);
});

test("Maia returns the position chances from the same pass as the moves", async () => {
  const run: RunMaiaModel = async () => ({
    moveLogits: Float32Array.from({ length: 4096 + 256 }, (_, index) => index / 1000),
    valueLogits: Float32Array.of(Math.log(0.11), Math.log(0.74), Math.log(0.15)),
  });
  const { chances } = await analyzeMaia({ fens: [START], elo: 2600, lines: 3 }, run);
  assert.ok(chances);
  assert.ok(Math.abs(chances.white - 0.15) < 1e-6 && Math.abs(chances.black - 0.11) < 1e-6);
});

test("fine-tuned Maia returns the entire legal policy and forwards the selected Elo", async () => {
  const { run } = fakeModel();
  const { moves } = await analyzeMaia({ fens: [START], elo: 2000, lines: 3, model: "ft" }, (tokens, elo) => {
    assert.equal(elo, 2000);
    return run(tokens, elo);
  });
  assert.equal(moves.length, 20);
  assert.ok(Math.abs(moves.reduce((total, move) => total + move.prob, 0) - 1) < 1e-12);
});
