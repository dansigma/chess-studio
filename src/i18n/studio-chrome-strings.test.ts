import assert from "node:assert/strict";
import test from "node:test";
import { assertStringTablesAligned } from "../test-utils/i18n.ts";
import { STUDIO_CHROME_STRING_KEYS, TABLES, tStudioChrome } from "./studio-chrome-strings.ts";

test("studio chrome string tables are aligned across locales", () => {
  assertStringTablesAligned(TABLES.en, TABLES["pt-br"]);
});

test("SIG-1731: pt-BR studio chrome strings never call the puzzles feature puzzle/problema", () => {
  for (const [key, value] of Object.entries(TABLES["pt-br"])) {
    assert.doesNotMatch(value, /puzzle|problema/i, `pt-br:${key} must not contain puzzle/problema`);
  }
});

test("every studio chrome string key renders non-empty in both locales", () => {
  const keys = new Set<string>(STUDIO_CHROME_STRING_KEYS);
  assert.equal(keys.size, STUDIO_CHROME_STRING_KEYS.length, "studio chrome string keys must be unique");
  for (const key of STUDIO_CHROME_STRING_KEYS) {
    assert.ok(tStudioChrome("en", key).length > 0, `en:${key} must not be empty`);
    assert.ok(tStudioChrome("pt-br", key).length > 0, `pt-br:${key} must not be empty`);
  }
});

test("my games activity title is translated", () => {
  assert.equal(tStudioChrome("en", "chrome.activity.mygames"), "My Games");
  const ptBr = tStudioChrome("pt-br", "chrome.activity.mygames");
  assert.ok(ptBr.length > 0, "pt-br:chrome.activity.mygames must not be empty");
  assert.notEqual(ptBr, tStudioChrome("en", "chrome.activity.mygames"));
});

test("studio chrome interpolated strings render whole sentences with vars", () => {
  assert.equal(
    tStudioChrome("pt-br", "chrome.menu.aboutSite", { site: "Chess Studio" }),
    "Sobre Chess Studio",
  );
});

test("SIG-1752: clipboard source name and dock aria/announcement strings localize", () => {
  assert.equal(tStudioChrome("en", "chrome.file.clipboardSource"), "Clipboard");
  assert.equal(tStudioChrome("pt-br", "chrome.file.clipboardSource"), "Área de transferência");
  assert.equal(tStudioChrome("en", "chrome.dock.closeTab", { title: "Engine" }), "Close tab Engine");
  assert.equal(tStudioChrome("pt-br", "chrome.dock.closeTab", { title: "Engine" }), "Fechar a aba Engine");
  assert.equal(tStudioChrome("en", "chrome.dock.closeTabPlain"), "Close tab");
  assert.equal(tStudioChrome("pt-br", "chrome.dock.closeTabPlain"), "Fechar aba");
  assert.equal(tStudioChrome("en", "chrome.dock.panelOpened", { title: "Engine" }), "Engine opened");
  assert.equal(tStudioChrome("pt-br", "chrome.dock.panelOpened", { title: "Engine" }), "Painel aberto: Engine");
  assert.equal(tStudioChrome("en", "chrome.dock.panelClosed", { title: "Engine" }), "Engine closed");
  assert.equal(tStudioChrome("pt-br", "chrome.dock.panelClosed", { title: "Engine" }), "Painel fechado: Engine");
});

test("dialog hint 'Esc to close' is translated", () => {
  assert.equal(tStudioChrome("en", "chrome.dialog.toClose"), "to close");
  assert.equal(tStudioChrome("pt-br", "chrome.dialog.toClose"), "para fechar");
});

test("board menu gesture copy clarifies right-click outside squares vs long-press", () => {
  const en = tStudioChrome("en", "chrome.shortcuts.gesture.boardMenu");
  const pt = tStudioChrome("pt-br", "chrome.shortcuts.gesture.boardMenu");
  assert.match(en, /outside the squares/i);
  assert.match(en, /long-press/i);
  assert.match(pt, /fora das casas/i);
  assert.match(pt, /toque longo/i);
});
