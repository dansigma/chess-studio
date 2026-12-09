"use client";

// SIG-1744: legal pages render both language versions on one page (pt-BR
// first, English below — see LegalDocument), because the server cannot
// know the visitor's client-side locale. With English selected this
// scrolls the matching version into view on load (and when the locale
// switches to English in-session); switching back to pt-BR returns to
// the top version. An explicit URL hash (the page's own Português /
// English anchors, or a section link) always wins over the locale.
import { useEffect, useRef } from "react";
import type { SiteLocale } from "@/src/i18n/locale";
import { usePreferencesStore } from "@/src/store/preferences-store";

/** Element id to scroll to, or `null` to stay where the visitor is. */
export function legalScrollTarget(
  locale: SiteLocale,
  hash: string,
  previousLocale: SiteLocale,
): "en" | "pt-br" | null {
  if (hash) {
    return null;
  }
  if (locale === "en") {
    return "en";
  }
  return previousLocale === "en" ? "pt-br" : null;
}

export function LegalLocaleScroll() {
  const locale = usePreferencesStore((state) => state.locale);
  const previousLocale = useRef(locale);

  useEffect(() => {
    const target = legalScrollTarget(locale, window.location.hash, previousLocale.current);
    previousLocale.current = locale;
    if (target) {
      document.getElementById(target)?.scrollIntoView();
    }
  }, [locale]);

  return null;
}
