import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { setupDom, teardownDom } from "../test-utils/dom.ts";
import {
  DEFAULT_PREFERENCES,
  SETTINGS_KEY,
  applyRemoteSettings,
  mergeStoredSettings,
  usePreferencesStore,
} from "./preferences-store.ts";
import { hydrateLocalSettingsOnce, useStudioStore } from "./studio-store.ts";
import { DEFAULT_SETTINGS } from "./slices/settings.ts";

before(() => setupDom());
after(async () => {
  await teardownDom();
});

function resetPreferences(): void {
  usePreferencesStore.setState({
    ...DEFAULT_PREFERENCES,
    user: null,
    hydrated: false,
    localeExplicit: false,
    colorSchemeExplicit: false,
  });
}

beforeEach(() => {
  window.localStorage.clear();
  resetPreferences();
  actResetStudio();
});

function actResetStudio(): void {
  useStudioStore.setState({
    user: null,
    settings: { ...DEFAULT_SETTINGS, locale: "pt-br", colorScheme: "dark" },
  });
  // The bridge mirrors the reset back into preferences; re-pin both sides.
  resetPreferences();
}

test("Studio settings changes mirror into the preferences store", () => {
  useStudioStore.getState().setLocale("en");
  assert.equal(usePreferencesStore.getState().locale, "en");
  useStudioStore.getState().setColorScheme("light");
  assert.equal(usePreferencesStore.getState().colorScheme, "light");
});

test("preferences changes mirror into the Studio store", () => {
  usePreferencesStore.getState().setLocale("en");
  assert.equal(useStudioStore.getState().settings.locale, "en");
  usePreferencesStore.getState().setColorScheme("auto");
  assert.equal(useStudioStore.getState().settings.colorScheme, "auto");
});

test("preferences user mirrors into the Studio store (and back on sign-out)", async () => {
  const user = { id: "u9", email: "bia@example.com", displayName: "Bia" };
  usePreferencesStore.getState().setUser(user);
  assert.equal(useStudioStore.getState().user?.id, "u9");
  await useStudioStore.getState().setUser(null);
  assert.equal(usePreferencesStore.getState().user, null);
});

test("applyRemoteSettings hydrates the already-loaded Studio store (registry case)", () => {
  const applied = applyRemoteSettings({
    boardTheme: "green",
    pieceSet: "staunty",
    showCoordinates: false,
    engineDepth: 20,
    multiPv: 3,
    locale: "en",
  });
  assert.equal(applied, true);
  const settings = useStudioStore.getState().settings;
  assert.equal(settings.boardTheme, "green");
  assert.equal(settings.pieceSet, "staunty");
  assert.equal(settings.showCoordinates, false);
  assert.equal(settings.engineDepth, 20);
  assert.equal(settings.multiPv, 3);
  assert.equal(settings.locale, "en");
  // The bridge mirrors the hydrated locale back into preferences.
  assert.equal(usePreferencesStore.getState().locale, "en");
});

test("mergeStoredSettings colour scheme/locale reach preferences and the loaded Studio store", () => {
  mergeStoredSettings({ colorScheme: "light", locale: "en" });
  assert.equal(usePreferencesStore.getState().colorScheme, "light");
  assert.equal(usePreferencesStore.getState().locale, "en");
  assert.equal(useStudioStore.getState().settings.colorScheme, "light");
  assert.equal(useStudioStore.getState().settings.locale, "en");
});

test("hydrateLocalSettingsOnce loads the persisted record once, preferences winning for locale/colour", () => {
  window.localStorage.setItem(
    SETTINGS_KEY,
    JSON.stringify({ locale: "en", colorScheme: "light", boardTheme: "green", moveSound: true }),
  );
  // Preferences were explicitly switched before the first hydration: they
  // win for their fields, the record supplies the rest.
  usePreferencesStore.getState().setLocale("pt-br");
  usePreferencesStore.getState().setColorScheme("auto");
  hydrateLocalSettingsOnce();
  const settings = useStudioStore.getState().settings;
  assert.equal(settings.locale, "pt-br");
  assert.equal(settings.colorScheme, "auto");
  assert.equal(settings.boardTheme, "green");
  assert.equal(settings.moveSound, true);

  // A second call is a no-op in the same session.
  window.localStorage.setItem(SETTINGS_KEY, JSON.stringify({ boardTheme: "blue" }));
  hydrateLocalSettingsOnce();
  assert.equal(useStudioStore.getState().settings.boardTheme, "green");
});
