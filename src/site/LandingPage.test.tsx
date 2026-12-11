// SIG-1772: the landing at `/` is the always-dark shell + hero from the
// SIG-1770 mockup — mono pill, two-line headline, one primary Studio CTA,
// one secondary courses link, the Studio screenshot, and the shared
// footer. The old features grid and published-courses block are gone.
// SIG-1773: below the hero — review (Pinokio as its own list item, never
// "Maia"), live broadcasts (no win chances until SIG-1777), puzzles
// ("Exercícios"), account benefits and the trust strip. Courses stay out
// until SIG-1774. SIG-1775: the early-access FAQ (native details) and the
// final CTA after the trust strip. SIG-1744: copy follows the
// preferences-store locale (pt-BR by default).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { setupDom, teardownDom } from "../test-utils/dom.ts";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LandingPage } from "./LandingPage.tsx";
import { TABLES } from "@/src/i18n/site-chrome-strings.ts";
import { LEGAL_COMPANY } from "@/src/lib/legal/config.ts";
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
    // SIG-1775: "Abrir o Studio" is hero + final CTA (two links, one href).
    const studioLinks = screen.getAllByRole("link", { name: "Abrir o Studio" });
    assert.equal(studioLinks.length, 2, "hero + final CTA");
    for (const link of studioLinks) {
      assert.equal(link.getAttribute("href"), "/studio");
    }
    assert.equal(screen.getByRole("link", { name: "Ver cursos" }).getAttribute("href"), "/courses");
    // SIG-1775: the early-access note repeats under the final CTA.
    assert.equal(
      screen.getAllByText("Grátis durante o acesso antecipado · sem cartão de crédito").length,
      2,
      "hero + final CTA notes",
    );
    // SIG-1772: no third hero action and no old features grid / courses.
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
    // SIG-1783: contextual review CTA (not "Abrir o Studio", kept hero+final).
    assert.equal(screen.getByRole("link", { name: "Revisar uma partida" }).getAttribute("href"), "/studio");
    assert.doesNotMatch(container.textContent ?? "", /Maia/);
    // Broadcasts: up to 6 boards, eval bars, standings, open in Studio —
    // and no win-chances claim (SIG-1777 has not shipped).
    const liveSection = screen.getByRole("heading", { name: "Acompanhe os grandes torneios ao vivo." }).closest("section");
    assert.ok(liveSection, "live section renders");
    assert.match(liveSection.textContent ?? "", /Até 6 tabuleiros/);
    assert.match(liveSection.textContent ?? "", /Classificação/);
    // SIG-1783: informational eval chip + contextual live CTA to the live view.
    assert.match(liveSection.textContent ?? "", /Barra de avaliação/);
    assert.equal(screen.queryByText("Abrir no Studio"), null);
    assert.equal(screen.getByRole("link", { name: "Ver torneios ao vivo" }).getAttribute("href"), "/studio?view=live");
    assert.match(liveSection.textContent ?? "", /transmissões do Lichess/);
    assert.doesNotMatch(liveSection.textContent ?? "", /chance|vitória|empate/i);
    // Puzzles ("Exercícios") with its CTA to /puzzles.
    assert.ok(screen.getByRole("heading", { name: "Treine seu olho tático todos os dias." }));
    assert.equal(screen.getByRole("link", { name: "Treinar exercícios" }).getAttribute("href"), "/puzzles");
    // SIG-1786: Base Xadrez Digital (11M+ games) & Pergunte ao Mestre.
    assert.ok(screen.getByRole("heading", { name: "Explore mais de 11 milhões de partidas." }));
    assert.ok(screen.getByText("Repertório"));
    assert.ok(screen.getAllByText(/Pergunte ao Mestre/).length >= 2);
    assert.ok(screen.getAllByText("Livro de aberturas").length >= 2);
    assert.ok(screen.getAllByText("Base de partidas").length >= 2);
    assert.equal(screen.getByRole("link", { name: "Explorar aberturas" }).getAttribute("href"), "/studio");
    assert.doesNotMatch(container.textContent ?? "", /Maia/);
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
    // SIG-1775: FAQ (native details, real SSR text) after the trust strip.
    assert.ok(screen.getByRole("heading", { name: "Perguntas frequentes" }));
    const faqItems = [...container.querySelectorAll("details.landing-faq-item")];
    assert.equal(faqItems.length, 5);
    assert.deepEqual(
      faqItems.map((item) => item.querySelector("summary")?.textContent?.trim()),
      [
        "É grátis?",
        "O que acontece quando o acesso antecipado terminar?",
        "O que acontece com a minha conta e meu progresso?",
        "Preciso criar uma conta?",
        "Quem faz o Xadrez Digital?",
      ],
    );
    for (const item of faqItems) {
      assert.equal(item.hasAttribute("open"), false, "FAQ starts collapsed (native details, closed)");
    }
    assert.match(container.textContent ?? "", /Grátis durante o acesso antecipado — sem cartão de crédito/);
    assert.match(container.textContent ?? "", /revisão de partidas ilimitada e análise com engine ilimitada/);
    assert.match(container.textContent ?? "", /bases de dados atualizadas semanalmente/);
    assert.match(container.textContent ?? "", /anunciado antes por e-mail/);
    assert.match(container.textContent ?? "", /sua conta, seus tabuleiros e seu progresso são mantidos/);
    assert.match(container.textContent ?? "", /funciona como visitante, direto no navegador/);
    // "Who makes the site" interpolates LEGAL_COMPANY — nothing invented.
    assert.match(container.textContent ?? "", new RegExp(LEGAL_COMPANY.company.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.match(container.textContent ?? "", new RegExp(LEGAL_COMPANY.contact.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    // SIG-1782: the contact in the "who" answer is a mailto link.
    assert.equal(
      screen.getByRole("link", { name: LEGAL_COMPANY.contact }).getAttribute("href"),
      `mailto:${LEGAL_COMPANY.contact}`,
    );
    // Final CTA: heading + repeated primary action (asserted above).
    assert.ok(screen.getByRole("heading", { name: "Pronto para revisar a próxima partida?" }));
    // Section images: responsive lazy pictures with explicit boxes.
    const liveImg = container.querySelector<HTMLImageElement>(".landing-live-window img");
    assert.ok(liveImg, "live screenshot renders");
    assert.equal(liveImg.getAttribute("width"), "1872");
    assert.equal(liveImg.getAttribute("height"), "1036");
    assert.equal(liveImg.getAttribute("loading"), "lazy");
    assert.match(liveImg.alt, /Campeonato Brasileiro/);
    // SIG-1784: alt matches the window (3 boards, clocks, eval bars) — no games list.
    assert.match(liveImg.alt, /relógios e barras de avaliação/);
    assert.doesNotMatch(liveImg.alt, /lista de partidas/);
    const liveSources = [...container.querySelectorAll(".landing-live-window picture source")];
    assert.deepEqual(
      liveSources.map((s) => s.getAttribute("type")),
      ["image/avif", "image/webp", "image/avif", "image/webp"],
    );
    // Mobile art-direction sources first, then the desktop sources.
    for (const source of liveSources.slice(0, 2)) {
      assert.equal(source.getAttribute("media"), "(max-width: 760px)");
      assert.match(source.getAttribute("srcset") ?? "", /live-mobile-w440/);
      assert.equal(source.getAttribute("sizes"), "(max-width: 480px) calc(100vw - 40px), 440px");
      assert.equal(source.getAttribute("width"), "440");
      assert.equal(source.getAttribute("height"), "506");
    }
    for (const source of liveSources.slice(2)) {
      assert.equal(source.getAttribute("media"), null);
      assert.match(source.getAttribute("srcset") ?? "", /live-w1872/);
      assert.equal(source.getAttribute("sizes"), "(max-width: 1180px) 140vw, 1570px");
    }
    const puzzleImg = container.querySelector<HTMLImageElement>(".landing-puzzle-window img");
    assert.ok(puzzleImg, "puzzle screenshot renders");
    assert.equal(puzzleImg.getAttribute("width"), "1280");
    assert.equal(puzzleImg.getAttribute("height"), "885");
    assert.equal(puzzleImg.getAttribute("loading"), "lazy");
    assert.match(puzzleImg.alt, /mate em dois/);
    // Database screenshots: real Livro de Aberturas + Base de Partidas panels.
    const dbImgs = [...container.querySelectorAll<HTMLImageElement>(".landing-database-window img")];
    assert.equal(dbImgs.length, 2, "two database panel screenshots render");
    for (const dbImg of dbImgs) {
      assert.equal(dbImg.getAttribute("width"), "694");
      assert.equal(dbImg.getAttribute("height"), "531");
      assert.equal(dbImg.getAttribute("loading"), "lazy");
      assert.equal(dbImg.getAttribute("decoding"), "async");
    }
    assert.match(dbImgs[0]!.alt, /Livro de Aberturas/);
    assert.match(dbImgs[1]!.alt, /Base de Partidas/);
    const dbSources = [...container.querySelectorAll(".landing-database-window picture source")];
    assert.deepEqual(
      dbSources.map((s) => s.getAttribute("type")),
      ["image/avif", "image/webp", "image/avif", "image/webp"],
    );
    assert.match(dbSources[0]!.getAttribute("srcset") ?? "", /database-book-w694/);
    assert.match(dbSources[2]!.getAttribute("srcset") ?? "", /database-games-w694/);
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
      ["image/avif", "image/webp", "image/avif", "image/webp"],
    );
    // SIG-1784: mobile art-direction sources first, then the desktop sources.
    for (const source of sources.slice(0, 2)) {
      assert.equal(source.getAttribute("media"), "(max-width: 760px)");
      assert.match(source.getAttribute("srcset") ?? "", /studio-mobile-w740/);
      assert.equal(source.getAttribute("sizes"), "calc(100vw - 40px)");
      assert.equal(source.getAttribute("width"), "740");
      assert.equal(source.getAttribute("height"), "990");
    }
    for (const source of sources.slice(2)) {
      assert.equal(source.getAttribute("media"), null);
      assert.match(source.getAttribute("srcset") ?? "", /studio-w1872/);
      assert.equal(source.getAttribute("sizes"), "(max-width: 1180px) calc(100vw - 40px), 1120px");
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
    const liveLinks = screen.getAllByRole("link").filter((a) => a.getAttribute("href") === "/studio?view=live");
    const puzzleLinks = screen.getAllByRole("link").filter((a) => a.getAttribute("href") === "/puzzles");
    const courseLinks = screen.getAllByRole("link").filter((a) => a.getAttribute("href") === "/courses");
    // Hero CTA + final CTA (SIG-1775) + review CTA (SIG-1783) + database CTA
    // (SIG-1786) + shared footer for Studio; live CTA (SIG-1783) separately;
    // puzzles benefit CTA (SIG-1773) + shared footer for Puzzles.
    assert.equal(studioLinks.length, 5);
    assert.equal(liveLinks.length, 1);
    assert.equal(puzzleLinks.length, 2);
    assert.equal(courseLinks.length, 2);
    for (const link of [...studioLinks, ...liveLinks, ...puzzleLinks]) {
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
    // SIG-1775: two "Abrir o Studio" links — hero first, final CTA second.
    const studioLinks = screen.getAllByRole("link", { name: "Abrir o Studio" });
    assert.equal(studioLinks.length, 2);
    fireEvent.click(studioLinks[0]!);
    fireEvent.click(screen.getByRole("link", { name: "Ver cursos" }));
    // SIG-1785: benefit review/live CTAs fire their own allow-listed ids.
    fireEvent.click(screen.getByRole("link", { name: "Revisar uma partida" }));
    fireEvent.click(screen.getByRole("link", { name: "Ver torneios ao vivo" }));
    // SIG-1773: the new benefit/account CTAs fire their own allow-listed ids.
    fireEvent.click(screen.getByRole("link", { name: "Treinar exercícios" }));
    // SIG-1786: the database benefit CTA fires benefit_database.
    fireEvent.click(screen.getByRole("link", { name: "Explorar aberturas" }));
    fireEvent.click(screen.getByRole("link", { name: "Criar conta grátis" }));
    // SIG-1775: the final CTA fires its own allow-listed id.
    fireEvent.click(studioLinks[1]!);
    const events = sent.map((s) => JSON.parse(s.body) as Record<string, unknown>);
    assert.ok(sent.every((s) => s.url === "/api/events"));
    assert.deepEqual(
      events.map((e) => [e.event, e.cta ?? ""]),
      [
        ["landing_view", ""],
        ["cta_click", "hero_open_studio"],
        ["cta_click", "hero_courses"],
        ["cta_click", "benefit_review"],
        ["cta_click", "benefit_live"],
        ["cta_click", "benefit_puzzles"],
        ["cta_click", "benefit_database"],
        ["cta_click", "account_signup"],
        ["cta_click", "final_open_studio"],
      ],
    );
    assert.ok(events.every((e) => typeof e.path === "string" && e.path.startsWith("/")));
  } finally {
    Object.defineProperty(navigator, "sendBeacon", { configurable: true, value: original });
    Object.defineProperty(window, "location", { configurable: true, value: originalLocation });
    cleanup();
  }
});

// SIG-1785: opening a FAQ fires faq_open once (deduplicated per FAQ per
// load — collapse + reopen does not refire); closing fires nothing.
test("SIG-1785: fires faq_open once per FAQ on first open only", () => {
  const sent: Array<{ url: string; body: string }> = [];
  const original = navigator.sendBeacon;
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
    const { container } = render(<LandingPage />);
    const items = container.querySelectorAll("details.landing-faq-item");
    assert.equal(items.length, 5);
    const first = items[0] as HTMLDetailsElement;
    // Open the first FAQ and dispatch the native toggle event React sees.
    first.open = true;
    fireEvent(first, new window.Event("toggle", { bubbles: true }));
    // Collapse (no event) then reopen + toggle again: still deduplicated.
    first.open = false;
    fireEvent(first, new window.Event("toggle", { bubbles: true }));
    first.open = true;
    fireEvent(first, new window.Event("toggle", { bubbles: true }));
    // A different FAQ fires its own id.
    const second = items[1] as HTMLDetailsElement;
    second.open = true;
    fireEvent(second, new window.Event("toggle", { bubbles: true }));

    const events = sent.map((s) => JSON.parse(s.body) as Record<string, unknown>);
    assert.deepEqual(
      events.map((e) => [e.event, e.cta ?? ""]),
      [
        ["landing_view", ""],
        ["faq_open", "faq_free"],
        ["faq_open", "faq_after"],
      ],
    );
    assert.ok(events.filter((e) => e.event === "faq_open").every((e) => e.path === "/"));
  } finally {
    Object.defineProperty(navigator, "sendBeacon", { configurable: true, value: original });
    Object.defineProperty(window, "location", { configurable: true, value: originalLocation });
    cleanup();
  }
});

// SIG-1785: the signed-in account CTA fires account_continue_studio.
test("SIG-1785: signed-in account CTA fires account_continue_studio, not account_signup", () => {
  const sent: Array<{ url: string; body: string }> = [];
  const original = navigator.sendBeacon;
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
    act(() => {
      usePreferencesStore.getState().setLocale("pt-br");
      usePreferencesStore.getState().setUser({ id: "u1", email: "ana@example.com" });
    });
    render(<LandingPage />);
    fireEvent.click(screen.getByRole("link", { name: "Continuar no Studio" }));
    const events = sent.map((s) => JSON.parse(s.body) as Record<string, unknown>);
    assert.deepEqual(
      events.map((e) => [e.event, e.cta ?? ""]),
      [
        ["landing_view", ""],
        ["cta_click", "account_continue_studio"],
      ],
    );
  } finally {
    Object.defineProperty(navigator, "sendBeacon", { configurable: true, value: original });
    Object.defineProperty(window, "location", { configurable: true, value: originalLocation });
    act(() => {
      usePreferencesStore.getState().setUser(null);
      usePreferencesStore.getState().setLocale("pt-br");
    });
    cleanup();
  }
});

// SIG-1745: exactly one <main> (the header skip-link target) and heading
// levels that never skip. SIG-1773 adds one h2 per section below the hero
// (the review-card title is a <p>, so no stray h3 appears); SIG-1775 adds
// the FAQ and final-CTA h2s (questions are <summary> text, not headings).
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
    assert.deepEqual(levels, [1, 2, 2, 2, 2, 2, 2, 2, 2]);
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
    // SIG-1775: hero + final CTA, both "Open the Studio" → /studio.
    const studioLinks = screen.getAllByRole("link", { name: "Open the Studio" });
    assert.equal(studioLinks.length, 2);
    for (const link of studioLinks) {
      assert.equal(link.getAttribute("href"), "/studio");
    }
    assert.equal(screen.getByRole("link", { name: "View courses" }).getAttribute("href"), "/courses");
    assert.equal(
      screen.getAllByText("Free during early access · no credit card required").length,
      2,
      "hero + final CTA notes",
    );
    const img = container.querySelector<HTMLImageElement>(".landing-studio-window img");
    assert.ok(img);
    assert.match(img.alt, /Pinokio/);
    // SIG-1784: English live alt matches the window (no games list).
    const liveImgEn = container.querySelector<HTMLImageElement>(".landing-live-window img");
    assert.ok(liveImgEn);
    assert.match(liveImgEn.alt, /clocks and eval bars/);
    assert.doesNotMatch(liveImgEn.alt, /games list/);
    // SIG-1773 sections in English, Pinokio tagline included; never "Maia".
    assert.ok(screen.getByRole("heading", { name: "Review all your games, with no limits." }));
    assert.ok(screen.getByText("Pinokio — The engine that wants to be human."));
    assert.ok(screen.getByRole("heading", { name: "Follow the biggest tournaments live." }));
    assert.equal(screen.getByRole("link", { name: "Review a game" }).getAttribute("href"), "/studio");
    assert.equal(screen.getByRole("link", { name: "Watch live tournaments" }).getAttribute("href"), "/studio?view=live");
    assert.ok(screen.getByText("Eval bars"));
    assert.ok(screen.getByRole("heading", { name: "Train your tactical eye every day." }));
    assert.equal(screen.getByRole("link", { name: "Train puzzles" }).getAttribute("href"), "/puzzles");
    // SIG-1786: database section in English.
    assert.ok(screen.getByRole("heading", { name: "Explore more than 11 million games." }));
    assert.ok(screen.getAllByText(/Ask the Master/).length >= 2);
    assert.ok(screen.getAllByText("Opening book").length >= 2);
    assert.ok(screen.getAllByText("Games database").length >= 2);
    assert.equal(screen.getByRole("link", { name: "Explore openings" }).getAttribute("href"), "/studio");
    assert.equal(screen.getByRole("link", { name: "Create a free account" }).getAttribute("href"), "/login?mode=signup");
    assert.ok(screen.getByText("more than 50,000 puzzles"));
    assert.ok(screen.getByText("more than 11 million games"));
    // SIG-1775: FAQ + final CTA follow the locale; LEGAL_COMPANY in English too.
    assert.ok(screen.getByRole("heading", { name: "Frequently asked questions" }));
    assert.ok(screen.getByText("Is it free?"));
    assert.match(container.textContent ?? "", /unlimited game review and unlimited engine analysis/);
    assert.match(container.textContent ?? "", /databases updated weekly/);
    assert.match(container.textContent ?? "", new RegExp(LEGAL_COMPANY.company.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.ok(screen.getByRole("heading", { name: "Ready to review your next game?" }));
    assert.doesNotMatch(container.textContent ?? "", /Maia|Estude xadrez|Revise todas/);
  } finally {
    act(() => {
      usePreferencesStore.getState().setLocale("pt-br");
    });
    cleanup();
  }
});

// SIG-1783: a signed-in visitor (client-side user with e-mail from the
// preferences store) sees the connected-account copy and a Studio CTA
// instead of the signup CTA; guests keep the signup copy/link.
test("SIG-1783: signed-in visitor sees connected account copy and Continue in the Studio", () => {
  try {
    act(() => {
      usePreferencesStore.getState().setLocale("pt-br");
      usePreferencesStore.getState().setUser({ id: "u1", email: "ana@example.com" });
    });
    render(<LandingPage />);
    assert.ok(screen.getByRole("heading", { name: "Sua conta já está conectada" }));
    assert.ok(
      screen.getByText("Seu progresso, tabuleiros e revisões ficam salvos e sincronizados em todos os dispositivos."),
    );
    const continueLink = screen.getByRole("link", { name: "Continuar no Studio" });
    assert.equal(continueLink.getAttribute("href"), "/studio");
    assert.equal(continueLink.getAttribute("data-prefetch"), "false");
    assert.ok(continueLink.className.includes("landing-account-cta"));
    assert.equal(screen.queryByRole("link", { name: "Criar conta grátis" }), null);
    assert.equal(screen.queryByRole("heading", { name: "Por que criar uma conta?" }), null);
  } finally {
    act(() => {
      usePreferencesStore.getState().setUser(null);
      usePreferencesStore.getState().setLocale("pt-br");
    });
    cleanup();
  }
  // Guest again after signing out in the store.
  try {
    render(<LandingPage />);
    assert.ok(screen.getByRole("heading", { name: "Por que criar uma conta?" }));
    assert.equal(
      screen.getByRole("link", { name: "Criar conta grátis" }).getAttribute("href"),
      "/login?mode=signup",
    );
  } finally {
    cleanup();
  }
});

// SIG-1775: the FAQ copy itself (both locales) must never promise the
// whole site free without limit, and must never show a price. Scans the
// string tables directly so a future copy edit cannot slip either in.
test("SIG-1775: FAQ copy has no whole-site free promise and no price, in both locales", () => {
  const forbiddenFree = /para sempre|forever/i;
  const forbiddenPrice = /R\$|US\$|\$\d|\/mês|\/month/i;
  for (const [localeName, table] of Object.entries(TABLES)) {
    const faqEntries = Object.entries(table).filter(([key]) => key.startsWith("site.landing.faq"));
    assert.ok(faqEntries.length >= 10, `${localeName}: FAQ strings present`);
    for (const [key, value] of faqEntries) {
      assert.doesNotMatch(value, forbiddenFree, `${localeName}:${key} must not promise free without limit`);
      assert.doesNotMatch(value, forbiddenPrice, `${localeName}:${key} must not show a price`);
    }
  }
});
