import assert from "node:assert/strict";
import test from "node:test";
import { parseServerTiming, percentile, seededRandom } from "./bench.mjs";

test("the benchmark seed is repeatable and percentiles use nearest rank", () => {
  const first = seededRandom(1578);
  const second = seededRandom(1578);
  const values = Array.from({ length: 10 }, first);
  assert.deepEqual(values, Array.from({ length: 10 }, second));
  assert.ok(values.every((value) => value >= 0 && value < 1));
  const walls = [40, 10, 90, 20];
  assert.equal(percentile(walls, 0.5), 20);
  assert.equal(percentile(walls, 0.95), 90);
  assert.equal(percentile(walls, 1), 90);
  assert.equal(percentile([], 0.95), null);
});

test("Server-Timing separates R2 reads, decode and the edge hit path", () => {
  assert.deepEqual(parseServerTiming(
    'total;dur=45, r2;dur=63;desc="3 reads", r2-bytes;desc="1200", r2-ranges;dur=60;desc="2", decode;dur=5, cache;desc="2 hit 3 miss", edge;desc=off',
  ), {
    edge: "off", totalMs: 45, r2Reads: 3, r2Ranges: 2, r2RangeMs: 60, r2Ms: 63, r2Bytes: 1200, decodeMs: 5, rangeCache: "2 hit 3 miss",
    originReads: null, originMs: null, fallbacks: null,
  });
  const origin = parseServerTiming('origin;dur=40;desc="4 reads", fallback;desc="1", edge;desc=off');
  assert.deepEqual([origin.originReads, origin.originMs, origin.fallbacks], [4, 40, 1]);
  assert.equal(parseServerTiming("total;dur=3, edge;desc=hit").r2Reads, 0);
  assert.equal(parseServerTiming("total;dur=3, edge;desc=hit").decodeMs, 0);
  assert.equal(parseServerTiming('r2;dur=3;desc="1 reads", edge;desc=miss').r2Bytes, null);
});
