"use client";

import { useLayoutEffect } from "react";
import { usePathname } from "next/navigation";
import { usePreferencesStore } from "@/src/store/preferences-store";
import { htmlLangFor } from "./locale";
import { localizedDocumentTitle } from "./page-titles";

// SIG-1729: keeps <html lang> in sync with the locale from the small
// preferences store instead of the full Studio store (see ColorSchemeSync).
// Mounted after ColorSchemeSync in the root layout so hydrated preferences
// are applied first. The pre-hydration value comes from LANG_BOOTSTRAP (same
// tradeoff as color scheme: returning visitors match pre-paint, first visits
// correct after hydration).
//
// SIG-1744: also localizes the tab title for the static public pages.
// Server metadata stays pt-BR (indexable HTML, see page-metadata.ts), so
// `document.title` is rewritten here after hydration; dynamic-page titles
// return `null` from `localizedDocumentTitle` and keep the server value.
// Pages whose metadata streams in late (async `generateMetadata`, e.g.
// the courses catalog) would otherwise overwrite the localized title
// with the pt-BR server one after this effect ran, so a MutationObserver
// re-applies the desired title until the effect re-runs or unmounts.
export function LocaleSync() {
  const locale = usePreferencesStore((state) => state.locale);
  const pathname = usePathname();

  useLayoutEffect(() => {
    usePreferencesStore.getState().hydratePreferences();
    const currentLocale = usePreferencesStore.getState().locale;
    document.documentElement.lang = htmlLangFor(currentLocale);
    const desiredTitle = localizedDocumentTitle(currentLocale, pathname);
    if (!desiredTitle) {
      return;
    }
    const applyTitle = () => {
      if (document.title !== desiredTitle) {
        document.title = desiredTitle;
      }
    };
    applyTitle();
    const observer = new MutationObserver(applyTitle);
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, [locale, pathname]);

  return null;
}
