import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  REVIEW_LADDER_HOURS,
  afterFirstLearn,
  afterReview,
  afterTrain,
  dueAfterLevel,
  studyStatus,
} from "./review.ts";

const T0 = new Date("2026-01-01T00:00:00.000Z");
const plus = (hours: number) => new Date(T0.getTime() + hours * 3_600_000);

describe("review ladder", () => {
  it("has the seven steps", () => {
    assert.deepEqual([...REVIEW_LADDER_HOURS], [4, 24, 72, 168, 336, 720, 2160]);
  });

  it("first learn sets level 1 due in 4 h", () => {
    const next = afterFirstLearn({ step: 3, learned: true }, T0);
    assert.equal(next.reviewLevel, 1);
    assert.equal(next.reviewDueAt, plus(4).toISOString());
    assert.equal(next.lastReviewedAt, T0.toISOString());
  });

  it("climbs the whole ladder on correct reviews and caps at 7", () => {
    let p = afterFirstLearn({ step: 3, learned: true }, T0);
    for (let level = 2; level <= 7; level++) {
      p = afterReview(p, { correct: true }, T0);
      assert.equal(p.reviewLevel, level);
      assert.equal(p.reviewDueAt, plus(REVIEW_LADDER_HOURS[level - 1]).toISOString());
    }
    p = afterReview(p, { correct: true }, T0);
    assert.equal(p.reviewLevel, 7);
    assert.equal(p.reviewDueAt, plus(2160).toISOString());
  });

  it("a mistake drops back to level 1", () => {
    const p = afterReview({ step: 3, learned: true, reviewLevel: 5 }, { correct: false }, T0);
    assert.equal(p.reviewLevel, 1);
    assert.equal(p.reviewDueAt, plus(4).toISOString());
  });
});

describe("afterTrain", () => {
  it("a clean first Treinar enters the ladder at level 1, due in 4 h", () => {
    const next = afterTrain(undefined, { mistakes: 0 }, T0);
    assert.equal(next.learned, true);
    assert.equal(next.reviewLevel, 1);
    assert.equal(next.reviewDueAt, plus(4).toISOString());
    assert.equal(next.lastReviewedAt, T0.toISOString());
  });

  it("a first Treinar with a mistake stays at level 0, due in 4 h", () => {
    const next = afterTrain({ step: 2, learned: false }, { mistakes: 1 }, T0);
    assert.equal(next.learned, true);
    assert.equal(next.step, 2);
    assert.equal(next.reviewLevel, 0);
    assert.equal(next.reviewDueAt, plus(4).toISOString());
  });

  it("a line learned in this session keeps the first-completion path", () => {
    const learned = afterFirstLearn({ step: 3, learned: true }, T0);
    const clean = afterTrain(
      learned,
      { mistakes: 0, learnedThisSession: true },
      plus(1),
    );
    assert.equal(clean.reviewLevel, 1);
    assert.equal(clean.reviewDueAt, plus(5).toISOString());

    const flawed = afterTrain(
      learned,
      { mistakes: 2, learnedThisSession: true },
      plus(1),
    );
    assert.equal(flawed.reviewLevel, 0);
    assert.equal(flawed.reviewDueAt, plus(5).toISOString());
  });

  it("a scheduled review climbs a rung when clean and drops to the first on a mistake", () => {
    const due = { step: 5, learned: true, reviewLevel: 3, reviewDueAt: T0.toISOString() };
    assert.equal(studyStatus(due, T0), "review");
    const climbed = afterTrain(due, { mistakes: 0 }, T0);
    assert.equal(climbed.reviewLevel, 4);
    assert.equal(climbed.reviewDueAt, plus(REVIEW_LADDER_HOURS[3]).toISOString());

    const dropped = afterTrain(due, { mistakes: 1 }, T0);
    assert.equal(dropped.reviewLevel, 1);
    assert.equal(dropped.reviewDueAt, plus(4).toISOString());
  });

  it("a learned line that is not due also climbs or drops", () => {
    const learned = {
      step: 5,
      learned: true,
      reviewLevel: 2,
      reviewDueAt: plus(100).toISOString(),
    };
    assert.equal(afterTrain(learned, { mistakes: 0 }, T0).reviewLevel, 3);
    assert.equal(afterTrain(learned, { mistakes: 1 }, T0).reviewLevel, 1);
  });
});

describe("seeded due dates (SIG-1689)", () => {
  const key = "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2:e2e4";

  it("without a seed returns the exact ladder value", () => {
    for (let level = 1; level <= 7; level++) {
      assert.equal(dueAfterLevel(level, T0), plus(REVIEW_LADDER_HOURS[level - 1]).toISOString());
      assert.equal(dueAfterLevel(level, T0, undefined), plus(REVIEW_LADDER_HOURS[level - 1]).toISOString());
    }
  });

  it("same key, same level and same now gives the same due date twice", () => {
    assert.equal(dueAfterLevel(3, T0, key), dueAfterLevel(3, T0, key));
    const a = afterFirstLearn({ step: 3, learned: true }, T0, key);
    const b = afterFirstLearn({ step: 3, learned: true }, T0, key);
    assert.equal(a.reviewDueAt, b.reviewDueAt);
    assert.equal(a.reviewDueAt, dueAfterLevel(1, T0, key));
  });

  it("50 different keys at the same instant spread within ±25% of the rung", () => {
    const level = 4;
    const baseMs = REVIEW_LADDER_HOURS[level - 1] * 3_600_000;
    const dues = Array.from({ length: 50 }, (_, i) => dueAfterLevel(level, T0, `move-key-${i}`));
    assert.ok(new Set(dues).size > 1, "not all due dates are equal");
    assert.ok(new Set(dues).size >= 40, `many distinct due dates (got ${new Set(dues).size})`);
    for (const due of dues) {
      const delta = Date.parse(due) - T0.getTime();
      assert.ok(delta >= baseMs * 0.75, `${due} is not before the -25% bound`);
      assert.ok(delta <= baseMs * 1.25, `${due} is not after the +25% bound`);
    }
  });

  it("every rung stays within ±25% for a seeded key", () => {
    for (let level = 1; level <= 7; level++) {
      const baseMs = REVIEW_LADDER_HOURS[level - 1] * 3_600_000;
      const delta = Date.parse(dueAfterLevel(level, T0, key)) - T0.getTime();
      assert.ok(delta >= baseMs * 0.75 && delta <= baseMs * 1.25, `level ${level}: ${delta}ms`);
    }
  });

  it("rung 1 never slips past 6 h (and never before 3 h) for many keys", () => {
    for (let i = 0; i < 200; i++) {
      const deltaHours = (Date.parse(dueAfterLevel(1, T0, `rung1-key-${i}`)) - T0.getTime()) / 3_600_000;
      assert.ok(deltaHours <= 6, `key ${i}: ${deltaHours}h exceeds 6h`);
      assert.ok(deltaHours >= 3, `key ${i}: ${deltaHours}h is below 3h`);
    }
  });

  it("level up/down rules are unchanged with a seed", () => {
    const first = afterFirstLearn({ step: 3, learned: true }, T0, key);
    assert.equal(first.reviewLevel, 1);
    assert.equal(first.reviewDueAt, dueAfterLevel(1, T0, key));

    const climbed = afterReview(first, { correct: true }, T0, key);
    assert.equal(climbed.reviewLevel, 2);
    assert.equal(climbed.reviewDueAt, dueAfterLevel(2, T0, key));

    const dropped = afterReview({ ...climbed, reviewLevel: 5 }, { correct: false }, T0, key);
    assert.equal(dropped.reviewLevel, 1);
    assert.equal(dropped.reviewDueAt, dueAfterLevel(1, T0, key));

    const capped = afterReview({ step: 3, learned: true, reviewLevel: 7 }, { correct: true }, T0, key);
    assert.equal(capped.reviewLevel, 7);
    assert.equal(capped.reviewDueAt, dueAfterLevel(7, T0, key));

    // afterTrain forwards the seed on both the first-learn and review paths.
    const trained = afterTrain({ step: 5, learned: true, reviewLevel: 3, reviewDueAt: T0.toISOString() }, { mistakes: 0 }, T0, key);
    assert.equal(trained.reviewLevel, 4);
    assert.equal(trained.reviewDueAt, dueAfterLevel(4, T0, key));
    const flawedFirst = afterTrain(undefined, { mistakes: 1 }, T0, key);
    assert.equal(flawedFirst.reviewLevel, 0);
    assert.equal(flawedFirst.reviewDueAt, dueAfterLevel(1, T0, key));
  });
});

describe("studyStatus", () => {
  it("is new when never completed", () => {
    assert.equal(studyStatus(undefined, T0), "new");
    assert.equal(studyStatus({ step: 2, learned: false }, T0), "new");
  });

  it("is learned before the due time and review at or after it", () => {
    const p = afterFirstLearn({ step: 3, learned: true }, T0);
    assert.equal(studyStatus(p, plus(3.99)), "learned");
    assert.equal(studyStatus(p, plus(4)), "review");
    assert.equal(studyStatus(p, plus(100)), "review");
  });

  it("treats a legacy learned line without a due date as learned", () => {
    assert.equal(studyStatus({ step: 3, learned: true }, T0), "learned");
  });
});
