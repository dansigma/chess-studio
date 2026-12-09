"use client";

// SIG-1727: localized body of the branded root 404. Split from
// `app/not-found.tsx` so that boundary can be a Server Component exporting
// metadata (like the shared-board 404); this part still follows the
// visitor's locale. SIG-1729: locale comes from the light preferences
// store, never the Studio store (same as courses/not-found.tsx).
// SIG-1744: also localizes its own tab title here — the server metadata
// stays pt-BR, and `localizedDocumentTitle` must not infer a 404 from
// the pathname, so the page that actually renders sets its title.
import Link from "next/link";
import { useLayoutEffect } from "react";
import { HoverPrefetchLink } from "@/src/site/HoverPrefetchLink";
import { SITE_NAME } from "@/src/site/sections";
import { tSiteChrome } from "@/src/i18n/site-chrome-strings";
import { t } from "@/src/i18n/strings";
import { usePreferencesStore } from "@/src/store/preferences-store";
import { buttonClasses } from "@/src/studio/ui/Button";
import { MAIN_CONTENT_ID } from "@/src/site/SkipLink";

export function SiteNotFound() {
  const locale = usePreferencesStore((state) => state.locale);

  useLayoutEffect(() => {
    document.title = `${tSiteChrome(locale, "site.notFound.title")} · ${SITE_NAME}`;
  }, [locale]);
  return (
    <main id={MAIN_CONTENT_ID} tabIndex={-1} className="mx-auto max-w-3xl px-6 py-10 outline-none">
      <h1 className="text-2xl font-semibold text-studio-fg">{tSiteChrome(locale, "site.notFound.title")}</h1>
      <p className="mt-2 text-body text-studio-muted">{tSiteChrome(locale, "site.notFound.body")}</p>
      <nav aria-label={tSiteChrome(locale, "site.notFound.title")} className="mt-6 flex flex-wrap gap-2">
        <Link href="/" className={buttonClasses({ variant: "primary" })}>
          {tSiteChrome(locale, "site.notFound.home")}
        </Link>
        <Link href="/courses" className={buttonClasses({ variant: "secondary" })}>
          {t(locale, "nav.courses")}
        </Link>
        {/* SIG-1728: heavy routes prefetch on intent only, as in the footer. */}
        <HoverPrefetchLink href="/puzzles" className={buttonClasses({ variant: "secondary" })}>
          {t(locale, "nav.puzzles")}
        </HoverPrefetchLink>
        <HoverPrefetchLink href="/studio" className={buttonClasses({ variant: "secondary" })}>
          {t(locale, "nav.studio")}
        </HoverPrefetchLink>
      </nav>
    </main>
  );
}
