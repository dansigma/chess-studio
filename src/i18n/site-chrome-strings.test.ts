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
  assert.equal(tSiteChrome("pt-br", "site.landing.heroPill"), "Acesso antecipado · 100% no navegador");
  assert.equal(tSiteChrome("en", "site.landing.heroPill"), "Early access · 100% in your browser");
  assert.equal(tSiteChrome("pt-br", "site.landing.heroTitle"), "Estude xadrez");
  assert.equal(tSiteChrome("en", "site.landing.heroTitle"), "Study chess");
  assert.equal(tSiteChrome("pt-br", "site.landing.heroTitleAccent"), "a partir das suas partidas.");
  assert.equal(tSiteChrome("en", "site.landing.heroTitleAccent"), "from your own games.");
  assert.equal(tSiteChrome("pt-br", "site.landing.openStudio"), "Abrir o Studio");
  assert.equal(tSiteChrome("en", "site.landing.openStudio"), "Open the Studio");
  assert.equal(tSiteChrome("pt-br", "site.landing.viewCourses"), "Ver cursos");
  assert.equal(tSiteChrome("en", "site.landing.viewCourses"), "View courses");
  // SIG-1783: contextual CTAs, eval chip, signed-in account copy, language toggle.
  assert.equal(tSiteChrome("pt-br", "site.landing.reviewCta"), "Revisar uma partida");
  assert.equal(tSiteChrome("en", "site.landing.reviewCta"), "Review a game");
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
    "Grátis durante o acesso antecipado · sem cartão de crédito",
  );
  assert.equal(tSiteChrome("en", "site.landing.heroFreeNote"), "Free during early access · no credit card required");
  // The human-move engine is "Pinokio" in user-facing text (never "Maia").
  assert.match(tSiteChrome("pt-br", "site.landing.heroImageAlt"), /Pinokio/);
  assert.match(tSiteChrome("en", "site.landing.heroImageAlt"), /Pinokio/);
  // SIG-1786: Base Xadrez Digital & Pergunte ao Mestre (interpolated {millions}).
  assert.equal(tSiteChrome("pt-br", "site.landing.databaseEyebrow"), "Base Xadrez Digital");
  assert.equal(tSiteChrome("en", "site.landing.databaseEyebrow"), "Xadrez Digital Database");
  assert.equal(
    tSiteChrome("pt-br", "site.landing.databaseTitle", { millions: 11 }),
    "Explore mais de 11 milhões de partidas.",
  );
  assert.equal(
    tSiteChrome("en", "site.landing.databaseTitle", { millions: 11 }),
    "Explore more than 11 million games.",
  );
  assert.equal(
    tSiteChrome("pt-br", "site.landing.databaseBody"),
    "Pesquise qualquer abertura na árvore de lances, compare resultados em partidas de torneio e monte seu repertório direto no Studio.",
  );
  assert.equal(
    tSiteChrome("en", "site.landing.databaseBody"),
    "Search any opening in the move tree, compare tournament results and build your repertoire right inside the Studio.",
  );
  assert.equal(tSiteChrome("pt-br", "site.landing.databaseItemExplorerTitle"), "Explorador de aberturas");
  assert.equal(tSiteChrome("en", "site.landing.databaseItemExplorerTitle"), "Opening explorer");
  assert.equal(tSiteChrome("pt-br", "site.landing.databaseItemModelsTitle"), "Partidas modelo de GMs");
  assert.equal(tSiteChrome("en", "site.landing.databaseItemModelsTitle"), "GM model games");
  assert.equal(tSiteChrome("pt-br", "site.landing.databaseItemRepertoireTitle"), "Repertório e preparação");
  assert.equal(tSiteChrome("en", "site.landing.databaseItemRepertoireTitle"), "Repertoire and prep");
  assert.equal(tSiteChrome("pt-br", "site.landing.databaseItemAskMasterTitle"), "Pergunte ao Mestre");
  assert.equal(tSiteChrome("en", "site.landing.databaseItemAskMasterTitle"), "Ask the Master");
  assert.equal(tSiteChrome("pt-br", "site.landing.databaseItemAskMasterBody"), "Tire dúvidas sobre qualquer posição no Studio — planos, lances candidatos e partidas modelo explicados em português (com conta, limite diário).");
  assert.equal(tSiteChrome("en", "site.landing.databaseItemAskMasterBody"), "Ask about any position in the Studio — plans, candidate moves and model games explained clearly (signed-in, daily limit).");
  assert.equal(tSiteChrome("pt-br", "site.landing.databaseCta"), "Explorar aberturas");
  assert.equal(tSiteChrome("en", "site.landing.databaseCta"), "Explore openings");
  assert.equal(tSiteChrome("pt-br", "site.landing.databaseVisualPosition"), "Siciliana · 1.e4 c5 2.Cf3 d6 3.d4");
  assert.equal(tSiteChrome("en", "site.landing.databaseVisualPosition"), "Sicilian · 1.e4 c5 2.Nf3 d6 3.d4");
  assert.equal(tSiteChrome("pt-br", "site.landing.databaseVisualSource"), "Base Xadrez Digital");
  assert.equal(tSiteChrome("en", "site.landing.databaseVisualSource"), "Xadrez Digital Database");
  assert.equal(tSiteChrome("pt-br", "site.landing.databaseVisualMove2"), "3… Cf6");
  assert.equal(tSiteChrome("en", "site.landing.databaseVisualMove2"), "3… Nf6");
  assert.equal(tSiteChrome("pt-br", "site.landing.databaseVisualMove1Count"), "412 mil");
  assert.equal(tSiteChrome("en", "site.landing.databaseVisualMove1Count"), "412k");
  assert.equal(tSiteChrome("pt-br", "site.landing.databaseAskLabel"), "Pergunte ao Mestre");
  assert.equal(tSiteChrome("en", "site.landing.databaseAskLabel"), "Ask the Master");
  assert.equal(tSiteChrome("pt-br", "site.landing.databaseAskQuestion"), "Qual o plano das brancas após 3… cxd4?");
  assert.equal(tSiteChrome("en", "site.landing.databaseAskQuestion"), "What is White's plan after 3… cxd4?");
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
