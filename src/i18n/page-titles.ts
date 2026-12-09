// SIG-1744: localized `document.title` for the static public pages.
//
// Server metadata stays pt-BR on purpose (only pt-BR is indexable — see
// src/site/page-metadata.ts), so the visitor's locale can only apply to
// the tab title client-side, after hydration (LocaleSync sets it).
// Each locale's title here mirrors that page's server metadata title in
// that locale, including the root layout template (`%s · Xadrez Digital`);
// `/` is absolute server-side, so it carries no suffix.
//
// Only exact static paths are mapped. Dynamic titles (a course, a lesson,
// a shared board) are content, not chrome — and Studio/Puzzles titles
// ("Studio", "Puzzles") are already correct in both locales — so those
// keep the server-rendered title untouched (`null` below). Anything else
// unmatched renders the branded 404, whose title follows the locale.
// Add new static public routes here, or they will read as 404 titles.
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

// Prefixes whose server title is already locale-correct (identical in
// both languages) or content-derived; never override `document.title`.
const LEAVE_SERVER_TITLE_PREFIXES = [
  "/studio",
  "/puzzles",
  "/courses/",
  "/shared/",
  "/admin/",
  "/coach-invite/",
  "/cursos",
  "/auth/",
  "/api/",
  "/book",
  "/engine/",
  "/media/",
] as const;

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
  if (key) {
    return `${tSiteChrome(locale, key)} · ${SITE_NAME}`;
  }
  const leavesServerTitle = LEAVE_SERVER_TITLE_PREFIXES.some(
    (prefix) =>
      path === prefix ||
      path.startsWith(prefix.endsWith("/") ? prefix : `${prefix}/`),
  );
  if (leavesServerTitle) {
    return null;
  }
  return `${tSiteChrome(locale, "site.notFound.title")} · ${SITE_NAME}`;
}
