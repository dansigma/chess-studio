// SIG-1713: the pt-BR landing at `/` — server-rendered hero, feature
// links, published-course cards, and legal footer links, all present
// without any client state.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { setupDom, teardownDom } from "../test-utils/dom.ts";
import { cleanup, render, screen } from "@testing-library/react";
import { LandingPage } from "./LandingPage.tsx";
import type { CatalogCourse } from "@/src/courses/types";

function fakeCourse(overrides: Partial<CatalogCourse> = {}): CatalogCourse {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    slug: "aberturas-basicas",
    title: "Aberturas Básicas",
    summary: "<p>Os fundamentos das <strong>aberturas</strong>.</p>",
    theme: "openings",
    color: "white",
    accessTier: "free",
    priceCents: null,
    authorName: "Ada Jogadora",
    level: "beginner",
    eloMin: null,
    eloMax: null,
    language: "pt-br",
    durationMinutes: 90,
    chapterCount: 2,
    moveCount: 12,
    variationIds: ["line-1"],
    variationTitles: { "line-1": "Italiana" },
    ...overrides,
  };
}

before(() => {
  setupDom();
});

after(async () => {
  await teardownDom();
});

test("renders the pt-BR hero with the Studio CTA and courses/puzzles links", () => {
  try {
    render(<LandingPage courses={[]} />);
    const heading = screen.getByRole("heading", { level: 1 });
    assert.match(heading.textContent ?? "", /Analise partidas/);
    assert.equal(screen.getByRole("link", { name: "Abrir o Studio" }).getAttribute("href"), "/studio");
    assert.equal(screen.getByRole("link", { name: "Ver cursos" }).getAttribute("href"), "/courses");
    assert.equal(screen.getByRole("link", { name: "Treinar puzzles" }).getAttribute("href"), "/puzzles");
    assert.equal(screen.getByRole("link", { name: "Privacidade" }).getAttribute("href"), "/privacidade");
    assert.equal(screen.getByRole("link", { name: "Termos" }).getAttribute("href"), "/termos");
    // SIG-1743: the shared footer replaces the landing-only legal pair.
    assert.equal(screen.getByRole("link", { name: "Cursos" }).getAttribute("href"), "/courses");
    assert.equal(screen.getByRole("link", { name: "Exercícios" }).getAttribute("href"), "/puzzles");
    assert.equal(
      screen.getByRole("link", { name: "Contato" }).getAttribute("href"),
      "mailto:contato@xadrez.digital",
    );
  } finally {
    cleanup();
  }
});

test("defers prefetch for Studio/Puzzles links (SIG-1728) but not for Courses links", () => {
  try {
    render(<LandingPage courses={[]} />);
    const studioLinks = screen.getAllByRole("link").filter((a) => a.getAttribute("href") === "/studio");
    const puzzleLinks = screen.getAllByRole("link").filter((a) => a.getAttribute("href") === "/puzzles");
    const courseLinks = screen.getAllByRole("link").filter((a) => a.getAttribute("href") === "/courses");
    // Hero CTA + two feature cards + shared footer for Studio; hero CTA +
    // feature card + shared footer for Puzzles (SIG-1743).
    assert.equal(studioLinks.length, 4);
    assert.equal(puzzleLinks.length, 3);
    assert.ok(courseLinks.length >= 2);
    for (const link of [...studioLinks, ...puzzleLinks]) {
      assert.equal(link.getAttribute("data-prefetch"), "false", `link to ${link.getAttribute("href")}`);
    }
    for (const link of courseLinks) {
      assert.equal(link.getAttribute("data-prefetch"), null, `link to ${link.getAttribute("href")}`);
    }
  } finally {
    cleanup();
  }
});

test("renders a card linking to each published course, from the given data", () => {
  try {
    render(
      <LandingPage
        courses={[
          fakeCourse(),
          fakeCourse({
            id: "22222222-2222-4222-8222-222222222222",
            slug: "taticas-diarias",
            title: "Táticas Diárias",
            theme: "tactics",
            color: "black",
            level: "intermediate",
            coverUrl: "https://images.unsplash.com/photo-1",
            summary: "Garfos, cravadas e mais.",
          }),
        ]}
      />,
    );
    assert.ok(screen.getByRole("heading", { name: "Cursos publicados" }));
    const first = screen.getByRole("link", { name: "Aberturas Básicas" });
    assert.equal(first.getAttribute("href"), "/courses/aberturas-basicas");
    const second = screen.getByRole("link", { name: "Táticas Diárias" });
    assert.equal(second.getAttribute("href"), "/courses/taticas-diarias");
    // Card body: pt-BR author line, plain-text summary, counts, CTA.
    assert.equal(screen.getAllByText(/por Ada Jogadora/).length, 2);
    assert.ok(screen.getByText(/Os fundamentos das aberturas\./));
    assert.equal(screen.getAllByText(/2 capítulos/).length, 2);
    assert.ok(screen.getByRole("link", { name: "Começar Aberturas Básicas" }));
    assert.ok(screen.getByRole("link", { name: "Começar Táticas Diárias" }));
  } finally {
    cleanup();
  }
});

test("omits the course section when there are no published courses", () => {
  try {
    render(<LandingPage courses={[]} />);
    assert.equal(screen.queryByRole("heading", { name: "Cursos publicados" }), null);
    assert.equal(screen.queryByRole("link", { name: /Começar/ }), null);
  } finally {
    cleanup();
  }
});

// SIG-1745: exactly one <main> (the header skip-link target) and heading
// levels that never skip (h1 hero, h2 features/courses, h3 card titles).
test("exposes one main landmark as the skip target with ordered headings", () => {
  try {
    const { container } = render(<LandingPage courses={[fakeCourse()]} />);
    const mains = container.querySelectorAll("main");
    assert.equal(mains.length, 1);
    assert.equal(mains[0]?.getAttribute("id"), "main-content");
    assert.equal(mains[0]?.getAttribute("tabindex"), "-1");
    const levels = [...container.querySelectorAll("h1,h2,h3,h4,h5,h6")].map((el) =>
      Number(el.tagName[1]),
    );
    assert.equal(levels[0], 1);
    for (let i = 1; i < levels.length; i += 1) {
      assert.ok(levels[i]! <= levels[i - 1]! + 1, `h${levels[i - 1]} -> h${levels[i]} skips`);
    }
  } finally {
    cleanup();
  }
});
