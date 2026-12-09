// SIG-1640: the header badge reads local progress and renders nothing without due moves.
// SIG-1690: with a remembered slug it links straight to the course review.
import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { setupDom, teardownDom } from "../test-utils/dom.ts";
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";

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
const { useProjectedCourseProgress } = await import("../courses/use-course-progress.ts");

const due = { reviewLevel: 1, reviewDueAt: "2020-01-01T00:00:00Z", lastReviewedAt: null, mistakeCount: 0 };

function seed(moves: Record<string, unknown>) {
  window.localStorage.setItem("xd-course-move-progress", JSON.stringify({ course: { lines: { a: Object.keys(moves) }, moves } }));
}

/** Seed due moves per course id: each listed key is one due move of that course. */
function seedCourses(courses: Record<string, string[]>) {
  window.localStorage.setItem(
    "xd-course-move-progress",
    JSON.stringify(Object.fromEntries(Object.entries(courses).map(([courseId, keys]) => [
      courseId,
      { lines: { a: keys }, moves: Object.fromEntries(keys.map((key) => [key, due])) },
    ]))),
  );
}

function seedIndex(index: Record<string, { slug: string; title: string }>) {
  window.localStorage.setItem("xd-course-index", JSON.stringify(index));
}

test("renders nothing for a visitor without progress", () => {
  const { container } = render(<DueReviewBadge locale="en" userId={null} />);
  assert.equal(container.innerHTML, "");
});

test("shows the total of due moves and links to the catalog when no slug is known", () => {
  seed({ k1: due, k2: due, k3: { ...due, reviewDueAt: "2999-01-01T00:00:00Z" } });
  const { container } = render(<DueReviewBadge locale="en" userId={null} />);
  const link = container.querySelector("a");
  // SIG-1701: below sm only icon + count show; the full label is the accessible name/title.
  assert.equal(link?.getAttribute("aria-label"), "2 reviews due");
  assert.equal(link?.getAttribute("title"), "2 reviews due");
  assert.equal(container.querySelector("[data-due-reviews-count]")?.textContent, "2");
  assert.ok([...container.querySelectorAll("span")].some((span) => span.textContent === "2 reviews due" && span.className.includes("max-sm:hidden")));
  assert.equal(link?.getAttribute("href"), "/courses");
  assert.equal(link?.getAttribute("data-due-reviews"), "2");
});

test("SIG-1701: accessible name stays the full label while the visible text collapses to the count", () => {
  seed({ k1: due, k2: due });
  render(<DueReviewBadge locale="en" userId={null} />);
  const link = screen.getByRole("link", { name: "2 reviews due" });
  assert.equal(link.getAttribute("title"), "2 reviews due");
  // The compact count is the only text a phone shows (below sm).
  const count = link.querySelector("[data-due-reviews-count]");
  assert.equal(count?.textContent, "2");
  assert.ok(count?.className.includes("sm:hidden"));
});

test("reads singular and Portuguese, and follows the progress event", () => {
  seed({ k1: due });
  const { container } = render(<DueReviewBadge locale="pt-br" userId={null} />);
  assert.equal(container.querySelector("a")?.getAttribute("aria-label"), "1 revisão pendente");
  assert.equal(container.querySelector("a")?.getAttribute("title"), "1 revisão pendente");
  assert.equal(container.querySelector("[data-due-reviews-count]")?.textContent, "1");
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

test("SIG-1690: one course with a known slug links straight to its review", () => {
  seedCourses({ "course-1": ["k1", "k2"] });
  seedIndex({ "course-1": { slug: "alpha-course", title: "Alpha course" } });
  const { container } = render(<DueReviewBadge locale="en" userId={null} />);
  const link = container.querySelector("a[data-due-reviews]");
  assert.equal(link?.getAttribute("aria-label"), "2 reviews due");
  assert.equal(link?.getAttribute("href"), "/courses/alpha-course/revisar");
  assert.equal(container.querySelector("button"), null);
});

test("SIG-1690: reviewing a course remembers its slug/title for the badge", () => {
  seedCourses({ "course-1": ["k1"] });
  const course = {
    id: "course-1",
    slug: "alpha-course",
    title: "Alpha course",
    summary: "",
    theme: "openings",
    color: "white",
    chapters: [],
    status: "published",
    accessTier: "free",
    priceCents: null,
    level: "beginner",
    eloMin: null,
    eloMax: null,
    language: "en",
    durationMinutes: null,
  } as Parameters<typeof useProjectedCourseProgress>[0];
  renderHook(() => useProjectedCourseProgress(course, {}, undefined, true));
  assert.deepEqual(JSON.parse(window.localStorage.getItem("xd-course-index") ?? "{}"), {
    "course-1": { slug: "alpha-course", title: "Alpha course" },
  });
  const { container } = render(<DueReviewBadge locale="en" userId={null} />);
  assert.equal(container.querySelector("a")?.getAttribute("href"), "/courses/alpha-course/revisar");
});

function seedTwoCourses() {
  seedCourses({ "course-b": ["k1"], "course-a": ["k1", "k2"] });
  seedIndex({
    "course-a": { slug: "alpha-course", title: "Alpha course" },
    "course-b": { slug: "beta-course", title: "Beta course" },
  });
}

test("SIG-1690: several courses open a list ordered by count, with a review link each", () => {
  seedTwoCourses();
  const { container } = render(<DueReviewBadge locale="en" userId={null} />);
  const button = container.querySelector("button[data-due-reviews]");
  assert.equal(button?.getAttribute("aria-label"), "3 reviews due");
  assert.equal(button?.getAttribute("title"), "3 reviews due");
  assert.equal(container.querySelector("[data-due-reviews-count]")?.textContent, "3");
  assert.equal(button?.getAttribute("aria-haspopup"), "menu");
  assert.equal(button?.getAttribute("aria-expanded"), "false");
  assert.equal(container.querySelector("[role='menu']"), null);

  fireEvent.click(button as Element);
  assert.equal(button?.getAttribute("aria-expanded"), "true");
  const items = [...container.querySelectorAll("[role='menuitem']")];
  assert.deepEqual(items.map((item) => item.textContent), ["Alpha course · 2", "Beta course · 1"]);
  assert.deepEqual(items.map((item) => item.getAttribute("href")), [
    "/courses/alpha-course/revisar",
    "/courses/beta-course/revisar",
  ]);
});

test("SIG-1690: a course without a remembered slug gets a generic label and the catalog link", () => {
  seedCourses({ known: ["k1", "k2"], mystery: ["k1"] });
  seedIndex({ known: { slug: "known-course", title: "Known course" } });
  const { container } = render(<DueReviewBadge locale="en" userId={null} />);
  fireEvent.click(container.querySelector("button[data-due-reviews]") as Element);
  const items = [...container.querySelectorAll("[role='menuitem']")];
  assert.deepEqual(items.map((item) => item.textContent), ["Known course · 2", "Unknown course · 1"]);
  assert.deepEqual(items.map((item) => item.getAttribute("href")), ["/courses/known-course/revisar", "/courses"]);
});

test("SIG-1690: Escape closes the list and returns focus to the badge button", () => {
  seedTwoCourses();
  const { container } = render(<DueReviewBadge locale="en" userId={null} />);
  const button = container.querySelector("button[data-due-reviews]") as HTMLElement;
  fireEvent.click(button);
  const first = container.querySelector("[role='menuitem']") as HTMLElement;
  fireEvent.keyDown(first, { key: "Escape" });
  assert.equal(container.querySelector("[role='menu']"), null);
  assert.equal(button.getAttribute("aria-expanded"), "false");
  assert.equal(document.activeElement, button);
});

test("SIG-1690: an outside press closes the list", () => {
  seedTwoCourses();
  const { container } = render(<DueReviewBadge locale="en" userId={null} />);
  const button = container.querySelector("button[data-due-reviews]") as HTMLElement;
  fireEvent.click(button);
  assert.ok(container.querySelector("[role='menu']"));
  fireEvent.pointerDown(document.body);
  assert.equal(container.querySelector("[role='menu']"), null);
  assert.equal(button.getAttribute("aria-expanded"), "false");
});
