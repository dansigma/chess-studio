import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_SITE_LOCALE,
  htmlLangFor,
  isSiteLocale,
  LANG_BOOTSTRAP,
  SITE_LOCALES,
} from "./locale.ts";

describe("site locale (SIG-1709: pt-BR default)", () => {
  it("accepts only the known locales, defaulting to pt-br", () => {
    assert.deepEqual([...SITE_LOCALES], ["en", "pt-br"]);
    assert.equal(DEFAULT_SITE_LOCALE, "pt-br");
    assert.equal(isSiteLocale("en"), true);
    assert.equal(isSiteLocale("pt-br"), true);
    assert.equal(isSiteLocale("pt"), false);
    assert.equal(isSiteLocale("klingon"), false);
    assert.equal(isSiteLocale(undefined), false);
  });

  it("maps locales to BCP-47 html lang tags", () => {
    assert.equal(htmlLangFor("en"), "en");
    assert.equal(htmlLangFor("pt-br"), "pt-BR");
  });

  it("bootstraps <html lang> pt-BR by default regardless of navigator.language; a saved locale still wins (SIG-1709)", () => {
    const run = (language: string | undefined, saved: string | null) => {
      const documentElement = { lang: "en" };
      const localStorage = { getItem: () => saved };
      new Function("navigator", "localStorage", "document", LANG_BOOTSTRAP)(
        { language },
        localStorage,
        { documentElement },
      );
      return documentElement.lang;
    };
    // No valid saved locale → pt-BR even for an en-US browser (Googlebot).
    assert.equal(run("pt-BR", null), "pt-BR");
    assert.equal(run("pt-PT", null), "pt-BR");
    assert.equal(run("en-US", null), "pt-BR");
    assert.equal(run(undefined, null), "pt-BR");
    // A saved preference still wins.
    assert.equal(run("pt-BR", JSON.stringify({ locale: "en" })), "en");
    assert.equal(run("en-US", JSON.stringify({ locale: "pt-br" })), "pt-BR");
    // An invalid or locale-less saved value falls back to the pt-BR default.
    assert.equal(run("pt-BR", JSON.stringify({ locale: "klingon" })), "pt-BR");
    assert.equal(run("en-US", JSON.stringify({ locale: "klingon" })), "pt-BR");
    assert.equal(run("pt-BR", JSON.stringify({ moveSound: true })), "pt-BR");
  });
});
