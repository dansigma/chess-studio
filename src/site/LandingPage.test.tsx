// SIG-1713: the landing at `/` — hero, feature links, published-course
// cards, and legal footer links. SIG-1744: copy follows the
// preferences-store locale (pt-BR by default), with card strings
// precomputed server-side for both locales.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { setupDom, teardownDom } from "../test-utils/dom.ts";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LandingPage } from "./LandingPage.tsx";
import { landingCourseCardDataById } from "./landing-course-labels.ts";
import { usePreferencesStore } from "@/src/store/preferences-store";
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
  // SIG-1744: the landing follows the preferences-store locale; pin the
  // pt-BR default explicitly so test order cannot leak another locale.
  act(() => {
    usePreferencesStore.getState().setLocale("pt-br");
  });
});

after(async () => {
  await teardownDom();
});

test("renders the pt-BR hero with the Studio CTA and courses/puzzles links", () => {
  try {
    render(<LandingPage courses={[]} cardData={landingCourseCardDataById([])} />);
    const heading = screen.getByRole("heading", { level: 1 });
    assert.match(heading.textContent ?? "", /Analise partidas/);
    assert.equal(screen.getByRole("link", { name: "Abrir o Studio" }).getAttribute("href"), "/studio");
    assert.equal(screen.getByRole("link", { name: "Ver cursos" }).getAttribute("href"), "/courses");
    assert.equal(screen.getByRole("link", { name: "Treinar exercícios" }).getAttribute("href"), "/puzzles");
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
    render(<LandingPage courses={[]} cardData={landingCourseCardDataById([])} />);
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
    const courses = [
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
    ];
    render(<LandingPage courses={courses} cardData={landingCourseCardDataById(courses)} />);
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
    render(<LandingPage courses={[]} cardData={landingCourseCardDataById([])} />);
    assert.equal(screen.queryByRole("heading", { name: "Cursos publicados" }), null);
    assert.equal(screen.queryByRole("link", { name: /Começar/ }), null);
  } finally {
    cleanup();
  }
});

// SIG-1736: mounting fires one cookieless landing_view beacon and clicking
// a hero CTA fires cta_click with its stable id (both to /api/events).
test("SIG-1736: fires landing_view on mount and cta_click for hero CTAs", () => {
  const sent: Array<{ url: string; body: string }> = [];
  const original = navigator.sendBeacon;
  // The reporter only uses transports on http(s) locations (a relative
  // same-origin URL cannot resolve on about:blank); stub a web location
  // for this test (the reporter reads only protocol/pathname from it).
  const originalLocation = window.location;
  Object.defineProperty(window, "location", {
    configurable: true,
    value: {
      protocol: "https:",
      pathname: "/",
      href: "https://xadrez.digital/",
      origin: "https://xadrez.digital",
    },
  });
  Object.defineProperty(navigator, "sendBeacon", {
    configurable: true,
    value: (url: string, data: string) => {
      sent.push({ url, body: String(data) });
      return true;
    },
  });
  try {
    render(<LandingPage courses={[]} cardData={landingCourseCardDataById([])} />);
    fireEvent.click(screen.getByRole("link", { name: "Abrir o Studio" }));
    fireEvent.click(screen.getByRole("link", { name: "Ver cursos" }));
    const events = sent.map((s) => JSON.parse(s.body) as Record<string, unknown>);
    assert.ok(sent.every((s) => s.url === "/api/events"));
    assert.deepEqual(
      events.map((e) => [e.event, e.cta ?? ""]),
      [
        ["landing_view", ""],
        ["cta_click", "hero_open_studio"],
        ["cta_click", "hero_courses"],
      ],
    );
    assert.ok(events.every((e) => typeof e.path === "string" && e.path.startsWith("/")));
  } finally {
    Object.defineProperty(navigator, "sendBeacon", { configurable: true, value: original });
    Object.defineProperty(window, "location", { configurable: true, value: originalLocation });
    cleanup();
  }
});

// SIG-1745: exactly one <main> (the header skip-link target) and heading
// levels that never skip (h1 hero, h2 features/courses, h3 card titles).
test("exposes one main landmark as the skip target with ordered headings", () => {
  try {
    const courses = [fakeCourse()];
    const { container } = render(<LandingPage courses={courses} cardData={landingCourseCardDataById(courses)} />);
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

test("SIG-1744: renders in English when the preferences store locale is en", () => {
  try {
    const courses = [fakeCourse()];
    render(<LandingPage courses={courses} cardData={landingCourseCardDataById(courses)} />);
    act(() => {
      usePreferencesStore.getState().setLocale("en");
    });
    const heading = screen.getByRole("heading", { level: 1 });
    assert.match(heading.textContent ?? "", /Analyze games/);
    assert.equal(screen.queryByText(/Analise partidas/), null);
    assert.equal(screen.getByRole("link", { name: "Open the Studio" }).getAttribute("href"), "/studio");
    assert.equal(screen.getByRole("link", { name: "View courses" }).getAttribute("href"), "/courses");
    assert.equal(screen.getByRole("link", { name: "Train puzzles" }).getAttribute("href"), "/puzzles");
    assert.ok(screen.getByRole("heading", { name: "Published courses" }));
    assert.ok(screen.getByRole("link", { name: "View all courses" }));
    // Feature cards follow the same locale switch.
    assert.ok(screen.getByRole("heading", { name: "Analysis studio with engine" }));
    assert.ok(screen.getByRole("heading", { name: "Opening explorer" }));
    // Course card chrome (author line, CTA) localizes too; the course's
    // own title/summary are content and stay as authored.
    assert.ok(screen.getByText(/by Ada Jogadora/));
    assert.ok(screen.getByRole("link", { name: "Start Aberturas Básicas" }));
  } finally {
    act(() => {
      usePreferencesStore.getState().setLocale("pt-br");
    });
    cleanup();
  }
});
