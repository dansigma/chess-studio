// SIG-1792: pure rules for the per-device lesson settings — today's
// behaviour is the default, stored values clamp to the offered ranges,
// corrupt records fall back, and reduced motion beats any speed.
import assert from "node:assert/strict";
import { test } from "node:test";

const {
  LESSON_SETTINGS_DEFAULTS,
  LESSON_SPEED_MAX,
  LESSON_SPEED_MIN,
  clampLessonSpeed,
  clampMaxAttempts,
  mergeLessonSettings,
  parseLessonSettings,
  scaledDelayMs,
  serializeLessonSettings,
} = await import("./lesson-settings.ts");

test("the defaults reproduce today's lesson behaviour", () => {
  assert.deepEqual(LESSON_SETTINGS_DEFAULTS, {
    teachSpeed: 1,
    quizSpeed: 1,
    highlightLegalMoves: true,
    guidedWhileLearning: true,
    guidedWhileReviewing: false,
    immediateRetry: false,
    maxAttempts: 1,
    hideHintInRecap: false,
  });
});

test("parseLessonSettings treats absent/corrupt records as the defaults", () => {
  for (const raw of [null, "", "   ", "not-json", "[]", "42", '"x"', "null"]) {
    assert.deepEqual(parseLessonSettings(raw), LESSON_SETTINGS_DEFAULTS, JSON.stringify(raw));
  }
});

test("parseLessonSettings merges a partial record over the defaults and ignores unknown keys", () => {
  const parsed = parseLessonSettings(
    JSON.stringify({ quizSpeed: 1.5, immediateRetry: true, maxAttempts: 3, futureField: 1 }),
  );
  assert.deepEqual(parsed, {
    ...LESSON_SETTINGS_DEFAULTS,
    quizSpeed: 1.5,
    immediateRetry: true,
    maxAttempts: 3,
  });
});

test("wrong-typed fields keep their defaults instead of becoming truthy guesses", () => {
  const parsed = parseLessonSettings(
    JSON.stringify({ highlightLegalMoves: "0", teachSpeed: "2", maxAttempts: "5" }),
  );
  assert.equal(parsed.highlightLegalMoves, true);
  assert.equal(parsed.teachSpeed, 1);
  assert.equal(parsed.maxAttempts, 1);
});

test("speeds snap to the slider step and clamp to the offered range", () => {
  assert.equal(clampLessonSpeed(0.1), LESSON_SPEED_MIN);
  assert.equal(clampLessonSpeed(99), LESSON_SPEED_MAX);
  assert.equal(clampLessonSpeed(1.13), 1.25);
  assert.equal(clampLessonSpeed(1.12), 1);
  assert.equal(clampLessonSpeed(Number.NaN), 1);
  assert.equal(clampLessonSpeed(Number.POSITIVE_INFINITY), 1);
  assert.equal(
    parseLessonSettings(JSON.stringify({ teachSpeed: 99 })).teachSpeed,
    LESSON_SPEED_MAX,
  );
});

test("maxAttempts clamps to 1–5, rounding first", () => {
  assert.equal(clampMaxAttempts(0), 1);
  assert.equal(clampMaxAttempts(-3), 1);
  assert.equal(clampMaxAttempts(99), 5);
  assert.equal(clampMaxAttempts(2.6), 3);
  assert.equal(clampMaxAttempts(2.4), 2);
  assert.equal(clampMaxAttempts(Number.NaN), 1);
});

test("mergeLessonSettings clamps a patch and keeps untouched fields", () => {
  const merged = mergeLessonSettings(LESSON_SETTINGS_DEFAULTS, {
    teachSpeed: 0.5,
    maxAttempts: 42,
    immediateRetry: true,
  });
  assert.equal(merged.teachSpeed, 0.5);
  assert.equal(merged.maxAttempts, 5);
  assert.equal(merged.immediateRetry, true);
  assert.equal(merged.quizSpeed, 1);
  assert.deepEqual(mergeLessonSettings(merged, null), merged);
  assert.deepEqual(mergeLessonSettings(merged, undefined), merged);
});

test("scaledDelayMs divides by the multiplier and reduced motion always wins", () => {
  // Today's pauses at 1×.
  assert.equal(scaledDelayMs(500, 1, false), 500);
  assert.equal(scaledDelayMs(100, 1, false), 100);
  assert.equal(scaledDelayMs(450, 1, false), 450);
  // Faster and slower.
  assert.equal(scaledDelayMs(500, 2, false), 250);
  assert.equal(scaledDelayMs(500, 0.5, false), 1000);
  assert.equal(scaledDelayMs(450, 1.5, false), 300);
  // An out-of-range speed is clamped, not trusted.
  assert.equal(scaledDelayMs(500, 99, false), 250);
  // Reduced motion beats every speed.
  assert.equal(scaledDelayMs(500, 0.5, true), 0);
  assert.equal(scaledDelayMs(500, 2, true), 0);
});

test("a serialized record round-trips through the parser", () => {
  const settings = {
    ...LESSON_SETTINGS_DEFAULTS,
    teachSpeed: 0.75,
    highlightLegalMoves: false,
    guidedWhileReviewing: true,
    immediateRetry: true,
    maxAttempts: 4,
  };
  assert.deepEqual(parseLessonSettings(serializeLessonSettings(settings)), settings);
});
