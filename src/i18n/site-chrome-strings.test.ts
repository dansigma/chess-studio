import assert from "node:assert/strict";
import test from "node:test";
import { assertStringTablesAligned } from "../test-utils/i18n.ts";
import { SITE_CHROME_STRING_KEYS, TABLES, tSiteChrome } from "./site-chrome-strings.ts";

test("site chrome string tables are aligned across locales", () => {
  assertStringTablesAligned(TABLES.en, TABLES["pt-br"]);
});

test("every site chrome string key renders non-empty in both locales", () => {
  const keys = new Set<string>(SITE_CHROME_STRING_KEYS);
  assert.equal(keys.size, SITE_CHROME_STRING_KEYS.length, "site chrome string keys must be unique");
  for (const key of SITE_CHROME_STRING_KEYS) {
    assert.ok(tSiteChrome("en", key).length > 0, `en:${key} must not be empty`);
    assert.ok(tSiteChrome("pt-br", key).length > 0, `pt-br:${key} must not be empty`);
  }
});

test("SIG-1731: pt-BR site chrome strings never call the feature puzzle/problema", () => {
  for (const [key, value] of Object.entries(TABLES["pt-br"])) {
    assert.doesNotMatch(value, /puzzle|problema/i, `pt-br:${key} must not contain puzzle/problema`);
  }
});

test("site header settings label renders in both locales", () => {
  assert.equal(tSiteChrome("en", "site.header.settings"), "Settings");
  assert.equal(tSiteChrome("pt-br", "site.header.settings"), "Configurações");
});

test("SIG-1744/SIG-1772: landing copy renders in both locales", () => {
  assert.equal(tSiteChrome("pt-br", "site.landing.heroPill"), "ACESSO ANTECIPADO · 100% NO NAVEGADOR");
  assert.equal(tSiteChrome("en", "site.landing.heroPill"), "EARLY ACCESS · 100% IN YOUR BROWSER");
  assert.equal(tSiteChrome("pt-br", "site.landing.heroTitle"), "Seu laboratório");
  assert.equal(tSiteChrome("en", "site.landing.heroTitle"), "Your personal");
  assert.equal(tSiteChrome("pt-br", "site.landing.heroTitleAccent"), "de xadrez.");
  assert.equal(tSiteChrome("en", "site.landing.heroTitleAccent"), "chess lab.");
  assert.equal(tSiteChrome("pt-br", "site.landing.openStudio"), "Abrir o Studio");
  assert.equal(tSiteChrome("en", "site.landing.openStudio"), "Open Studio");
  assert.equal(tSiteChrome("pt-br", "site.landing.viewCourses"), "Ver cursos");
  assert.equal(tSiteChrome("en", "site.landing.viewCourses"), "Browse courses");
  // SIG-1783: contextual CTAs, eval chip, signed-in account copy, language toggle.
  assert.equal(tSiteChrome("pt-br", "site.landing.reviewCta"), "Revisar uma partida agora");
  assert.equal(tSiteChrome("en", "site.landing.reviewCta"), "Review a game now");
  assert.equal(tSiteChrome("pt-br", "site.landing.liveCta"), "Ver torneios ao vivo");
  assert.equal(tSiteChrome("en", "site.landing.liveCta"), "Watch live tournaments");
  assert.equal(tSiteChrome("pt-br", "site.landing.liveChipEval"), "Barra de avaliação");
  assert.equal(tSiteChrome("en", "site.landing.liveChipEval"), "Eval bars");
  assert.equal(tSiteChrome("pt-br", "site.landing.accountSignedInTitle"), "Sua conta já está conectada");
  assert.equal(tSiteChrome("en", "site.landing.accountSignedInTitle"), "Your account is connected");
  assert.equal(
    tSiteChrome("pt-br", "site.landing.accountSignedInBody"),
    "Seu progresso, tabuleiros e revisões ficam salvos e sincronizados em todos os dispositivos.",
  );
  assert.equal(
    tSiteChrome("en", "site.landing.accountSignedInBody"),
    "Your progress, boards and reviews stay saved and synced across your devices.",
  );
  assert.equal(tSiteChrome("pt-br", "site.landing.accountContinueCta"), "Continuar no Studio");
  assert.equal(tSiteChrome("en", "site.landing.accountContinueCta"), "Continue in the Studio");
  assert.equal(tSiteChrome("pt-br", "site.header.languageToggleToEn"), "Mudar idioma para inglês");
  assert.equal(tSiteChrome("en", "site.header.languageToggleToEn"), "Switch language to English");
  assert.equal(tSiteChrome("pt-br", "site.header.languageToggleToPt"), "Mudar idioma para português");
  assert.equal(tSiteChrome("en", "site.header.languageToggleToPt"), "Switch language to Portuguese");
  assert.equal(
    tSiteChrome("pt-br", "site.landing.heroFreeNote"),
    "Acesso grátis · Direto no navegador, sem instalar nada",
  );
  assert.equal(tSiteChrome("en", "site.landing.heroFreeNote"), "Free access · Runs directly in your browser, nothing to install");
  // The human-move engine is "Pinokio" in user-facing text (never "Maia").
  assert.match(tSiteChrome("pt-br", "site.landing.heroImageAlt"), /Pinokio/);
  assert.match(tSiteChrome("en", "site.landing.heroImageAlt"), /Pinokio/);
  // Base Xadrez Digital & Pergunte ao Mestre (interpolated {millions}).
  assert.equal(tSiteChrome("pt-br", "site.landing.databaseEyebrow"), "BASE XADREZ DIGITAL");
  assert.equal(tSiteChrome("en", "site.landing.databaseEyebrow"), "XADREZ DIGITAL DATABASE");
  assert.equal(
    tSiteChrome("pt-br", "site.landing.databaseTitle", { millions: 11 }),
    "Monte seu repertório com 11 milhões de partidas reais.",
  );
  assert.equal(
    tSiteChrome("en", "site.landing.databaseTitle", { millions: 11 }),
    "Build your repertoire on 11 million real games.",
  );
  assert.match(tSiteChrome("pt-br", "site.landing.databaseBody"), /explorador de aberturas/);
  assert.match(tSiteChrome("en", "site.landing.databaseBody"), /opening explorer/);
  assert.equal(tSiteChrome("pt-br", "site.landing.databaseChipBook"), "Livro de aberturas");
  assert.equal(tSiteChrome("en", "site.landing.databaseChipBook"), "Opening book");
  assert.equal(tSiteChrome("pt-br", "site.landing.databaseChipGames"), "Base de partidas");
  assert.equal(tSiteChrome("en", "site.landing.databaseChipGames"), "Games database");
  assert.equal(tSiteChrome("pt-br", "site.landing.databaseChipRepertoire"), "Repertório");
  assert.equal(tSiteChrome("en", "site.landing.databaseChipRepertoire"), "Repertoire");
  assert.equal(tSiteChrome("pt-br", "site.landing.databaseChipAskMaster"), "Pergunte ao Mestre");
  assert.equal(tSiteChrome("en", "site.landing.databaseChipAskMaster"), "Ask the Master");
  assert.equal(tSiteChrome("pt-br", "site.landing.databaseCta"), "Explorar aberturas");
  assert.equal(tSiteChrome("en", "site.landing.databaseCta"), "Explore openings");
  assert.equal(tSiteChrome("pt-br", "site.landing.databaseBookTitle"), "Livro de aberturas");
  assert.equal(tSiteChrome("en", "site.landing.databaseBookTitle"), "Opening Book");
  assert.match(tSiteChrome("pt-br", "site.landing.databaseBookImageAlt", { millions: 11 }), /mais de 11 milhões/);
  assert.match(tSiteChrome("en", "site.landing.databaseBookImageAlt", { millions: 11 }), /more than 11 million/);
  assert.equal(tSiteChrome("pt-br", "site.landing.databaseGamesTitle"), "Base de partidas e repertório");
  assert.equal(tSiteChrome("en", "site.landing.databaseGamesTitle"), "Game Database & Repertoire");
  assert.match(tSiteChrome("pt-br", "site.landing.databaseGamesBody"), /Pergunte ao Mestre/);
  assert.match(tSiteChrome("en", "site.landing.databaseGamesBody"), /Ask the Master/);
  assert.match(tSiteChrome("pt-br", "site.landing.databaseGamesImageAlt"), /Carlsen/);
  assert.match(tSiteChrome("en", "site.landing.databaseGamesImageAlt"), /Carlsen/);
});

test("SIG-1744: page-title strings mirror the server metadata in both locales", () => {
  assert.equal(
    tSiteChrome("pt-br", "site.title.home", { name: "Xadrez Digital" }),
    "Xadrez Digital – Revisão de Partidas, Stockfish e Exercícios",
  );
  assert.equal(
    tSiteChrome("en", "site.title.home", { name: "Xadrez Digital" }),
    "Xadrez Digital – Chess Game Review, Stockfish & Puzzles",
  );
  assert.equal(tSiteChrome("pt-br", "site.title.courses"), "Cursos");
  assert.equal(tSiteChrome("en", "site.title.courses"), "Courses");
  assert.equal(tSiteChrome("pt-br", "site.title.puzzles"), "Exercícios");
  assert.equal(tSiteChrome("en", "site.title.puzzles"), "Puzzles");
  assert.equal(tSiteChrome("pt-br", "site.title.login"), "Entrar");
  assert.equal(tSiteChrome("en", "site.title.login"), "Sign in");
  assert.equal(tSiteChrome("pt-br", "site.title.terms"), "Termos de Uso");
  assert.equal(tSiteChrome("en", "site.title.terms"), "Terms of Use");
  assert.equal(tSiteChrome("pt-br", "site.title.privacy"), "Política de Privacidade");
  assert.equal(tSiteChrome("en", "site.title.privacy"), "Privacy Policy");
});

test("site chrome interpolated strings render whole sentences with vars", () => {
  assert.equal(
    tSiteChrome("en", "site.account.waitingToSync.other", { count: 3 }),
    "3 boards waiting to sync",
  );
  assert.equal(
    tSiteChrome("pt-br", "site.account.waitingToSync.other", { count: 3 }),
    "3 tabuleiros aguardando sincronização",
  );
  assert.equal(
    tSiteChrome("en", "site.header.reviewCountAria", { count: 2 }),
    "2 courses waiting for review",
  );
  assert.equal(
    tSiteChrome("pt-br", "site.dueReviews.one", { count: 1 }),
    "1 revisão pendente",
  );
});
