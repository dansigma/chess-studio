// SIG-1799: pure parse/clamp rules for the per-device lesson display
// preferences — invalid stored values fall back to automatic/defaults,
// out-of-range values clamp, and the shown size is bounded to the space
// without overwriting the stored desktop preference.
import assert from "node:assert/strict";
import { test } from "node:test";

const {
  BOARD_SIZE_MAX,
  BOARD_SIZE_MIN,
  LESSON_DISPLAY_DEFAULTS,
  boardSizeForSpace,
  boardSizeMaxForViewport,
  clampBoardSize,
  parseBoardSize,
  parseFixedHeader,
  parseSidebarCollapsed,
} = await import("./lesson-display.ts");

test("the default display is automatic sizing with a fixed header", () => {
  assert.deepEqual(LESSON_DISPLAY_DEFAULTS, { boardSize: null, fixedHeader: true });
});

test("parseBoardSize treats absent/invalid values as automatic", () => {
  for (const raw of [null, "", "   ", "not-a-size", "NaN", "Infinity", "12px", "1,000"]) {
    assert.equal(parseBoardSize(raw), null, JSON.stringify(raw));
  }
});

test("parseBoardSize clamps stored values to the board range", () => {
  assert.equal(parseBoardSize("10"), BOARD_SIZE_MIN);
  assert.equal(parseBoardSize("9999"), BOARD_SIZE_MAX);
  assert.equal(parseBoardSize("560"), 560);
  assert.equal(parseBoardSize("560.4"), 560);
  assert.equal(parseBoardSize(" 640 "), 640);
});

test("clampBoardSize bounds finite values and caps non-finite ones at the max", () => {
  assert.equal(clampBoardSize(0), BOARD_SIZE_MIN);
  assert.equal(clampBoardSize(10_000), BOARD_SIZE_MAX);
  assert.equal(clampBoardSize(Number.NaN), BOARD_SIZE_MAX);
  assert.equal(clampBoardSize(500), 500);
});

test("parseFixedHeader only honours explicit 1/0 and defaults otherwise", () => {
  assert.equal(parseFixedHeader("1"), true);
  assert.equal(parseFixedHeader("0"), false);
  for (const raw of [null, "", "banana", "true", "2"]) {
    assert.equal(parseFixedHeader(raw), true, JSON.stringify(raw));
  }
});

test("boardSizeForSpace keeps automatic and bounds the shown size to the space", () => {
  assert.equal(boardSizeForSpace(null, 900), null);
  assert.equal(boardSizeForSpace(700, 500), 500);
  assert.equal(boardSizeForSpace(500, 900), 500);
  assert.equal(boardSizeForSpace(9999, 900), BOARD_SIZE_MAX);
  // No usable space: the minimum still shows (the CSS container query can
  // shrink further) and the stored preference itself is never rewritten here.
  assert.equal(boardSizeForSpace(700, 0), BOARD_SIZE_MIN);
  assert.equal(boardSizeForSpace(700, Number.NaN), 700);
});

// SIG-1787: the sidebar starts expanded; only an explicit "1" collapses it.
test("parseSidebarCollapsed only honours an explicit 1", () => {
  assert.equal(parseSidebarCollapsed("1"), true);
  for (const raw of [null, "", "0", "true", "2", "yes"]) {
    assert.equal(parseSidebarCollapsed(raw), false, JSON.stringify(raw));
  }
});

test("boardSizeMaxForViewport leaves room for the panel, gutters and divider", () => {
  // 1366px laptop with the default 460px panel: plenty of board room.
  assert.equal(boardSizeMaxForViewport(1366, 460), BOARD_SIZE_MAX);
  // 1024px `lg` window beside a 460px panel: the board must give way.
  assert.equal(boardSizeMaxForViewport(1024, 460), 500);
  // Very narrow windows never offer a slider max below the board minimum.
  assert.equal(boardSizeMaxForViewport(390, 420), BOARD_SIZE_MIN);
  // SIG-1787: an expanded 220px sidebar column (+ its gap) comes out too.
  assert.equal(boardSizeMaxForViewport(1366, 460, 228), 614);
  assert.equal(boardSizeMaxForViewport(1024, 460, 228), BOARD_SIZE_MIN);
});
