import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { setupDom, teardownDom } from "../../test-utils/dom.ts";
import { cleanup, render, screen } from "@testing-library/react";
import type { Course } from "../types.ts";

before(() => setupDom());
after(() => teardownDom());
afterEach(() => cleanup());

const { CourseOverview } = await import("./CourseOverview.tsx");

function course(overrides: Partial<Course> = {}): Course {
  return {
    id: "c1",
    slug: "caro",
    title: "Caro",
    summary: "<p>Solid opening.</p>",
    theme: "openings",
    color: "black",
    chapters: [{ id: "ch1", title: "One", variations: [{ id: "a", title: "A", pgn: "" }] }],
    status: "published",
    accessTier: "free",
    priceCents: null,
    authorName: "Ana",
    level: "beginner",
    eloMin: null,
    eloMax: null,
    language: "en",
    durationMinutes: null,
    ...overrides,
  };
}

function view(overrides: Partial<Course> = {}) {
  return render(<CourseOverview course={course(overrides)} locale="pt-br" aside={null} />).container;
}

test("SIG-1685: author with only a name shows no author section", () => {
  const c = view();
  assert.equal(screen.queryByText("Sobre o autor"), null);
  assert.equal(c.querySelector("section"), null);
  // The name still shows as the "por Nome" line under the title.
  assert.ok(screen.getByText("por Ana"));
});

test("SIG-1685: author title, rating, photo or other courses each show the section", () => {
  try {
    view({ authorTitle: "Grande Mestre" });
    assert.ok(screen.getByText("Sobre o autor"));
    assert.ok(screen.getByText("Grande Mestre"));
  } finally {
    cleanup();
  }
  try {
    view({ authorRating: 2400 });
    assert.ok(screen.getByText("Sobre o autor"));
    assert.match(document.body.textContent ?? "", /Elo 2\.400/);
  } finally {
    cleanup();
  }
  try {
    const c = view({ authorPhotoUrl: "https://example.com/ana.jpg" });
    assert.ok(screen.getByText("Sobre o autor"));
    assert.equal(c.querySelector('img[src="https://example.com/ana.jpg"]')?.getAttribute("alt"), "");
  } finally {
    cleanup();
  }
  try {
    view({ authorCourses: [{ slug: "outro", title: "Outro curso" }] });
    assert.ok(screen.getByText("Sobre o autor"));
    const link = screen.getByRole("link", { name: "Outro curso" });
    assert.equal(link.getAttribute("href"), "/courses/outro");
  } finally {
    cleanup();
  }
});

test("SIG-1702: without a cover the fallback cover renders instead of a blank box", () => {
  const c = view();
  assert.ok(c.querySelector('[data-testid="course-cover-fallback"]'));
  cleanup();
  const covered = view({ coverUrl: "https://example.com/cover.jpg" });
  assert.equal(covered.querySelector('[data-testid="course-cover-fallback"]'), null);
  assert.equal(covered.querySelector('img[src="https://example.com/cover.jpg"]')?.getAttribute("alt"), "");
});

test("SIG-1702: showTitleHeading=false demotes the title when the compact bar already carries the h1", () => {
  render(<CourseOverview course={course()} locale="pt-br" aside={null} showTitleHeading={false} />);
  assert.equal(screen.queryByRole("heading", { name: "Caro" }), null);
  assert.ok(screen.getByText("Caro"));
});

test("SIG-1685: no author name → no author section even with title or rating", () => {
  view({ authorName: undefined, authorTitle: "Grande Mestre", authorRating: 2400 });
  assert.equal(screen.queryByText("Sobre o autor"), null);
  assert.equal(screen.queryByText(/^por /), null);
});
