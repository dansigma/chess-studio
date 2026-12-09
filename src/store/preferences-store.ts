import { create } from "zustand";
import { DEFAULT_SITE_LOCALE, isSiteLocale, type SiteLocale } from "@/src/i18n/locale";
import { isColorScheme, type ColorScheme } from "@/src/studio/color-scheme";
import type { StudioSettings, UserInfo } from "@/src/store/slices/types";

// SIG-1729: the small settings store for public pages. The root layout (and
// the site/course/login chrome) must not pull the full Studio store — boards,
// files, engine, repertoire and dock slices — onto every route just to sync
// <html lang> and the colour scheme. This store holds only the preferences
// public chrome needs (locale, colour scheme, signed-in user) and reads them
// directly from the persisted `studio-clone-settings` record with the light
// validators above, never via `loadLocalSettings` (which drags in chess.js,
// the engine clients and every other settings validator).
//
// The Studio store mirrors into this store (subscription in
// `studio-store.ts`) while it is loaded, and this store mirrors back, so the
// two stay in sync in-session; persisted values always live in the same
// localStorage record both sides read.
export const SETTINGS_KEY = "studio-clone-settings";

export type StoredPreferences = {
  locale: SiteLocale;
  colorScheme: ColorScheme;
};

export const DEFAULT_PREFERENCES: StoredPreferences = {
  locale: DEFAULT_SITE_LOCALE,
  colorScheme: "dark",
};

export function readStoredPreferences(): StoredPreferences {
  if (typeof window === "undefined") {
    return { ...DEFAULT_PREFERENCES };
  }
  try {
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    if (!raw) {
      return { ...DEFAULT_PREFERENCES };
    }
    const parsed = JSON.parse(raw) as Partial<StoredPreferences>;
    return {
      locale: isSiteLocale(parsed.locale) ? parsed.locale : DEFAULT_PREFERENCES.locale,
      colorScheme: isColorScheme(parsed.colorScheme)
        ? parsed.colorScheme
        : DEFAULT_PREFERENCES.colorScheme,
    };
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

/**
 * Merge a partial settings patch into the persisted record, preserving every
 * other field (the full Studio settings object lives in the same JSON).
 * `undefined` patch values are skipped so a partial remote-settings row can
 * never blank out a locally saved field.
 */
export function mergeStoredSettings(patch: Record<string, unknown>): void {
  if (typeof window === "undefined") {
    return;
  }
  const defined: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(patch)) {
    if (value !== undefined) {
      defined[key] = value;
    }
  }
  if (Object.keys(defined).length === 0) {
    return;
  }
  let existing: Record<string, unknown> = {};
  try {
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        existing = parsed as Record<string, unknown>;
      }
    }
  } catch {
    // Corrupt existing record: fall through and overwrite it with the patch.
    existing = {};
  }
  try {
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...existing, ...defined }));
  } catch {
    // Storage unavailable: the in-memory preferences still apply for this
    // session; the next successful persist rewrites the record.
  }
}

function sameUser(a: UserInfo | null, b: UserInfo | null): boolean {
  return (
    a === b ||
    (a !== null &&
      b !== null &&
      a.id === b.id &&
      a.email === b.email &&
      (a.displayName ?? null) === (b.displayName ?? null))
  );
}

export type PreferencesState = StoredPreferences & {
  user: UserInfo | null;
  hydrated: boolean;
  setLocale: (locale: SiteLocale) => void;
  setColorScheme: (colorScheme: ColorScheme) => void;
  setUser: (user: UserInfo | null) => void;
  hydratePreferences: () => void;
};

// Setters are in-memory only: persistence stays with the existing writers
// (the Studio/SiteHeader persist effects write the full settings record, and
// `mergeStoredSettings` writes partial patches such as a remote locale).
export const usePreferencesStore = create<PreferencesState>((set, get) => ({
  ...DEFAULT_PREFERENCES,
  user: null,
  hydrated: false,
  setLocale: (locale) => {
    if (get().locale !== locale) {
      set({ locale });
    }
  },
  setColorScheme: (colorScheme) => {
    if (get().colorScheme !== colorScheme) {
      set({ colorScheme });
    }
  },
  setUser: (user) => {
    if (!sameUser(get().user, user)) {
      set({ user });
    }
  },
  hydratePreferences: () => {
    if (get().hydrated) {
      return;
    }
    set({ ...readStoredPreferences(), hydrated: true });
  },
}));

// SIG-1729 (review): registry for applying a remote settings row to the
// in-memory Studio store when it is already loaded on the page (lesson
// pages, puzzle trainer, line editor — they hydrate local settings before
// the header's remote fetch resolves). `studio-store.ts` registers the
// applier on module load; public chrome must never import the Studio store
// just for this, hence the callback registry instead of a static import.
// When no applier is registered the caller falls back to merging the row
// into the persisted record, which the Studio store reads on load.
export type RemoteSettingsApplier = (remote: Partial<StudioSettings>) => void;

let remoteSettingsApplier: RemoteSettingsApplier | null = null;

export function registerRemoteSettingsApplier(applier: RemoteSettingsApplier | null): void {
  remoteSettingsApplier = applier;
}

/** Returns true when a loaded Studio store received the remote row. */
export function applyRemoteSettings(remote: Partial<StudioSettings>): boolean {
  if (!remoteSettingsApplier) {
    return false;
  }
  remoteSettingsApplier(remote);
  return true;
}

/**
 * Apply the preference fields of a remote settings row (locale, colour
 * scheme) to this store. Colour scheme has no remote column today, so it is
 * normally absent; handling it here keeps the header correct if the row
 * gains one, and the bridge mirrors both fields into a loaded Studio store.
 */
export function applyRemotePreferences(remote: Partial<StudioSettings>): void {
  if (isSiteLocale(remote.locale)) {
    usePreferencesStore.getState().setLocale(remote.locale);
  }
  if (isColorScheme(remote.colorScheme)) {
    usePreferencesStore.getState().setColorScheme(remote.colorScheme);
  }
}
