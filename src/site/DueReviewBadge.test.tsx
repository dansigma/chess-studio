// SIG-1640: the header badge reads local progress and renders nothing without due moves.
import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { setupDom, teardownDom } from "../test-utils/dom.ts";
import { act, cleanup, render } from "@testing-library/react";

before(() => setupDom());
after(async () => {
  await teardownDom();
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

const { DueReviewBadge } = await import("./DueReviewBadge.tsx");
const { COURSE_PROGRESS_EVENT } = await import("../courses/move-store.ts");

const due = { reviewLevel: 1, reviewDueAt: "2020-01-01T00:00:00Z", lastReviewedAt: null, mistakeCount: 0 };

function seed(moves: Record<string, unknown>) {
  window.localStorage.setItem("xd-course-move-progress", JSON.stringify({ course: { lines: { a: Object.keys(moves) }, moves } }));
}

test("renders nothing for a visitor without progress", () => {
  const { container } = render(<DueReviewBadge locale="en" userId={null} />);
  assert.equal(container.innerHTML, "");
});

test("shows the total of due moves and links to the catalog", () => {
  seed({ k1: due, k2: due, k3: { ...due, reviewDueAt: "2999-01-01T00:00:00Z" } });
  const { container } = render(<DueReviewBadge locale="en" userId={null} />);
  const link = container.querySelector("a");
  assert.equal(link?.textContent, "2 reviews due");
  assert.equal(link?.getAttribute("href"), "/courses");
});

test("reads singular and Portuguese, and follows the progress event", () => {
  seed({ k1: due });
  const { container } = render(<DueReviewBadge locale="pt-br" userId={null} />);
  assert.equal(container.querySelector("a")?.textContent, "1 revisão pendente");
  act(() => {
    window.localStorage.setItem("xd-course-move-progress", "{}");
    window.dispatchEvent(new window.Event(COURSE_PROGRESS_EVENT));
  });
  assert.equal(container.innerHTML, "");
});

test("SIG-1680: legacy progress without a courseId (removed course) shows no badge", () => {
  window.localStorage.setItem(
    "xd-course-progress",
    JSON.stringify({
      "advance-c3": { step: 3, learned: true, reviewDueAt: "2020-01-01T00:00:00Z" },
    }),
  );
  const { container } = render(<DueReviewBadge locale="en" userId={null} />);
  assert.equal(container.innerHTML, "");
});

test("ignores progress that belongs to another account", () => {
  seed({ k1: due });
  window.localStorage.setItem("xd-course-progress:owner", "someone-else");
  const { container } = render(<DueReviewBadge locale="en" userId="me" />);
  assert.equal(container.innerHTML, "");
});
