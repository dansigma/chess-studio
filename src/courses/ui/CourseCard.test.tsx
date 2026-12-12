import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { setupDom, teardownDom } from "../../test-utils/dom.ts";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { CourseCard } from "./CourseCard.tsx";
import { courseFactRows } from "./CourseFacts.tsx";
import { nextLineId } from "../next-line.ts";
import type { CatalogCourse, VariationProgress } from "../types.ts";

before(() => {
  setupDom();
});

after(() => {
  teardownDom();
});

function course(overrides: Partial<CatalogCourse> = {}): CatalogCourse {
  return {
    id: "c1",
    slug: "caro-kann",
    title: "Caro-Kann",
    summary: "<p>Solid.</p>",
    theme: "openings",
    color: "black",
    accessTier: "free",
    priceCents: null,
    authorName: "Ana",
    level: "intermediate",
    eloMin: 1200,
    eloMax: 1800,
    language: "pt-br",
    durationMinutes: 200,
    chapterCount: 2,
    moveCount: 3,
    variationIds: ["a", "b", "c"],
    variationTitles: { a: "A", b: "B", c: "C" },
    ...overrides,
  };
}

const learned = (learnedFlag: boolean) => ({ learned: learnedFlag }) as VariationProgress;

test("nextLineId returns the first line not learned, or null", () => {
  assert.equal(nextLineId(["a", "b"], {}), "a");
  assert.equal(nextLineId(["a", "b"], { a: learned(true) }), "b");
  assert.equal(nextLineId(["a", "b"], { a: learned(true), b: learned(true) }), null);
  assert.equal(nextLineId([], {}), null);
});

test("not started: metadata and a Começar link to the first line", () => {
  try {
    render(<CourseCard course={course()} locale="pt-br" progress={{}} ready />);
    assert.ok(screen.getByText("Intermediário"));
    assert.ok(screen.getByText(/Elo 1.200–1.800/));
    assert.ok(screen.getByText("por Ana"));
    assert.ok(screen.getByText(/2 capítulos · 3 linhas · ≈ 3 h 20 min/));
    assert.equal(screen.queryByRole("progressbar"), null);
    const start = screen.getByRole("link", { name: "Começar Caro-Kann" });
    assert.equal(start.getAttribute("href"), "/courses/caro-kann/a");
  } finally {
    cleanup();
  }
});

test("in progress: percent, progress bar and Continuar to the next line", () => {
  try {
    render(<CourseCard course={course()} locale="pt-br" progress={{ a: learned(true) }} ready />);
    assert.equal(screen.getByRole("progressbar").getAttribute("aria-valuenow"), "33");
    assert.ok(screen.getByText("33% concluído"));
    const link = screen.getByRole("link", { name: "Continuar Caro-Kann" });
    assert.equal(link.getAttribute("href"), "/courses/caro-kann/b");
  } finally {
    cleanup();
  }
});

test("a line opened but not learned yet counts as started", () => {
  try {
    render(<CourseCard course={course()} locale="pt-br" progress={{ a: { step: 2, learned: false } }} ready />);
    assert.equal(screen.getByRole("progressbar").getAttribute("aria-valuenow"), "0");
    const link = screen.getByRole("link", { name: "Continuar Caro-Kann" });
    assert.equal(link.getAttribute("href"), "/courses/caro-kann/a");
  } finally {
    cleanup();
  }
});

test("all learned links to the course page", () => {
  try {
    render(
      <CourseCard course={course({ variationIds: ["a"] })} locale="en" progress={{ a: learned(true) }} ready />,
    );
    assert.equal(screen.getByRole("link", { name: "Continue Caro-Kann" }).getAttribute("href"), "/courses/caro-kann");
  } finally {
    cleanup();
  }
});

test("not ready: no progress and no action yet", () => {
  try {
    render(<CourseCard course={course()} locale="en" progress={{ a: learned(true) }} ready={false} />);
    assert.equal(screen.queryByRole("progressbar"), null);
    assert.equal(screen.queryByText(/complete/), null);
    assert.equal(screen.queryByRole("link", { name: /Start|Continue/ }), null);
  } finally {
    cleanup();
  }
});

test("missing optional fields: no author, Elo or duration", () => {
  try {
    render(
      <CourseCard
        course={course({
          authorName: undefined,
          eloMin: null,
          eloMax: null,
          durationMinutes: null,
          moveCount: 1,
          chapterCount: 1,
        })}
        locale="en"
        progress={{}}
        ready
      />,
    );
    assert.equal(screen.queryByText(/^by /), null);
    assert.equal(screen.queryByText(/Elo/), null);
    assert.ok(screen.getByText("1 chapter · 1 line"));
  } finally {
    cleanup();
  }
});

test("shows best and suitable Elo, ratings, course stats and public chapter counts", () => {
  try {
    render(<CourseCard course={course({
      eloBestMin: 1400,
      eloBestMax: 1600,
      rating: { average: 4.5, count: 2 },
      stats: { trainable: 3, informational: 2, priority: 1, quickstart: 1, averageDepth: 6.5, instructionWords: 1200 },
      chapterIndex: [{ id: "notes", title: "Opening ideas", lineCount: 2 }],
    })} locale="en" progress={{}} ready />);
    assert.ok(screen.getByText("Best for Elo 1,400–1,600"));
    assert.ok(screen.getByText("Suitable for Elo 1,200–1,800"));
    assert.ok(screen.getByText(/4.5 out of 5 \(2\)/));
    assert.ok(screen.getByText("6.5"));
    assert.ok(screen.getByText("1,200"));
    const index = screen.getByText("Chapter index").closest("details");
    assert.match(index?.textContent ?? "", /Opening ideas2 lines/);
  } finally {
    cleanup();
  }
});

test("SIG-1684: no cover shows the default cover fallback with theme · colour; description clamps to 2 lines", () => {
  try {
    const { container } = render(
      <CourseCard course={course({ theme: "strategy", color: "white" })} locale="pt-br" progress={{}} ready />,
    );
    const fallback = screen.getByTestId("course-cover-fallback");
    assert.equal(fallback.textContent, "Estratégia · Brancas");
    assert.equal(fallback.getAttribute("data-theme"), "strategy");
    assert.equal(fallback.getAttribute("aria-hidden"), "true");
    assert.equal(container.querySelector("img"), null);
    const description = screen.getByText("Solid.");
    assert.ok(description.className.split(/\s+/).includes("line-clamp-2"), description.className);
    assert.ok(!description.className.split(/\s+/).includes("truncate"), description.className);
  } finally {
    cleanup();
  }
});

test("SIG-1684: a cover URL renders the img and no fallback", () => {
  try {
    const { container } = render(
      <CourseCard course={course({ coverUrl: "https://example.com/cover.jpg" })} locale="en" progress={{}} ready />,
    );
    assert.equal(screen.queryByTestId("course-cover-fallback"), null);
    assert.equal(container.querySelector("img")?.getAttribute("src"), "https://example.com/cover.jpg");
  } finally {
    cleanup();
  }
});

// SIG-1730: the catalog's first card may be above the fold (eager +
// high priority); all others lazy-load responsive variants.
test("SIG-1730: priority card cover is eager/high; default card cover lazy-loads variants", () => {
  const uploaded = `/media/course-covers/11111111-1111-4111-8111-111111111111/${"a".repeat(64)}.jpg`;
  try {
    const first = render(
      <CourseCard course={course({ coverUrl: uploaded })} locale="en" progress={{}} ready priority />,
    );
    const priorityImg = first.container.querySelector("img");
    assert.ok(priorityImg);
    assert.equal(priorityImg.getAttribute("loading"), "eager");
    assert.equal(priorityImg.getAttribute("fetchpriority"), "high");
    assert.match(first.container.querySelector("source[type='image/webp']")?.getAttribute("srcset") ?? "", /-w480\.webp 480w/);
    cleanup();

    const { container } = render(
      <CourseCard course={course({ coverUrl: uploaded })} locale="en" progress={{}} ready />,
    );
    const lazyImg = container.querySelector("img");
    assert.ok(lazyImg);
    assert.equal(lazyImg.getAttribute("loading"), "lazy");
    assert.equal(lazyImg.getAttribute("fetchpriority"), null);
  } finally {
    cleanup();
  }
});

test("SIG-1684: zero rows are hidden on the card, inside a collapsed Course numbers details", () => {
  try {
    render(
      <CourseCard
        course={course({ stats: { trainable: 3, informational: 0, priority: 0, quickstart: 1, averageDepth: null, instructionWords: 0 } })}
        locale="en"
        progress={{}}
        ready
      />,
    );
    const details = screen.getByText("Course numbers").closest("details");
    assert.ok(details, "numbers sit inside a <details>");
    assert.equal(details?.hasAttribute("open"), false, "details starts collapsed");
    assert.match(details?.textContent ?? "", /Trainable3/);
    assert.match(details?.textContent ?? "", /Quickstart1/);
    assert.equal(screen.queryByText("Informational"), null);
    assert.equal(screen.queryByText("Priority"), null);
    assert.equal(screen.queryByText("Words of instruction"), null);
  } finally {
    cleanup();
  }
});

test("SIG-1703: no rating line when count is 0, and theme/color is not repeated in the card body", () => {
  try {
    const { container } = render(
      <CourseCard
        course={course({ theme: "strategy", color: "white", coverUrl: "https://example.com/cover.jpg", rating: { average: null, count: 0 } })}
        locale="pt-br"
        progress={{}}
        ready
      />,
    );
    assert.equal(screen.queryByText(/Ainda sem avaliações/), null, "no empty rating line");
    assert.equal(screen.queryByText(/de 5/), null);
    // The cover art is an <img>; the old "Estratégia · Brancas" caption is gone entirely.
    assert.equal(container.querySelector("img")?.getAttribute("src"), "https://example.com/cover.jpg");
    assert.ok(!(container.textContent ?? "").includes("Estratégia · Brancas"));
  } finally {
    cleanup();
  }
});

test("SIG-1703: the stats/index disclosures carry the site chevron summary pattern", () => {
  try {
    render(
      <CourseCard
        course={course({
          stats: { trainable: 3, informational: 0, priority: 0, quickstart: 1, averageDepth: null, instructionWords: 0 },
          chapterIndex: [{ id: "notes", title: "Opening ideas", lineCount: 2 }],
        })}
        locale="en"
        progress={{}}
        ready
      />,
    );
    for (const heading of ["Course numbers", "Chapter index"]) {
      const details = screen.getByText(heading).closest("details");
      assert.ok(details?.className.includes("group"), `${heading}: details is a group`);
      const summary = details?.querySelector("summary");
      assert.ok(summary?.className.includes("[&::-webkit-details-marker]:hidden"), `${heading}: marker hidden`);
      const chevron = summary?.querySelector("svg");
      assert.ok(chevron?.getAttribute("class")?.includes("group-open:rotate-180"), `${heading}: chevron rotates open`);
    }
    // Stats themselves are kept, just compacted into the disclosure.
    assert.match(screen.getByText("Course numbers").closest("details")?.textContent ?? "", /Trainable3/);
  } finally {
    cleanup();
  }
});

test("SIG-1684: all-zero stats render no numbers details at all on the card", () => {
  try {
    render(
      <CourseCard
        course={course({ stats: { trainable: 0, informational: 0, priority: 0, quickstart: 0, averageDepth: null, instructionWords: null } })}
        locale="en"
        progress={{}}
        ready
      />,
    );
    assert.equal(screen.queryByText("Course numbers"), null);
    assert.equal(screen.queryByText("Trainable"), null);
  } finally {
    cleanup();
  }
});

test("SIG-1796: save toggle is an accessible pressed-toggle that calls the handler; absent without one", () => {
  try {
    render(<CourseCard course={course()} locale="en" progress={{}} ready />);
    assert.equal(screen.queryByRole("button", { name: /Save course/ }), null, "no toggle without a handler");
    cleanup();

    const calls: string[] = [];
    render(
      <CourseCard
        course={course()}
        locale="en"
        progress={{}}
        ready
        saved={false}
        onToggleSaved={(c) => calls.push(c.id)}
      />,
    );
    const toggle = screen.getByRole("button", { name: "Save course Caro-Kann" });
    assert.equal(toggle.getAttribute("aria-pressed"), "false");
    assert.ok(toggle.textContent?.includes("Save course"));
    fireEvent.click(toggle);
    assert.deepEqual(calls, ["c1"]);
    cleanup();

    render(
      <CourseCard
        course={course()}
        locale="pt-br"
        progress={{}}
        ready
        saved
        onToggleSaved={(c) => calls.push(c.id)}
      />,
    );
    const savedToggle = screen.getByRole("button", { name: "Salvo Caro-Kann" });
    assert.equal(savedToggle.getAttribute("aria-pressed"), "true");
    assert.ok(savedToggle.textContent?.includes("Salvo"));
    // The filled bookmark marks the saved state visually.
    assert.equal(savedToggle.querySelector("svg")?.getAttribute("fill"), "currentColor");
  } finally {
    cleanup();
  }
});

test("SIG-1684: courseFactRows default keeps zero rows (course page unchanged); hideZero drops numeric zeros", () => {
  const stats = { trainable: 3, informational: 0, priority: 0, quickstart: 1, averageDepth: 0, instructionWords: 1200 };
  assert.deepEqual(courseFactRows(stats, "en"), [
    ["Trainable", "3"],
    ["Informational", "0"],
    ["Priority", "0"],
    ["Quickstart", "1"],
    ["Average student moves per trainable line", "0.0"],
    ["Words of instruction", "1,200"],
  ]);
  // Filtered on the numeric value, not the formatted string ("0.0" is dropped too).
  assert.deepEqual(courseFactRows(stats, "en", { hideZero: true }), [
    ["Trainable", "3"],
    ["Quickstart", "1"],
    ["Words of instruction", "1,200"],
  ]);
  // A depth that displays as "0.0" is hidden as well (filter at display precision).
  assert.deepEqual(
    courseFactRows({ ...stats, averageDepth: 0.04 }, "en", { hideZero: true }).map(([label]) => label),
    ["Trainable", "Quickstart", "Words of instruction"],
  );
});
