import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { setupDom, teardownDom } from "../test-utils/dom.ts";
import { act, cleanup, render } from "@testing-library/react";
import { ColorSchemeSync } from "./ColorSchemeSync.tsx";
import { LocaleSync } from "../i18n/LocaleSync.tsx";
import { DEFAULT_PREFERENCES, SETTINGS_KEY, usePreferencesStore } from "../store/preferences-store.ts";
import { pathnameStub } from "../test-utils/stubs/next-navigation.ts";

before(() => setupDom());
after(async () => {
  await teardownDom();
});

beforeEach(() => {
  cleanup();
  window.localStorage.clear();
  usePreferencesStore.setState({
    ...DEFAULT_PREFERENCES,
    user: null,
    hydrated: false,
    localeExplicit: false,
    colorSchemeExplicit: false,
  });
  document.documentElement.lang = "pt-BR";
  document.title = "";
  pathnameStub.current = "/";
  delete document.documentElement.dataset.colorScheme;
  document.documentElement.classList.remove("dark");
});

test("root syncs apply the persisted locale and colour scheme without the Studio store", () => {
  window.localStorage.setItem(SETTINGS_KEY, JSON.stringify({ locale: "en", colorScheme: "light" }));
  render(
    <>
      <ColorSchemeSync />
      <LocaleSync />
    </>,
  );
  assert.equal(document.documentElement.lang, "en");
  assert.equal(document.documentElement.dataset.colorScheme, "light");
  assert.equal(document.documentElement.classList.contains("dark"), false);
});

test("root syncs default to pt-BR/dark with nothing saved", () => {
  render(
    <>
      <ColorSchemeSync />
      <LocaleSync />
    </>,
  );
  assert.equal(document.documentElement.lang, "pt-BR");
  assert.equal(document.documentElement.dataset.colorScheme, "dark");
  assert.equal(document.documentElement.classList.contains("dark"), true);
});

test("auto colour scheme resolves through the media query", () => {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: () => ({ matches: true, media: "(prefers-color-scheme: dark)", addEventListener: () => {}, removeEventListener: () => {} }),
  });
  window.localStorage.setItem(SETTINGS_KEY, JSON.stringify({ colorScheme: "auto" }));
  render(<ColorSchemeSync />);
  assert.equal(document.documentElement.dataset.colorScheme, "dark");
});

test("locale changes in the preferences store re-sync <html lang>", () => {
  render(<LocaleSync />);
  act(() => {
    usePreferencesStore.getState().setLocale("en");
  });
  assert.equal(document.documentElement.lang, "en");
});

test("SIG-1744: LocaleSync localizes document.title for static public pages", () => {
  pathnameStub.current = "/courses";
  window.localStorage.setItem(SETTINGS_KEY, JSON.stringify({ locale: "en" }));
  render(<LocaleSync />);
  assert.equal(document.title, "Courses · Xadrez Digital");
  act(() => {
    usePreferencesStore.getState().setLocale("pt-br");
  });
  assert.equal(document.title, "Cursos · Xadrez Digital");
});

test("SIG-1744: LocaleSync re-applies the title when streamed server metadata overwrites it", async () => {
  pathnameStub.current = "/courses";
  window.localStorage.setItem(SETTINGS_KEY, JSON.stringify({ locale: "en" }));
  render(<LocaleSync />);
  assert.equal(document.title, "Courses · Xadrez Digital");
  // Simulate the late-arriving pt-BR server title (async generateMetadata
  // streams in after hydration on the catalog route).
  document.title = "Cursos · Xadrez Digital";
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(document.title, "Courses · Xadrez Digital");
});

test("SIG-1744: LocaleSync leaves dynamic-page titles to the server metadata", () => {
  pathnameStub.current = "/courses/london-system";
  document.title = "London System · Xadrez Digital";
  render(<LocaleSync />);
  act(() => {
    usePreferencesStore.getState().setLocale("en");
  });
  assert.equal(document.title, "London System · Xadrez Digital");
});
