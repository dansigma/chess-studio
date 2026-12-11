"use client";

import Link from "next/link";
import { t } from "@/src/i18n/strings";
import { tSiteChrome } from "@/src/i18n/site-chrome-strings";
import { LEGAL_COMPANY } from "@/src/lib/legal/config";
import { BrandLockup } from "@/src/studio/ui/BrandLockup";
import { HoverPrefetchLink } from "@/src/site/HoverPrefetchLink";
import { usePreferencesStore } from "@/src/store/preferences-store";
import { trackFunnelEvent } from "@/src/lib/analytics-reporter";
import type { CtaId } from "@/src/lib/analytics-events";

/** Min 32 px tall click area; the footer padding shrinks to keep its resting height. */
const FOOTER_LINK =
  "inline-flex min-h-8 items-center hover:text-studio-fg hover:underline transition-colors duration-150";

/**
 * SIG-1743: the one footer on every public page — Courses, Puzzles, Studio,
 * Contact, Terms, Privacy, in that order. Studio/Puzzles are heavy routes,
 * so their footer links prefetch on intent only (SIG-1728). Contact reuses
 * the legal contact address (contato@xadrez.digital) instead of inventing
 * one — see LEGAL_COMPANY in src/lib/legal/config.ts.
 *
 * `hideBelowLg` is for the full-height app shells (the interactive lesson
 * reader/player and the puzzle trainer, `flex h-dvh flex-col
 * overflow-hidden`): there the six links would wrap to ~2 rows on a phone
 * and take that height from the board/panel (SIG-1720), so the footer only
 * renders from `lg` up. Scrolling pages keep it at every width.
 *
 * SIG-1729: locale comes from the preferences store, not the Studio store,
 * so the footer stays out of the Studio chunk on public pages.
 *
 * SIG-1772: `variant="landing"` renders the approved always-dark landing
 * footer (mockup SIG-1770): brand + tagline on the left, Courses / Puzzles /
 * Studio / Contact / Privacy / Terms on the right (SIG-1783: aligned to
 * SITE_SECTIONS order). It is only used inside `.landing-shell` on `/`
 * (its colours are the --landing-* tokens scoped there) and ignores
 * `hideBelowLg`.
 */
export function SiteFooter({
  hideBelowLg = false,
  variant = "default",
}: {
  hideBelowLg?: boolean;
  variant?: "default" | "landing";
}) {
  const locale = usePreferencesStore((state) => state.locale);
  if (variant === "landing") {
    // SIG-1785: landing-variant footer CTAs only; the default footer (used
    // on every other page) must never emit landing funnel events.
    const trackFooterCta = (cta: Extract<CtaId, `footer_${string}`>) => () =>
      trackFunnelEvent({ event: "cta_click", cta, path: "/", locale });
    return (
      <footer className="landing-footer">
        <div className="landing-footer-inner">
          <div>
            <Link href="/" className="landing-footer-brand">
              <BrandLockup size="lg" />
            </Link>
            <p className="landing-footer-tagline">{tSiteChrome(locale, "site.landing.footerTagline")}</p>
          </div>
          <nav
            className="landing-footer-nav"
            aria-label={tSiteChrome(locale, "site.landing.footerNavLabel")}
          >
            <Link href="/courses" onClick={trackFooterCta("footer_courses")}>{t(locale, "nav.courses")}</Link>
            <HoverPrefetchLink href="/puzzles" onClick={trackFooterCta("footer_puzzles")}>{t(locale, "nav.puzzles")}</HoverPrefetchLink>
            <HoverPrefetchLink href="/studio" onClick={trackFooterCta("footer_studio")}>{t(locale, "nav.studio")}</HoverPrefetchLink>
            <a href={`mailto:${LEGAL_COMPANY.contact}`}>{t(locale, "nav.contact")}</a>
            <Link href="/privacidade">{t(locale, "nav.privacy")}</Link>
            <Link href="/termos">{t(locale, "nav.terms")}</Link>
          </nav>
        </div>
      </footer>
    );
  }
  return (
    <footer
      className={`${hideBelowLg ? "hidden lg:flex" : "flex"} flex-wrap justify-center gap-x-4 border-t border-studio-border px-4 py-2 text-caption text-studio-faint`}
    >
      <Link href="/courses" className={FOOTER_LINK}>
        {t(locale, "nav.courses")}
      </Link>
      <HoverPrefetchLink href="/puzzles" className={FOOTER_LINK}>
        {t(locale, "nav.puzzles")}
      </HoverPrefetchLink>
      <HoverPrefetchLink href="/studio" className={FOOTER_LINK}>
        {t(locale, "nav.studio")}
      </HoverPrefetchLink>
      <a href={`mailto:${LEGAL_COMPANY.contact}`} className={FOOTER_LINK}>
        {t(locale, "nav.contact")}
      </a>
      <Link href="/termos" className={FOOTER_LINK}>
        {t(locale, "nav.terms")}
      </Link>
      <Link href="/privacidade" className={FOOTER_LINK}>
        {t(locale, "nav.privacy")}
      </Link>
    </footer>
  );
}
