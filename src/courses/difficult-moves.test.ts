import assert from "node:assert/strict";
import test from "node:test";
import { difficultMoveHref, difficultMoves } from "./difficult-moves.ts";

test("ranks moves across courses, deduplicates shared lines and ignores removed lines", () => {
  const courses = ["a", "b"].map((id) => ({
    id, slug: id, title: id, variationIds: ["one", "two"], variationTitles: { one: "One", two: "Two" },
  }));
  const move = (mistakeCount: number) => ({ mistakeCount, reviewLevel: 1, reviewDueAt: null, lastReviewedAt: null });
  const result = difficultMoves(courses, {
    a: { lines: { one: ["a"], two: ["a"], removed: ["stale"] }, moves: { a: move(2), stale: move(10) } },
    b: { lines: { two: ["b", "clean"] }, moves: { b: move(3), clean: move(0) } },
  });
  assert.deepEqual(result.map(({ course, lineId, mistakes }) => [course.id, lineId, mistakes]), [["b", "two", 3], ["a", "one", 2]]);
  const url = new URL(difficultMoveHref("b", "two", "position key:e2e4"), "https://example.test");
  assert.equal(url.pathname, "/courses/b/two");
  assert.equal(url.searchParams.get("modo"), "treinar");
  assert.equal(url.searchParams.get("lance"), "position key:e2e4");
});
