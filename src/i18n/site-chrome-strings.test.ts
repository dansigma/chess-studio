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

test("SIG-1744: landing copy renders in both locales", () => {
  assert.equal(
    tSiteChrome("pt-br", "site.landing.heroTitle"),
    "Analise partidas, estude aberturas e treine xadrez",
  );
  assert.equal(
    tSiteChrome("en", "site.landing.heroTitle"),
    "Analyze games, study openings and train your chess",
  );
  assert.equal(tSiteChrome("pt-br", "site.landing.openStudio"), "Abrir o Studio");
  assert.equal(tSiteChrome("en", "site.landing.openStudio"), "Open the Studio");
  assert.equal(tSiteChrome("pt-br", "site.landing.publishedCourses"), "Cursos publicados");
  assert.equal(tSiteChrome("en", "site.landing.publishedCourses"), "Published courses");
});

test("SIG-1744: page-title strings mirror the server metadata in both locales", () => {
  assert.equal(
    tSiteChrome("pt-br", "site.title.home", { name: "Xadrez Digital" }),
    "Xadrez Digital – análise de xadrez com engine",
  );
  assert.equal(
    tSiteChrome("en", "site.title.home", { name: "Xadrez Digital" }),
    "Xadrez Digital – chess analysis with engine",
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
