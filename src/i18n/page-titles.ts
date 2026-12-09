// SIG-1744: localized `document.title` for the static public pages.
//
// Server metadata stays pt-BR on purpose (only pt-BR is indexable — see
// src/site/page-metadata.ts), so the visitor's locale can only apply to
// the tab title client-side, after hydration (LocaleSync sets it).
// Each locale's title here mirrors that page's server metadata title in
// that locale, including the root layout template (`%s · Xadrez Digital`);
// `/` is absolute server-side, so it carries no suffix.
//
// Only exact static paths are mapped; everything else keeps the
// server-rendered title (`null` below) by default. Dynamic titles (a
// course, a lesson, a shared board) are content, not chrome — and
// Studio/Puzzles titles ("Studio", "Puzzles") are already correct in
// both locales — so no prefix list is needed to protect them, and a
// new or missed route can never be mistitled by inference. The branded
// 404 is the one exception, handled where it is actually rendered:
// `SiteNotFound` localizes its own tab title (SIG-1744 OCR round).
import type { SiteLocale } from "./locale";
import { tSiteChrome, type SiteChromeStringKey } from "./site-chrome-strings";
import { SITE_NAME } from "@/src/site/sections";

const STATIC_TITLES: Record<string, SiteChromeStringKey> = {
  "/courses": "site.title.courses",
  "/login": "site.title.login",
  // The login layout's server title covers update-password with "Entrar"
  // too, so the client title mirrors it ("Sign in") on both routes.
  "/login/update-password": "site.title.login",
  "/termos": "site.title.terms",
  "/privacidade": "site.title.privacy",
};

/** Localized tab title for `pathname`, or `null` to keep the server title. */
export function localizedDocumentTitle(locale: SiteLocale, pathname: string | null): string | null {
  if (!pathname) {
    return null;
  }
  const path = pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
  if (path === "/") {
    return tSiteChrome(locale, "site.title.home", { name: SITE_NAME });
  }
  const key = STATIC_TITLES[path];
  return key ? `${tSiteChrome(locale, key)} · ${SITE_NAME}` : null;
}
