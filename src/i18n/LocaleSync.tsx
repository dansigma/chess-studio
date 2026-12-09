"use client";

import { useLayoutEffect } from "react";
import { usePreferencesStore } from "@/src/store/preferences-store";
import { htmlLangFor } from "./locale";

// SIG-1729: keeps <html lang> in sync with the locale from the small
// preferences store instead of the full Studio store (see ColorSchemeSync).
// Mounted after ColorSchemeSync in the root layout so hydrated preferences
// are applied first. The pre-hydration value comes from LANG_BOOTSTRAP (same
// tradeoff as color scheme: returning visitors match pre-paint, first visits
// correct after hydration).
export function LocaleSync() {
  const locale = usePreferencesStore((state) => state.locale);

  useLayoutEffect(() => {
    usePreferencesStore.getState().hydratePreferences();
    document.documentElement.lang = htmlLangFor(usePreferencesStore.getState().locale);
  }, [locale]);

  return null;
}
