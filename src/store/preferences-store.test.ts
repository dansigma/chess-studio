import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { setupDom, teardownDom } from "../test-utils/dom.ts";
import {
  DEFAULT_PREFERENCES,
  SETTINGS_KEY,
  applyRemoteSettings,
  mergeStoredSettings,
  readStoredPreferences,
  registerRemoteSettingsApplier,
  usePreferencesStore,
} from "./preferences-store.ts";

before(() => setupDom());
after(async () => {
  await teardownDom();
});

beforeEach(() => {
  window.localStorage.clear();
  registerRemoteSettingsApplier(null);
  usePreferencesStore.setState({
    ...DEFAULT_PREFERENCES,
    user: null,
    hydrated: false,
    localeExplicit: false,
    colorSchemeExplicit: false,
  });
});

test("readStoredPreferences defaults to pt-BR/dark with nothing saved", () => {
  assert.deepEqual(readStoredPreferences(), { locale: "pt-br", colorScheme: "dark" });
});

test("readStoredPreferences reads valid saved locale and colour scheme", () => {
  window.localStorage.setItem(SETTINGS_KEY, JSON.stringify({ locale: "en", colorScheme: "light", boardTheme: "green" }));
  assert.deepEqual(readStoredPreferences(), { locale: "en", colorScheme: "light" });
});

test("readStoredPreferences falls back per-field on invalid or corrupt values", () => {
  window.localStorage.setItem(SETTINGS_KEY, JSON.stringify({ locale: "klingon", colorScheme: "auto" }));
  assert.deepEqual(readStoredPreferences(), { locale: "pt-br", colorScheme: "auto" });
  window.localStorage.setItem(SETTINGS_KEY, "{not json");
  assert.deepEqual(readStoredPreferences(), { locale: "pt-br", colorScheme: "dark" });
});

test("hydratePreferences applies the stored record exactly once", () => {
  window.localStorage.setItem(SETTINGS_KEY, JSON.stringify({ locale: "en", colorScheme: "light" }));
  usePreferencesStore.getState().hydratePreferences();
  assert.equal(usePreferencesStore.getState().locale, "en");
  assert.equal(usePreferencesStore.getState().colorScheme, "light");
  assert.equal(usePreferencesStore.getState().hydrated, true);
  // A later write to storage does not re-hydrate over in-session state.
  window.localStorage.setItem(SETTINGS_KEY, JSON.stringify({ locale: "pt-br", colorScheme: "dark" }));
  usePreferencesStore.getState().hydratePreferences();
  assert.equal(usePreferencesStore.getState().locale, "en");
});

test("setLocale/setColorScheme update in-memory state only", () => {
  usePreferencesStore.getState().setLocale("en");
  usePreferencesStore.getState().setColorScheme("auto");
  assert.equal(usePreferencesStore.getState().locale, "en");
  assert.equal(usePreferencesStore.getState().colorScheme, "auto");
  assert.equal(window.localStorage.getItem(SETTINGS_KEY), null);
});

test("setUser ignores an equivalent user", () => {
  const user = { id: "u1", email: "ana@example.com", displayName: "Ana" };
  usePreferencesStore.getState().setUser(user);
  usePreferencesStore.getState().setUser({ ...user });
  assert.equal(usePreferencesStore.getState().user, user);
  usePreferencesStore.getState().setUser(null);
  assert.equal(usePreferencesStore.getState().user, null);
});

test("mergeStoredSettings preserves other fields and skips undefined values", () => {
  window.localStorage.setItem(
    SETTINGS_KEY,
    JSON.stringify({ locale: "pt-br", colorScheme: "light", boardTheme: "green" }),
  );
  mergeStoredSettings({ locale: "en", boardTheme: undefined });
  assert.deepEqual(JSON.parse(window.localStorage.getItem(SETTINGS_KEY) ?? "{}"), {
    locale: "en",
    colorScheme: "light",
    boardTheme: "green",
  });
});

test("mergeStoredSettings creates the record and survives a corrupt existing one", () => {
  mergeStoredSettings({ locale: "en" });
  assert.deepEqual(JSON.parse(window.localStorage.getItem(SETTINGS_KEY) ?? "{}"), { locale: "en" });
  window.localStorage.setItem(SETTINGS_KEY, "{corrupt");
  mergeStoredSettings({ locale: "pt-br" });
  assert.deepEqual(JSON.parse(window.localStorage.getItem(SETTINGS_KEY) ?? "{}"), { locale: "pt-br" });
});

test("applyRemoteSettings reports false when no Studio store is loaded (merge-only path)", () => {
  assert.equal(applyRemoteSettings({ boardTheme: "green", locale: "en" }), false);
});

test("applyRemoteSettings dispatches to the registered applier and reports true", () => {
  const seen: unknown[] = [];
  registerRemoteSettingsApplier((remote) => {
    seen.push(remote);
  });
  try {
    const remote = { boardTheme: "green" as const, locale: "en" as const };
    assert.equal(applyRemoteSettings(remote), true);
    assert.deepEqual(seen, [remote]);
  } finally {
    registerRemoteSettingsApplier(null);
  }
  assert.equal(applyRemoteSettings({ boardTheme: "green" }), false);
});

test("mergeStoredSettings also updates in-memory preferences (locale and colour scheme)", () => {
  mergeStoredSettings({ locale: "en", colorScheme: "light" });
  assert.equal(usePreferencesStore.getState().locale, "en");
  assert.equal(usePreferencesStore.getState().colorScheme, "light");
  mergeStoredSettings({ locale: "klingon", colorScheme: "sepia" });
  assert.equal(usePreferencesStore.getState().locale, "en");
  assert.equal(usePreferencesStore.getState().colorScheme, "light");
});

test("hydratePreferences does not overwrite a field explicitly set before hydration", () => {
  window.localStorage.setItem(SETTINGS_KEY, JSON.stringify({ locale: "en", colorScheme: "light" }));
  // Explicit set before the root syncs hydrate (bridge/remote race): the
  // locale must survive, while the untouched colour scheme still fills
  // from storage.
  usePreferencesStore.getState().setLocale("pt-br");
  usePreferencesStore.getState().hydratePreferences();
  assert.equal(usePreferencesStore.getState().locale, "pt-br");
  assert.equal(usePreferencesStore.getState().colorScheme, "light");
  assert.equal(usePreferencesStore.getState().hydrated, true);
});
