"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { ArrowRight } from "lucide-react";
import { trackFunnelEvent } from "@/src/lib/analytics-reporter";
import type { CtaId } from "@/src/lib/analytics-events";
import { tSiteChrome } from "@/src/i18n/site-chrome-strings";
import { usePreferencesStore } from "@/src/store/preferences-store";
import { HoverPrefetchLink } from "@/src/site/HoverPrefetchLink";
import { SiteFooter } from "@/src/site/SiteFooter";
import { MAIN_CONTENT_ID } from "@/src/site/SkipLink";

// SIG-1772: the landing at `/` — always-dark shell (the dark token scope
// lives in app/page.tsx around the header and this page) and the hero from
// the approved mockup (SIG-1770): mono pill, two-line headline with a
// gradient second line, one primary CTA, one secondary link, the Studio
// screenshot framed below, and the shared site footer. The old features
// grid with duplicate destinations is gone; benefit/course/puzzle/FAQ
// sections belong to SIG-1773..1776 and are not built here.
// SIG-1744: copy follows the saved locale from the preferences store (EN
// after hydration); the server render still uses the store's pt-BR
// default, so the indexable HTML crawlers fetch stays pt-BR (see
// page-metadata.ts). Landing strings live in the small site-chrome table,
// so no course dictionary ships in the `/` client bundle (SIG-1729).
//
// Hero styles (glow/grid/frame) are plain CSS classes in app/globals.css
// under the `.landing-shell` scope — no animation library, and the global
// prefers-reduced-motion rule collapses the CTA transition.
export function LandingPage() {
  const locale = usePreferencesStore((state) => state.locale);
  // SIG-1736: one landing_view per page load (ref-guarded against effect
  // double-invoke); every revisit counts again. Never throws (reporter
  // swallows all failures) and sets no cookies.
  const landingViewSent = useRef(false);
  useEffect(() => {
    if (landingViewSent.current) {
      return;
    }
    landingViewSent.current = true;
    // No locale override: the reporter defaults to <html lang>, which the
    // pre-hydration bootstrap already set from the saved preference.
    trackFunnelEvent({ event: "landing_view" });
  }, []);
  const trackCta = (cta: CtaId) => () => {
    trackFunnelEvent({ event: "cta_click", cta, locale });
  };
  return (
    <>
      <main id={MAIN_CONTENT_ID} tabIndex={-1} className="outline-none">
        <section className="landing-hero" aria-labelledby="landing-hero-title">
          <div className="landing-wrap">
            <div className="landing-hero-copy">
              <p className="landing-hero-pill">{tSiteChrome(locale, "site.landing.heroPill")}</p>
              <h1 id="landing-hero-title" className="landing-hero-title">
                {tSiteChrome(locale, "site.landing.heroTitle")}{" "}
                <span className="landing-hero-title-accent">
                  {tSiteChrome(locale, "site.landing.heroTitleAccent")}
                </span>
              </h1>
              <p className="landing-hero-lead">{tSiteChrome(locale, "site.landing.heroBody")}</p>
              <div className="landing-hero-actions">
                {/* SIG-1728: the heavy Studio route prefetches on intent only. */}
                <HoverPrefetchLink
                  href="/studio"
                  className="landing-primary-cta"
                  onClick={trackCta("hero_open_studio")}
                >
                  {tSiteChrome(locale, "site.landing.openStudio")}
                  <ArrowRight size={15} aria-hidden />
                </HoverPrefetchLink>
                <Link
                  href="/courses"
                  className="landing-secondary-link"
                  onClick={trackCta("hero_courses")}
                >
                  {tSiteChrome(locale, "site.landing.viewCourses")}
                </Link>
              </div>
              <p className="landing-access-note">{tSiteChrome(locale, "site.landing.heroFreeNote")}</p>
            </div>
            <figure className="landing-studio-frame">
              <div className="landing-studio-window">
                {/* SIG-1771 screenshots: responsive AVIF/WebP picture. This
                    image is the LCP element — high fetch priority and
                    explicit dimensions (1872×1036) so it reserves its box
                    (no CLS). On phones the window crops the screenshot
                    (CSS below) instead of pushing the CTA down. */}
                <picture>
                  <source
                    type="image/avif"
                    srcSet="/landing/studio-w640.avif 640w, /landing/studio-w1280.avif 1280w, /landing/studio-w1872.avif 1872w"
                    sizes="(max-width: 760px) 232vw, (max-width: 1180px) calc(100vw - 40px), 1120px"
                  />
                  <source
                    type="image/webp"
                    srcSet="/landing/studio-w640.webp 640w, /landing/studio-w1280.webp 1280w, /landing/studio-w1872.webp 1872w"
                    sizes="(max-width: 760px) 232vw, (max-width: 1180px) calc(100vw - 40px), 1120px"
                  />
                  <img
                    src="/landing/studio-w1280.webp"
                    width={1872}
                    height={1036}
                    fetchPriority="high"
                    alt={tSiteChrome(locale, "site.landing.heroImageAlt")}
                  />
                </picture>
              </div>
            </figure>
          </div>
        </section>
      </main>

      {/* SIG-1772: the landing-variant site footer (brand + tagline, then
          Studio/Courses/Puzzles/Contact/Privacy/Terms) closes the
          always-dark shell, replacing the centered default footer here. */}
      <SiteFooter variant="landing" />
    </>
  );
}
