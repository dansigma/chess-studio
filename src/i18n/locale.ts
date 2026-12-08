// SIG-1709: pt-BR is the default site language (server-rendered and on first
// visit), superseding SIG-962's English canonical and SIG-1419's browser-
// language detection. `en` | `pt-br` is shared by the site chrome (nav,
// selector, <html lang>) and Game Review explanations; see
// src/chess/explain/locale.ts which re-exports this module. A valid saved
// locale preference still wins over the default.
export const SITE_LOCALES = ["en", "pt-br"] as const;
export type SiteLocale = (typeof SITE_LOCALES)[number];

export const DEFAULT_SITE_LOCALE: SiteLocale = "pt-br";

export const SITE_LOCALE_LABELS: Record<SiteLocale, string> = {
  en: "English",
  "pt-br": "Português (Brasil)",
};

export function isSiteLocale(value: unknown): value is SiteLocale {
  return typeof value === "string" && (SITE_LOCALES as readonly string[]).includes(value);
}

/** BCP-47 tag for <html lang>: `pt-br` → `pt-BR`, else `en`. */
export function htmlLangFor(locale: SiteLocale): string {
  return locale === "pt-br" ? "pt-BR" : "en";
}

// Pre-hydration <html lang>: mirrors loadLocalSettings — a valid persisted
// locale wins, otherwise the pt-BR default applies regardless of
// navigator.language (SIG-1709; Googlebot renders with "en-US").
export const LANG_BOOTSTRAP = `(function(){try{var lang="pt-BR";var raw=localStorage.getItem("studio-clone-settings");if(raw){var parsed=JSON.parse(raw);if(parsed&&(parsed.locale==="en"||parsed.locale==="pt-br")){lang=parsed.locale==="pt-br"?"pt-BR":"en";}}document.documentElement.lang=lang;}catch(e){}})();`;
