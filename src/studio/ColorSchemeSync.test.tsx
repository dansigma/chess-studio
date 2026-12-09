import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { setupDom, teardownDom } from "../test-utils/dom.ts";
import { act, cleanup, render } from "@testing-library/react";
import { ColorSchemeSync } from "./ColorSchemeSync.tsx";
import { LocaleSync } from "../i18n/LocaleSync.tsx";
import { DEFAULT_PREFERENCES, SETTINGS_KEY, usePreferencesStore } from "../store/preferences-store.ts";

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
