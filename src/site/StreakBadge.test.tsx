// SIG-1701: the streak badge collapses to flame + number below `sm`, keeping
// the full text as its accessible name and title.
import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { setupDom, teardownDom } from "../test-utils/dom.ts";
import { cleanup, render, screen } from "@testing-library/react";

before(() => setupDom());
after(async () => {
  await teardownDom();
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

const { StreakBadge } = await import("./StreakBadge.tsx");
const { localDay } = await import("../courses/community/streak.ts");

function seedDays(days: string[]) {
  window.localStorage.setItem(
    "xd-course-move-progress",
    JSON.stringify({ course: { lines: {}, moves: {}, activityDays: days } }),
  );
}

test("SIG-1701: compact number below sm, full label as accessible name", () => {
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  seedDays([localDay(yesterday), localDay(today)]);
  render(<StreakBadge locale="en" userId={null} />);
  const badge = screen.getByRole("img");
  const label = badge.getAttribute("aria-label") ?? "";
  assert.match(label, /2/);
  assert.equal(badge.getAttribute("title"), label);
  const compact = [...badge.querySelectorAll("span")].find((span) => span.className.includes("sm:hidden") && !span.className.includes("max-sm"));
  assert.equal(compact?.textContent, "2");
  const full = [...badge.querySelectorAll("span")].find((span) => span.className.includes("max-sm:hidden"));
  assert.equal(full?.textContent, label);
});
