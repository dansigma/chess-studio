import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { setupDom, teardownDom } from "../test-utils/dom.ts";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LandingPage } from "./LandingPage.tsx";
import { GamePreview } from "./LandingDemo.tsx";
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

test("renders the pt-BR hero: pill, headline, one primary CTA, one secondary link, Sicilian position", () => {
  try {
    const { container } = render(<LandingPage />);
    assert.ok(screen.getByText("ACESSO ANTECIPADO · 100% NO NAVEGADOR"));
    const heading = screen.getByRole("heading", { level: 1 });
    assert.match(heading.textContent ?? "", /Seu laboratório/);
    assert.match(heading.textContent ?? "", /de xadrez\./);
    assert.ok(screen.getByText(/Importe suas partidas do Lichess/));
    // SIG-1775: "Abrir o Studio" is hero + final CTA (two links, one href).
    const studioLinks = screen.getAllByRole("link", { name: "Abrir o Studio" });
    assert.equal(studioLinks.length, 2, "hero + final CTA");
    for (const link of studioLinks) {
      assert.equal(link.getAttribute("href"), "/studio");
    }
    assert.equal(screen.getByRole("link", { name: "Ver cursos" }).getAttribute("href"), "/courses");
    assert.ok(screen.getByText("Acesso grátis · Direto no navegador, sem instalar nada"));
    // SIG-1772: no third hero action and no old features grid / courses.
    assert.equal(screen.queryByRole("heading", { name: "Cursos publicados" }), null);
    // SIG-1773: benefit sections below the hero, in mockup order.
    assert.ok(screen.getByRole("heading", { name: "Entenda por que você venceu ou em que lance a vitória escapou." }));
    assert.ok(screen.getByText("Lichess e Chess.com"));
    assert.ok(screen.getByText(/Partidas presenciais/));
    assert.ok(screen.getByText(/Mapa das viradas/));
    // Pinokio is its own review list item with the approved tagline, and
    // the landing never calls the model "Maia".
    assert.ok(screen.getByText("Pinokio — O motor que joga como gente"));
    assert.ok(screen.getByText(/chances reais de vitória, empate e derrota/));
    assert.ok(screen.getByText(/Análise ilimitada com Stockfish e Pinokio/));
    // SIG-1783: contextual review CTA (not "Abrir o Studio", kept hero+final).
    assert.equal(screen.getByRole("link", { name: "Revisar uma partida agora" }).getAttribute("href"), "/studio");
    assert.doesNotMatch(container.textContent ?? "", /Maia/);
    // Broadcasts: up to 6 boards, eval bars, standings, open in Studio —
    // and no win-chances claim (SIG-1777 has not shipped).
    const liveSection = screen.getByRole("heading", { name: "Veja de perto as partidas das principais mesas." }).closest("section");
    assert.ok(liveSection, "live section renders");
    assert.match(liveSection.textContent ?? "", /Até 6 tabuleiros/);
    assert.match(liveSection.textContent ?? "", /Classificação/);
    // SIG-1783: informational eval chip + contextual live CTA to the live view.
    assert.match(liveSection.textContent ?? "", /Barra de avaliação/);
    assert.equal(screen.queryByText("Abrir no Studio"), null);
    assert.equal(screen.getByRole("link", { name: "Ver torneios ao vivo" }).getAttribute("href"), "/studio?view=live");
    assert.match(liveSection.textContent ?? "", /relógios em tempo real/);
    assert.doesNotMatch(liveSection.textContent ?? "", /chance|vitória|empate/i);
    // Puzzles ("TREINO TÁTICO") with its CTA to /puzzles.
    assert.ok(screen.getByRole("heading", { name: "Treine o olhar para os padrões que decidem suas partidas." }));
    assert.equal(screen.getByRole("link", { name: "Treinar tática" }).getAttribute("href"), "/puzzles");
    // SIG-1786: Base Xadrez Digital (11M+ games) & Pergunte ao Mestre.
    assert.ok(screen.getByRole("heading", { name: "Monte seu repertório com 11 milhões de partidas reais." }));
    assert.ok(screen.getByText("Repertório"));
    assert.ok(screen.getAllByText(/Pergunte ao Mestre/).length >= 2);
    assert.ok(screen.getAllByText("Livro de aberturas").length >= 2);
    assert.ok(screen.getByText("Base de partidas e repertório"));
    assert.equal(screen.getByRole("link", { name: "Explorar aberturas" }).getAttribute("href"), "/studio");
    assert.doesNotMatch(container.textContent ?? "", /Maia/);
    // Account benefits + signup CTA.
    assert.ok(screen.getByRole("heading", { name: "Tudo o que você estuda em um só lugar." }));
    assert.ok(screen.getByText("Biblioteca pessoal"));
    assert.ok(screen.getAllByText("Repetição espaçada").length === 2);
    assert.ok(screen.getByText("Do celular ao computador"));
    assert.equal(
      screen.getByRole("link", { name: "Criar conta grátis" }).getAttribute("href"),
      "/login?mode=signup",
    );
    // Trust strip: rounded-down real counts (landing-stats.ts) + sources.
    assert.ok(screen.getByText("50k+"));
    assert.ok(screen.getByText("11M+"));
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
    assert.doesNotMatch(container.textContent ?? "", /cartão de crédito|plano grat|continuam? grátis|fica grátis/i);
    assert.match(container.textContent ?? "", /explore 11 milhões de partidas reais/);
    assert.match(container.textContent ?? "", /atualizações semanais das bases de dados/);
    assert.match(container.textContent ?? "", /avisar por e-mail/);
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
    assert.ok(screen.getByRole("heading", { name: "Sua próxima vitória começa na revisão da última partida." }));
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
    assert.ok(screen.getByText("Mate em um"));
    assert.ok(screen.getByText("Seus erros viram treino."));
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
    const hero = container.querySelector(".xd-scene img");
    assert.equal(hero?.getAttribute("src"), "/landing/sicilian.webp");
    assert.equal(hero?.getAttribute("fetchpriority"), "high");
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
    fireEvent.click(screen.getByRole("link", { name: "Revisar uma partida agora" }));
    fireEvent.click(screen.getByRole("link", { name: "Ver torneios ao vivo" }));
    // SIG-1773: the new benefit/account CTAs fire their own allow-listed ids.
    fireEvent.click(screen.getByRole("link", { name: "Treinar tática" }));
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
    assert.deepEqual(levels, [1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2]);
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
    assert.ok(screen.getByText("EARLY ACCESS · 100% IN YOUR BROWSER"));
    const heading = screen.getByRole("heading", { level: 1 });
    assert.match(heading.textContent ?? "", /Your personal/);
    assert.match(heading.textContent ?? "", /chess lab\./);
    assert.equal(screen.queryByText(/Seu laboratório/), null);
    // SIG-1775: hero + final CTA, both "Open Studio" → /studio.
    const studioLinks = screen.getAllByRole("link", { name: "Open Studio" });
    assert.equal(studioLinks.length, 2);
    for (const link of studioLinks) {
      assert.equal(link.getAttribute("href"), "/studio");
    }
    assert.equal(screen.getByRole("link", { name: "Browse courses" }).getAttribute("href"), "/courses");
    assert.ok(screen.getByText("Free access · Runs directly in your browser, nothing to install"));
    const img = container.querySelector<HTMLImageElement>(".xd-scene img");
    assert.ok(img);
    assert.match(img.alt, /Pinokio/);
    // SIG-1784: English live alt matches the window (no games list).
    const liveImgEn = container.querySelector<HTMLImageElement>(".landing-live-window img");
    assert.ok(liveImgEn);
    assert.match(liveImgEn.alt, /clocks and eval bars/);
    assert.doesNotMatch(liveImgEn.alt, /games list/);
    // SIG-1773 sections in English, Pinokio tagline included; never "Maia".
    assert.ok(screen.getByRole("heading", { name: "See why you won—and the exact move it slipped away." }));
    assert.ok(screen.getByText("Pinokio — The engine that plays human"));
    assert.ok(screen.getByRole("heading", { name: "Follow major boards from the front row." }));
    assert.equal(screen.getByRole("link", { name: "Review a game now" }).getAttribute("href"), "/studio");
    assert.equal(screen.getByRole("link", { name: "Watch live tournaments" }).getAttribute("href"), "/studio?view=live");
    assert.ok(screen.getByText("Eval bars"));
    assert.ok(screen.getByRole("heading", { name: "Sharpen your eye on the patterns that decide your games." }));
    assert.equal(screen.getByRole("link", { name: "Train tactics" }).getAttribute("href"), "/puzzles");
    // SIG-1786: database section in English.
    assert.ok(screen.getByRole("heading", { name: "Build your repertoire on 11 million real games." }));
    assert.ok(screen.getAllByText(/Ask the Master/).length >= 2);
    assert.ok(screen.getByText("Opening Book"));
    assert.ok(screen.getByText("Game Database & Repertoire"));
    assert.equal(screen.getByRole("link", { name: "Explore openings" }).getAttribute("href"), "/studio");
    assert.equal(screen.getByRole("link", { name: "Create free account" }).getAttribute("href"), "/login?mode=signup");
    assert.ok(screen.getByText("50k+"));
    assert.ok(screen.getByText("11M+"));
    // SIG-1775: FAQ + final CTA follow the locale; LEGAL_COMPANY in English too.
    assert.ok(screen.getByRole("heading", { name: "Frequently asked questions" }));
    assert.ok(screen.getByText("Is it free?"));
    assert.doesNotMatch(container.textContent ?? "", /credit card|free plan|remains? free|stays? free/i);
    assert.match(container.textContent ?? "", /weekly database updates/);
    assert.match(container.textContent ?? "", new RegExp(LEGAL_COMPANY.company.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.ok(screen.getByRole("heading", { name: "Your next win starts with reviewing your last game." }));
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
    assert.equal(screen.queryByRole("heading", { name: "Tudo o que você estuda em um só lugar." }), null);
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
    assert.ok(screen.getByRole("heading", { name: "Tudo o que você estuda em um só lugar." }));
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

test("replays the Sicilian fork and allows retrying and resetting the mate", () => {
  try {
    render(<LandingPage />);
    fireEvent.click(screen.getByText("Testar com uma partida de exemplo"));
    fireEvent.click(screen.getByLabelText("Próximo lance"));
    assert.ok(screen.getByText("Cxe6 · 31 / 31"));
    assert.ok(screen.getByRole("img", { name: /cavalo branco em e6/ }));
    fireEvent.click(screen.getByLabelText("Lance anterior"));
    assert.ok(screen.getByText("e6 · 30 / 31"));
    fireEvent.click(screen.getByLabelText("torre branca em e1"));
    fireEvent.click(screen.getByLabelText("e5"));
    assert.ok(screen.getByText(/Tente de novo/));
    fireEvent.click(screen.getByLabelText("torre branca em e1"));
    fireEvent.click(screen.getByLabelText("e8"));
    assert.ok(screen.getByText(/Xeque-mate/));
    fireEvent.click(screen.getByText("Reiniciar"));
    assert.ok(screen.getByText("Brancas jogam"));
  } finally {
    cleanup();
  }
});

test("lookup cancels pending games on source change, sample selection and unmount", () => {
  const original = globalThis.fetch;
  const signals: AbortSignal[] = [];
  globalThis.fetch = (_, init) => {
    assert.ok(init?.signal);
    signals.push(init.signal);
    return new Promise<Response>(() => {});
  };
  try {
    const { unmount } = render(<GamePreview locale="en" />);
    fireEvent.change(screen.getByLabelText("Username"), { target: { value: "test-player" } });
    const search = () => fireEvent.click(screen.getByText("Preview"));
    search();
    fireEvent.click(screen.getByText("Chess.com"));
    assert.equal(signals[0]?.aborted, true);
    search();
    fireEvent.click(screen.getByText("Try a sample game"));
    assert.equal(signals[1]?.aborted, true);
    assert.ok(screen.getByText("e6 · 30 / 31"));
    search();
    unmount();
    assert.equal(signals[2]?.aborted, true);
  } finally {
    globalThis.fetch = original;
    cleanup();
  }
});

test("lookup distinguishes empty accounts, unsupported games and provider failures", async () => {
  const original = globalThis.fetch;
  try {
    render(<GamePreview locale="en" />);
    fireEvent.change(screen.getByLabelText("Username"), { target: { value: "test-player" } });
    const invalidPosition = '[SetUp "1"]\n[FEN "4k3/8/8/8/8/8/4R3/4K3 w - - 0 1"]\n\n1. Rxe8';
    for (const [response, expected] of [
      [Response.json({ games: [] }), /No public games found/],
      [Response.json({ games: [{ moves: "invalid" }] }), /none could be replayed/],
      [Response.json({ games: [{ pgn: invalidPosition }] }), /none could be replayed/],
      [new Response(null, { status: 400 }), /load games/],
      [new Response(null, { status: 502 }), /load games/],
    ] as const) {
      globalThis.fetch = async () => response;
      await act(async () => { fireEvent.click(screen.getByText("Preview")); });
      assert.match(screen.getByRole("status").textContent ?? "", expected);
    }
  } finally {
    globalThis.fetch = original;
    cleanup();
  }
});
