// SIG-1772: the landing at `/` is the always-dark shell + hero from the
// SIG-1770 mockup — mono pill, two-line headline, one primary Studio CTA,
// one secondary courses link, the Studio screenshot, and the shared
// footer. The old features grid and published-courses block are gone.
// SIG-1773: below the hero — review (Pinokio as its own list item, never
// "Maia"), live broadcasts (no win chances until SIG-1777), puzzles
// ("Exercícios"), account benefits and the trust strip. Courses stay out
// until SIG-1774. SIG-1744: copy follows the preferences-store locale
// (pt-BR by default).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { setupDom, teardownDom } from "../test-utils/dom.ts";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LandingPage } from "./LandingPage.tsx";
import { usePreferencesStore } from "@/src/store/preferences-store";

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

test("renders the pt-BR hero: pill, headline, one primary CTA, one secondary link, screenshot", () => {
  try {
    const { container } = render(<LandingPage />);
    assert.ok(screen.getByText("Acesso antecipado · 100% no navegador"));
    const heading = screen.getByRole("heading", { level: 1 });
    assert.match(heading.textContent ?? "", /Estude xadrez/);
    assert.match(heading.textContent ?? "", /a partir das suas partidas\./);
    assert.ok(screen.getByText(/Traga suas partidas do Lichess/));
    assert.equal(screen.getByRole("link", { name: "Abrir o Studio" }).getAttribute("href"), "/studio");
    assert.equal(screen.getByRole("link", { name: "Ver cursos" }).getAttribute("href"), "/courses");
    assert.ok(screen.getByText("Grátis durante o acesso antecipado · sem cartão de crédito"));
    // SIG-1772: no third hero action and no old features grid / courses.
    assert.equal(screen.queryByText(/Explorador de aberturas/), null);
    assert.equal(screen.queryByRole("heading", { name: "Cursos publicados" }), null);
    // SIG-1773: benefit sections below the hero, in mockup order.
    assert.ok(screen.getByRole("heading", { name: "Revise todas as suas partidas, sem limite." }));
    assert.ok(screen.getByText("Lichess e Chess.com"));
    assert.ok(screen.getByText(/Partidas presenciais/));
    assert.ok(screen.getByText(/Momentos-chave/));
    // Pinokio is its own review list item with the approved tagline, and
    // the landing never calls the model "Maia".
    assert.ok(screen.getByText("Pinokio — O motor que quer ser humano."));
    assert.ok(screen.getByText(/chances reais de vitória, empate e derrota/));
    assert.ok(screen.getByText(/Revisão e análise com engine continuam grátis/));
    assert.doesNotMatch(container.textContent ?? "", /Maia/);
    // Broadcasts: up to 6 boards, eval bars, standings, open in Studio —
    // and no win-chances claim (SIG-1777 has not shipped).
    const liveSection = screen.getByRole("heading", { name: "Acompanhe os grandes torneios ao vivo." }).closest("section");
    assert.ok(liveSection, "live section renders");
    assert.match(liveSection.textContent ?? "", /Até 6 tabuleiros/);
    assert.match(liveSection.textContent ?? "", /Classificação/);
    assert.match(liveSection.textContent ?? "", /transmissões do Lichess/);
    assert.doesNotMatch(liveSection.textContent ?? "", /chance|vitória|empate/i);
    // Puzzles ("Exercícios") with its CTA to /puzzles.
    assert.ok(screen.getByRole("heading", { name: "Treine seu olho tático todos os dias." }));
    assert.equal(screen.getByRole("link", { name: "Treinar exercícios" }).getAttribute("href"), "/puzzles");
    // Account benefits + signup CTA.
    assert.ok(screen.getByRole("heading", { name: "Por que criar uma conta?" }));
    assert.ok(screen.getByText("Progresso salvo"));
    assert.ok(screen.getByText("Revisão espaçada"));
    assert.ok(screen.getByText("Em todos os dispositivos"));
    assert.equal(
      screen.getByRole("link", { name: "Criar conta grátis" }).getAttribute("href"),
      "/login?mode=signup",
    );
    // Trust strip: rounded-down real counts (landing-stats.ts) + sources.
    assert.ok(screen.getByText("mais de 50.000 exercícios"));
    assert.ok(screen.getByText("mais de 11 milhões de partidas"));
    assert.match(container.textContent ?? "", /banco aberto do Lichess \(CC0\)/);
    assert.match(container.textContent ?? "", /Base Xadrez Digital/);
    // Section images: responsive lazy pictures with explicit boxes.
    const liveImg = container.querySelector<HTMLImageElement>(".landing-live-window img");
    assert.ok(liveImg, "live screenshot renders");
    assert.equal(liveImg.getAttribute("width"), "1872");
    assert.equal(liveImg.getAttribute("height"), "1036");
    assert.equal(liveImg.getAttribute("loading"), "lazy");
    assert.match(liveImg.alt, /Campeonato Brasileiro/);
    const liveSources = [...container.querySelectorAll(".landing-live-window picture source")];
    assert.deepEqual(
      liveSources.map((s) => s.getAttribute("type")),
      ["image/avif", "image/webp"],
    );
    for (const source of liveSources) {
      assert.match(source.getAttribute("srcset") ?? "", /live-w1872/);
    }
    const puzzleImg = container.querySelector<HTMLImageElement>(".landing-puzzle-window img");
    assert.ok(puzzleImg, "puzzle screenshot renders");
    assert.equal(puzzleImg.getAttribute("width"), "1280");
    assert.equal(puzzleImg.getAttribute("height"), "885");
    assert.equal(puzzleImg.getAttribute("loading"), "lazy");
    assert.match(puzzleImg.alt, /mate em dois/);
    // Hero image: responsive picture, high priority, explicit box (no CLS).
    const img = container.querySelector<HTMLImageElement>(".landing-studio-window img");
    assert.ok(img, "hero screenshot renders");
    assert.match(img.alt, /Pinokio/);
    assert.equal(img.getAttribute("width"), "1872");
    assert.equal(img.getAttribute("height"), "1036");
    assert.equal(img.getAttribute("fetchpriority"), "high");
    const sources = [...container.querySelectorAll(".landing-studio-window picture source")];
    assert.deepEqual(
      sources.map((s) => s.getAttribute("type")),
      ["image/avif", "image/webp"],
    );
    for (const source of sources) {
      assert.match(source.getAttribute("srcset") ?? "", /studio-w1872/);
    }
    // Shared footer links stay (SIG-1743).
    assert.equal(screen.getByRole("link", { name: "Privacidade" }).getAttribute("href"), "/privacidade");
    assert.equal(screen.getByRole("link", { name: "Termos" }).getAttribute("href"), "/termos");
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
    render(<LandingPage />);
    const studioLinks = screen.getAllByRole("link").filter((a) => a.getAttribute("href") === "/studio");
    const puzzleLinks = screen.getAllByRole("link").filter((a) => a.getAttribute("href") === "/puzzles");
    const courseLinks = screen.getAllByRole("link").filter((a) => a.getAttribute("href") === "/courses");
    // Hero CTA + shared footer for Studio; puzzles benefit CTA (SIG-1773)
    // + shared footer for Puzzles.
    assert.equal(studioLinks.length, 2);
    assert.equal(puzzleLinks.length, 2);
    assert.equal(courseLinks.length, 2);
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
    render(<LandingPage />);
    fireEvent.click(screen.getByRole("link", { name: "Abrir o Studio" }));
    fireEvent.click(screen.getByRole("link", { name: "Ver cursos" }));
    // SIG-1773: the new benefit/account CTAs fire their own allow-listed ids.
    fireEvent.click(screen.getByRole("link", { name: "Treinar exercícios" }));
    fireEvent.click(screen.getByRole("link", { name: "Criar conta grátis" }));
    const events = sent.map((s) => JSON.parse(s.body) as Record<string, unknown>);
    assert.ok(sent.every((s) => s.url === "/api/events"));
    assert.deepEqual(
      events.map((e) => [e.event, e.cta ?? ""]),
      [
        ["landing_view", ""],
        ["cta_click", "hero_open_studio"],
        ["cta_click", "hero_courses"],
        ["cta_click", "benefit_puzzles"],
        ["cta_click", "account_signup"],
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
// levels that never skip. SIG-1773 adds one h2 per section below the hero
// (the review-card title is a <p>, so no stray h3 appears).
test("exposes one main landmark as the skip target with ordered headings", () => {
  try {
    const { container } = render(<LandingPage />);
    const mains = container.querySelectorAll("main");
    assert.equal(mains.length, 1);
    assert.equal(mains[0]?.getAttribute("id"), "main-content");
    assert.equal(mains[0]?.getAttribute("tabindex"), "-1");
    const levels = [...container.querySelectorAll("h1,h2,h3,h4,h5,h6")].map((el) =>
      Number(el.tagName[1]),
    );
    assert.deepEqual(levels, [1, 2, 2, 2, 2, 2]);
  } finally {
    cleanup();
  }
});

test("SIG-1744: renders in English when the preferences store locale is en", () => {
  try {
    const { container } = render(<LandingPage />);
    act(() => {
      usePreferencesStore.getState().setLocale("en");
    });
    assert.ok(screen.getByText("Early access · 100% in your browser"));
    const heading = screen.getByRole("heading", { level: 1 });
    assert.match(heading.textContent ?? "", /Study chess/);
    assert.match(heading.textContent ?? "", /from your own games\./);
    assert.equal(screen.queryByText(/Estude xadrez/), null);
    assert.equal(screen.getByRole("link", { name: "Open the Studio" }).getAttribute("href"), "/studio");
    assert.equal(screen.getByRole("link", { name: "View courses" }).getAttribute("href"), "/courses");
    assert.ok(screen.getByText("Free during early access · no credit card required"));
    const img = container.querySelector<HTMLImageElement>(".landing-studio-window img");
    assert.ok(img);
    assert.match(img.alt, /Pinokio/);
    // SIG-1773 sections in English, Pinokio tagline included; never "Maia".
    assert.ok(screen.getByRole("heading", { name: "Review all your games, with no limits." }));
    assert.ok(screen.getByText("Pinokio — The engine that wants to be human."));
    assert.ok(screen.getByRole("heading", { name: "Follow the biggest tournaments live." }));
    assert.ok(screen.getByRole("heading", { name: "Train your tactical eye every day." }));
    assert.equal(screen.getByRole("link", { name: "Train puzzles" }).getAttribute("href"), "/puzzles");
    assert.equal(screen.getByRole("link", { name: "Create a free account" }).getAttribute("href"), "/login?mode=signup");
    assert.ok(screen.getByText("more than 50,000 puzzles"));
    assert.ok(screen.getByText("more than 11 million games"));
    assert.doesNotMatch(container.textContent ?? "", /Maia|Estude xadrez|Revise todas/);
  } finally {
    act(() => {
      usePreferencesStore.getState().setLocale("pt-br");
    });
    cleanup();
  }
});
