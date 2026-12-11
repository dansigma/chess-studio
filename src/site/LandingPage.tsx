"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { ArrowRight, ChevronDown, MessageCircle } from "lucide-react";
import { trackFunnelEvent } from "@/src/lib/analytics-reporter";
import type { CtaId, FaqId } from "@/src/lib/analytics-events";
import { LEGAL_COMPANY } from "@/src/lib/legal/config";
import { tSiteChrome, type SiteChromeStringKey } from "@/src/i18n/site-chrome-strings";
import { landingTrustVars } from "@/src/site/landing-stats";
import { usePreferencesStore } from "@/src/store/preferences-store";
import { HoverPrefetchLink } from "@/src/site/HoverPrefetchLink";
import { SiteFooter } from "@/src/site/SiteFooter";
import { MAIN_CONTENT_ID } from "@/src/site/SkipLink";

// SIG-1772: the landing at `/` — always-dark shell (the dark token scope
// lives in app/page.tsx around the header and this page) and the hero from
// the approved mockup (SIG-1770): mono pill, two-line headline with a
// gradient second line, one primary CTA, one secondary link, the Studio
// screenshot framed below, and the shared site footer. The old features
// grid with duplicate destinations is gone.
// SIG-1773: below the hero, in mockup order (SIG-1770) — game review
// (with Pinokio as its own list item; the human-move model is never named
// "Maia" here), live broadcasts (full-width; no win chances — SIG-1777 is
// not shipped), puzzles ("Exercícios"), the account-benefits block and
// the trust strip (rounded-down counts from landing-stats.ts). The
// courses block stays out until SIG-1774. Sections reveal on scroll via
// IntersectionObserver (CSS only, reduced-motion safe).
// SIG-1775: after the trust strip — the early-access FAQ (native
// <details>/<summary>, no JS; copy rules in site-chrome-strings.ts) and
// the final call-to-action repeating the primary Studio action.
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
  // SIG-1783: signed-in visitors see the connected-account copy client-side;
  // the server render keeps `user` null (guest-friendly SSR/ISR).
  const user = usePreferencesStore((state) => state.user);
  const isSignedIn = Boolean(user?.email);
  // SIG-1736: one landing_view per page load (ref-guarded against effect
  // double-invoke); every revisit counts again. Never throws (reporter
  // swallows all failures) and sets no cookies.
  const landingViewSent = useRef(false);
  // SIG-1785: each FAQ fires `faq_open` at most once per mount, even
  // if the visitor collapses and reopens it.
  const openedFaqsRef = useRef(new Set<FaqId>());
  const mainRef = useRef<HTMLElement>(null);
  // SIG-1773: scroll reveal for the sections below the hero. The effect
  // first marks each section reveal-ready (CSS hides only ready sections
  // under `prefers-reduced-motion: no-preference`), then observes them —
  // so no-JS, reduced-motion and unsupported browsers always show the
  // content. No animation library; the transition lives in globals.css.
  useEffect(() => {
    const root = mainRef.current;
    if (
      !root ||
      typeof window.matchMedia !== "function" ||
      !window.matchMedia("(prefers-reduced-motion: no-preference)").matches ||
      typeof window.IntersectionObserver !== "function"
    ) {
      return;
    }
    const sections = root.querySelectorAll(".landing-reveal");
    // SIG-1782: sections already in/above the viewport stay visible
    // immediately — only below-fold sections are marked reveal-ready
    // and observed, so nothing flashes 1 -> 0 -> 1 on load.
    const belowFold = [...sections].filter(
      (el) => el.getBoundingClientRect().top >= window.innerHeight,
    );
    if (belowFold.length === 0) {
      return;
    }
    belowFold.forEach((el) => el.classList.add("landing-reveal-ready"));
    const observer = new window.IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting || entry.boundingClientRect.top < window.innerHeight) {
            entry.target.classList.add("landing-reveal-visible");
            observer.unobserve(entry.target);
          }
        }
      },
      { threshold: 0.1 },
    );
    belowFold.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, []);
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
  const trustVars = landingTrustVars(locale);
  // SIG-1775: FAQ items in reading order. Only the "who makes the site"
  // answer interpolates ({company}/{contact} from LEGAL_COMPANY — the
  // same data the legal pages and footer mailto use, nothing invented).
  const faqItems: Array<{
    id: FaqId;
    question: SiteChromeStringKey;
    answer: SiteChromeStringKey;
    vars?: Record<string, string>;
  }> = [
    { id: "faq_free", question: "site.landing.faqFreeQuestion", answer: "site.landing.faqFreeAnswer" },
    { id: "faq_after", question: "site.landing.faqAfterQuestion", answer: "site.landing.faqAfterAnswer" },
    { id: "faq_progress", question: "site.landing.faqProgressQuestion", answer: "site.landing.faqProgressAnswer" },
    { id: "faq_account", question: "site.landing.faqAccountQuestion", answer: "site.landing.faqAccountAnswer" },
    {
      id: "faq_who",
      question: "site.landing.faqWhoQuestion",
      answer: "site.landing.faqWhoAnswer",
      vars: { company: LEGAL_COMPANY.company, contact: LEGAL_COMPANY.contact },
    },
  ];
  return (
    <>
      <main id={MAIN_CONTENT_ID} ref={mainRef} tabIndex={-1} className="outline-none">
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
                    (no CLS). SIG-1784: on phones a dedicated mobile crop
                    (740/990 window in CSS) is served instead of a CSS crop. */}
                <picture>
                  {/* SIG-1784: mobile art-direction crop (board + engine
                      column, below the Studio menu bar) on phones. */}
                  <source
                    media="(max-width: 760px)"
                    type="image/avif"
                    srcSet="/landing/studio-mobile-w640.avif 640w, /landing/studio-mobile-w740.avif 740w"
                    sizes="calc(100vw - 40px)"
                    width={740}
                    height={990}
                  />
                  <source
                    media="(max-width: 760px)"
                    type="image/webp"
                    srcSet="/landing/studio-mobile-w640.webp 640w, /landing/studio-mobile-w740.webp 740w"
                    sizes="calc(100vw - 40px)"
                    width={740}
                    height={990}
                  />
                  <source
                    type="image/avif"
                    srcSet="/landing/studio-w640.avif 640w, /landing/studio-w1280.avif 1280w, /landing/studio-w1872.avif 1872w"
                    sizes="(max-width: 1180px) calc(100vw - 40px), 1120px"
                  />
                  <source
                    type="image/webp"
                    srcSet="/landing/studio-w640.webp 640w, /landing/studio-w1280.webp 1280w, /landing/studio-w1872.webp 1872w"
                    sizes="(max-width: 1180px) calc(100vw - 40px), 1120px"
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

        {/* SIG-1773: unlimited game review (Pinokio is its own list item)
            with the mockup's CSS/SVG review card as the visual. The card
            is an illustrative example of the copy beside it, so it is
            hidden from assistive tech instead of duplicating the text. */}
        <section className="landing-wrap landing-benefit landing-reveal" aria-labelledby="landing-review-title">
          <div className="landing-benefit-copy">
            <p className="landing-eyebrow">{tSiteChrome(locale, "site.landing.reviewEyebrow")}</p>
            <h2 id="landing-review-title" className="landing-benefit-title">
              {tSiteChrome(locale, "site.landing.reviewTitle")}
            </h2>
            <p className="landing-benefit-body">{tSiteChrome(locale, "site.landing.reviewBody")}</p>
            <ul className="landing-benefit-list">
              <li>
                <div>
                  <strong>{tSiteChrome(locale, "site.landing.reviewItemAccountsTitle")}</strong>
                  <span>{tSiteChrome(locale, "site.landing.reviewItemAccountsBody")}</span>
                </div>
              </li>
              <li>
                <div>
                  <strong>{tSiteChrome(locale, "site.landing.reviewItemOtbTitle")}</strong>
                  <span>{tSiteChrome(locale, "site.landing.reviewItemOtbBody")}</span>
                </div>
              </li>
              <li>
                <div>
                  <strong>{tSiteChrome(locale, "site.landing.reviewItemMomentsTitle")}</strong>
                  <span>{tSiteChrome(locale, "site.landing.reviewItemMomentsBody")}</span>
                </div>
              </li>
              <li>
                <div>
                  <strong>{tSiteChrome(locale, "site.landing.reviewItemPinokioTitle")}</strong>
                  <span>{tSiteChrome(locale, "site.landing.reviewItemPinokioBody")}</span>
                </div>
              </li>
            </ul>
            <p className="landing-benefit-note">{tSiteChrome(locale, "site.landing.reviewFreeNote")}</p>
            <HoverPrefetchLink href="/studio" className="landing-benefit-link" onClick={trackCta("benefit_review")}>
              {tSiteChrome(locale, "site.landing.reviewCta")}
              <ArrowRight size={15} aria-hidden />
            </HoverPrefetchLink>
          </div>
          <figure className="landing-frame" aria-hidden="true">
            <div className="landing-review">
              <div className="landing-review-sources">
                <span className="landing-review-src">
                  <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                    <path d="M3.5 13.5V9.6c0-1 .5-2 1.3-2.6L7 5.1c.6-.5.9-1.2 1-1.9l.1-1 1.6 1.2c.9.6 1.4 1.6 1.4 2.7V11h2.2v2.5H3.5Z" />
                    <circle cx="8.7" cy="6.3" r="1" fill="var(--landing-surface-2)" />
                  </svg>
                  Lichess
                </span>
                <span className="landing-review-src">
                  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
                    <rect x="2.5" y="2.5" width="11" height="11" rx="1" />
                    <path d="M8 2.5v11M2.5 8h11" />
                    <path d="M2.5 2.5H8V8H2.5zM8 8h5.5v5.5H8z" fill="currentColor" stroke="none" />
                  </svg>
                  Chess.com
                </span>
                <span className="landing-review-src">
                  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
                    <rect x="3" y="2.5" width="10" height="11" rx="1.5" />
                    <path d="M5.5 6h5M5.5 8.5h5M5.5 11h3" strokeLinecap="round" />
                  </svg>
                  {tSiteChrome(locale, "site.landing.reviewVisualTournament")}
                </span>
                <span className="landing-review-flow">{tSiteChrome(locale, "site.landing.reviewVisualFlow")}</span>
              </div>
              <div className="landing-review-card">
                <div className="landing-review-card-head">
                  <p className="landing-review-card-title">{tSiteChrome(locale, "site.landing.reviewVisualTitle")}</p>
                  <small>{tSiteChrome(locale, "site.landing.reviewVisualMeta")}</small>
                </div>
                <div className="landing-review-accuracy">
                  <div>
                    <b>87</b>
                    {tSiteChrome(locale, "site.landing.reviewVisualWhite")}
                  </div>
                  <div>
                    <b>74</b>
                    {tSiteChrome(locale, "site.landing.reviewVisualBlack")}
                  </div>
                </div>
                <svg className="landing-review-graph" viewBox="0 0 400 86" preserveAspectRatio="none" aria-hidden="true">
                  <line x1="0" y1="43" x2="400" y2="43" className="landing-review-graph-axis" strokeDasharray="3 4" />
                  <path
                    d="M0 43 L20 41 L40 44 L60 40 L80 38 L100 41 L120 36 L140 37 L160 35 L180 56 L200 54 L220 50 L240 47 L260 30 L280 26 L300 24 L320 18 L340 20 L360 14 L380 12 L400 10 L400 86 L0 86 Z"
                    className="landing-review-graph-area"
                  />
                  <path
                    d="M0 43 L20 41 L40 44 L60 40 L80 38 L100 41 L120 36 L140 37 L160 35 L180 56 L200 54 L220 50 L240 47 L260 30 L280 26 L300 24 L320 18 L340 20 L360 14 L380 12 L400 10"
                    className="landing-review-graph-line"
                  />
                  <circle cx="180" cy="56" r="3.5" className="landing-review-dot-mistake" />
                  <circle cx="260" cy="30" r="3.5" className="landing-review-dot-blunder" />
                  <circle cx="320" cy="18" r="3.5" className="landing-review-dot-best" />
                </svg>
                <ul className="landing-review-moments">
                  <li>
                    <span className="landing-review-move">{tSiteChrome(locale, "site.landing.reviewMomentMistakeMove")}</span>
                    <span className="landing-review-tag" data-tone="mistake">
                      {tSiteChrome(locale, "site.landing.reviewMomentMistakeTag")}
                    </span>
                    <span className="landing-review-eval">{tSiteChrome(locale, "site.landing.reviewMomentMistakeEval")}</span>
                  </li>
                  <li>
                    <span className="landing-review-move">{tSiteChrome(locale, "site.landing.reviewMomentBlunderMove")}</span>
                    <span className="landing-review-tag" data-tone="blunder">
                      {tSiteChrome(locale, "site.landing.reviewMomentBlunderTag")}
                    </span>
                    <span className="landing-review-eval">{tSiteChrome(locale, "site.landing.reviewMomentBlunderEval")}</span>
                  </li>
                  <li>
                    <span className="landing-review-move">{tSiteChrome(locale, "site.landing.reviewMomentBestMove")}</span>
                    <span className="landing-review-tag" data-tone="best">
                      {tSiteChrome(locale, "site.landing.reviewMomentBestTag")}
                    </span>
                    <span className="landing-review-eval">{tSiteChrome(locale, "site.landing.reviewMomentBestEval")}</span>
                  </li>
                </ul>
              </div>
            </div>
          </figure>
        </section>

        {/* SIG-1773: live broadcasts, full-width (title + text side by
            side, wide framed screenshot below; phones crop to one board).
            Facts verified in src/studio/live (MAX_LIVE_BOARDS = 6); no
            win chances until SIG-1777 ships. */}
        <section className="landing-wrap landing-benefit landing-benefit-wide landing-reveal" aria-labelledby="landing-live-title">
          <div className="landing-wide-copy">
            <div>
              <p className="landing-eyebrow">{tSiteChrome(locale, "site.landing.liveEyebrow")}</p>
              <h2 id="landing-live-title" className="landing-benefit-title">
                {tSiteChrome(locale, "site.landing.liveTitle")}
              </h2>
            </div>
            <div>
              <p className="landing-benefit-body landing-wide-body">{tSiteChrome(locale, "site.landing.liveBody")}</p>
              <div className="landing-chip-row">
                <span className="landing-chip landing-chip-live">{tSiteChrome(locale, "site.landing.liveChipLive")}</span>
                <span className="landing-chip">{tSiteChrome(locale, "site.landing.liveChipBoards")}</span>
                <span className="landing-chip">{tSiteChrome(locale, "site.landing.liveChipStandings")}</span>
                <span className="landing-chip">{tSiteChrome(locale, "site.landing.liveChipEval")}</span>
              </div>
              <HoverPrefetchLink href="/studio?view=live" className="landing-benefit-link" onClick={trackCta("benefit_live")}>
                {tSiteChrome(locale, "site.landing.liveCta")}
                <ArrowRight size={15} aria-hidden />
              </HoverPrefetchLink>
            </div>
          </div>
          <figure className="landing-frame">
            <div className="landing-live-window">
              {/* SIG-1771 screenshot (1872×1036): below the fold, so lazy.
                  Desktop crops it in CSS to 3 boards; SIG-1784 serves a
                  dedicated first-board mobile crop on phones. */}
              <picture>
                {/* SIG-1784: mobile art-direction crop (first board card). */}
                <source
                  media="(max-width: 760px)"
                  type="image/avif"
                  srcSet="/landing/live-mobile-w440.avif 440w"
                  sizes="(max-width: 480px) calc(100vw - 40px), 440px"
                  width={440}
                  height={506}
                />
                <source
                  media="(max-width: 760px)"
                  type="image/webp"
                  srcSet="/landing/live-mobile-w440.webp 440w"
                  sizes="(max-width: 480px) calc(100vw - 40px), 440px"
                  width={440}
                  height={506}
                />
                <source
                  type="image/avif"
                  srcSet="/landing/live-w640.avif 640w, /landing/live-w1280.avif 1280w, /landing/live-w1872.avif 1872w"
                  sizes="(max-width: 1180px) 140vw, 1570px"
                />
                <source
                  type="image/webp"
                  srcSet="/landing/live-w640.webp 640w, /landing/live-w1280.webp 1280w, /landing/live-w1872.webp 1872w"
                  sizes="(max-width: 1180px) 140vw, 1570px"
                />
                <img
                  src="/landing/live-w1280.webp"
                  width={1872}
                  height={1036}
                  loading="lazy"
                  decoding="async"
                  alt={tSiteChrome(locale, "site.landing.liveImageAlt")}
                />
              </picture>
            </div>
          </figure>
        </section>

        {/* SIG-1773: puzzles ("Exercícios"). The SIG-1771 puzzles master
            (1280×885) is already cropped to the board + rating panel, so
            the window shows it whole at its natural aspect ratio. */}
        <section className="landing-wrap landing-benefit landing-benefit-flip landing-reveal" aria-labelledby="landing-puzzles-title">
          <div className="landing-benefit-copy">
            <p className="landing-eyebrow">{tSiteChrome(locale, "site.landing.puzzlesEyebrow")}</p>
            <h2 id="landing-puzzles-title" className="landing-benefit-title">
              {tSiteChrome(locale, "site.landing.puzzlesTitle")}
            </h2>
            <p className="landing-benefit-body">{tSiteChrome(locale, "site.landing.puzzlesBody")}</p>
            <ul className="landing-benefit-list">
              <li>
                <div>
                  <strong>{tSiteChrome(locale, "site.landing.puzzlesItemModesTitle")}</strong>
                  <span>{tSiteChrome(locale, "site.landing.puzzlesItemModesBody")}</span>
                </div>
              </li>
              <li>
                <div>
                  <strong>{tSiteChrome(locale, "site.landing.puzzlesItemThemesTitle")}</strong>
                  <span>{tSiteChrome(locale, "site.landing.puzzlesItemThemesBody")}</span>
                </div>
              </li>
              <li>
                <div>
                  <strong>{tSiteChrome(locale, "site.landing.puzzlesItemMistakesTitle")}</strong>
                  <span>{tSiteChrome(locale, "site.landing.puzzlesItemMistakesBody")}</span>
                </div>
              </li>
            </ul>
            <HoverPrefetchLink
              href="/puzzles"
              className="landing-benefit-link"
              onClick={trackCta("benefit_puzzles")}
            >
              {tSiteChrome(locale, "site.landing.puzzlesCta")}
              <ArrowRight size={15} aria-hidden />
            </HoverPrefetchLink>
          </div>
          <figure className="landing-frame">
            <div className="landing-puzzle-window">
              <picture>
                <source
                  type="image/avif"
                  srcSet="/landing/puzzles-w640.avif 640w, /landing/puzzles-w1280.avif 1280w"
                  sizes="(max-width: 760px) calc(100vw - 40px), (max-width: 1180px) 50vw, 560px"
                />
                <source
                  type="image/webp"
                  srcSet="/landing/puzzles-w640.webp 640w, /landing/puzzles-w1280.webp 1280w"
                  sizes="(max-width: 760px) calc(100vw - 40px), (max-width: 1180px) 50vw, 560px"
                />
                <img
                  src="/landing/puzzles-w640.webp"
                  width={1280}
                  height={885}
                  loading="lazy"
                  decoding="async"
                  alt={tSiteChrome(locale, "site.landing.puzzlesImageAlt")}
                />
              </picture>
            </div>
          </figure>
        </section>

        {/* SIG-1786: Base Xadrez Digital & Pergunte ao Mestre. The count
            interpolates {millions} from landing-stats.ts (never hardcoded);
            the visual is pure CSS/HTML (no JS/image), aria-hidden like the
            review card, with <p> titles so heading levels never skip. */}
        <section className="landing-wrap landing-benefit landing-reveal" aria-labelledby="landing-database-title">
          <div className="landing-benefit-copy">
            <p className="landing-eyebrow">{tSiteChrome(locale, "site.landing.databaseEyebrow")}</p>
            <h2 id="landing-database-title" className="landing-benefit-title">
              {tSiteChrome(locale, "site.landing.databaseTitle", trustVars)}
            </h2>
            <p className="landing-benefit-body">{tSiteChrome(locale, "site.landing.databaseBody")}</p>
            <ul className="landing-benefit-list">
              <li>
                <div>
                  <strong>{tSiteChrome(locale, "site.landing.databaseItemExplorerTitle")}</strong>
                  <span>{tSiteChrome(locale, "site.landing.databaseItemExplorerBody")}</span>
                </div>
              </li>
              <li>
                <div>
                  <strong>{tSiteChrome(locale, "site.landing.databaseItemModelsTitle")}</strong>
                  <span>{tSiteChrome(locale, "site.landing.databaseItemModelsBody")}</span>
                </div>
              </li>
              <li>
                <div>
                  <strong>{tSiteChrome(locale, "site.landing.databaseItemRepertoireTitle")}</strong>
                  <span>{tSiteChrome(locale, "site.landing.databaseItemRepertoireBody")}</span>
                </div>
              </li>
              <li>
                <div>
                  <strong>{tSiteChrome(locale, "site.landing.databaseItemAskMasterTitle")}</strong>
                  <span>{tSiteChrome(locale, "site.landing.databaseItemAskMasterBody")}</span>
                </div>
              </li>
            </ul>
            <HoverPrefetchLink
              href="/studio"
              className="landing-benefit-link"
              onClick={trackCta("benefit_database")}
            >
              {tSiteChrome(locale, "site.landing.databaseCta")}
              <ArrowRight size={15} aria-hidden />
            </HoverPrefetchLink>
          </div>
          <figure className="landing-frame" aria-hidden="true">
            <div className="landing-database">
              <div className="landing-database-card">
                <div className="landing-database-card-head">
                  <div className="landing-database-head-text">
                    <p className="landing-database-card-title">{tSiteChrome(locale, "site.landing.databaseVisualTitle")}</p>
                    <p className="landing-database-position">{tSiteChrome(locale, "site.landing.databaseVisualPosition")}</p>
                  </div>
                  <span className="landing-database-source">{tSiteChrome(locale, "site.landing.databaseVisualSource")}</span>
                </div>
                <ul className="landing-database-moves">
                  <li>
                    <span className="landing-database-move">{tSiteChrome(locale, "site.landing.databaseVisualMove1")}</span>
                    <span className="landing-database-result">
                      <span className="landing-database-bar">
                        <span data-kind="win" style={{ width: "38%" }} />
                        <span data-kind="draw" style={{ width: "30%" }} />
                        <span data-kind="black" style={{ width: "32%" }} />
                      </span>
                      <span className="landing-database-summary">38% · 30% · 32%</span>
                    </span>
                    <span className="landing-database-count">{tSiteChrome(locale, "site.landing.databaseVisualMove1Count")}</span>
                  </li>
                  <li>
                    <span className="landing-database-move">{tSiteChrome(locale, "site.landing.databaseVisualMove2")}</span>
                    <span className="landing-database-result">
                      <span className="landing-database-bar">
                        <span data-kind="win" style={{ width: "44%" }} />
                        <span data-kind="draw" style={{ width: "28%" }} />
                        <span data-kind="black" style={{ width: "28%" }} />
                      </span>
                      <span className="landing-database-summary">44% · 28% · 28%</span>
                    </span>
                    <span className="landing-database-count">{tSiteChrome(locale, "site.landing.databaseVisualMove2Count")}</span>
                  </li>
                  <li>
                    <span className="landing-database-move">{tSiteChrome(locale, "site.landing.databaseVisualMove3")}</span>
                    <span className="landing-database-result">
                      <span className="landing-database-bar">
                        <span data-kind="win" style={{ width: "41%" }} />
                        <span data-kind="draw" style={{ width: "29%" }} />
                        <span data-kind="black" style={{ width: "30%" }} />
                      </span>
                      <span className="landing-database-summary">41% · 29% · 30%</span>
                    </span>
                    <span className="landing-database-count">{tSiteChrome(locale, "site.landing.databaseVisualMove3Count")}</span>
                  </li>
                </ul>
              </div>
              <div className="landing-database-ask">
                <p className="landing-database-ask-label">
                  <MessageCircle size={14} aria-hidden />
                  {tSiteChrome(locale, "site.landing.databaseAskLabel")}
                </p>
                <p className="landing-database-ask-question">{tSiteChrome(locale, "site.landing.databaseAskQuestion")}</p>
                <p className="landing-database-ask-answer">{tSiteChrome(locale, "site.landing.databaseAskAnswer")}</p>
              </div>
            </div>
          </figure>
        </section>

        {/* SIG-1773: why create an account — saved progress, spaced
            review, sync across devices (all shipped account features). */}
        <section className="landing-wrap landing-benefit landing-reveal" aria-labelledby="landing-account-title">
          <div className="landing-benefit-copy">
            <p className="landing-eyebrow">{tSiteChrome(locale, "site.landing.accountEyebrow")}</p>
            <h2 id="landing-account-title" className="landing-benefit-title">
              {tSiteChrome(
                locale,
                isSignedIn ? "site.landing.accountSignedInTitle" : "site.landing.accountTitle",
              )}
            </h2>
            <p className="landing-benefit-body">
              {tSiteChrome(
                locale,
                isSignedIn ? "site.landing.accountSignedInBody" : "site.landing.accountBody",
              )}
            </p>
            {isSignedIn ? (
              <HoverPrefetchLink
                href="/studio"
                className="landing-primary-cta landing-account-cta"
                onClick={trackCta("account_continue_studio")}
              >
                {tSiteChrome(locale, "site.landing.accountContinueCta")}
                <ArrowRight size={15} aria-hidden />
              </HoverPrefetchLink>
            ) : (
              <Link href="/login?mode=signup" className="landing-primary-cta landing-account-cta" onClick={trackCta("account_signup")}>
                {tSiteChrome(locale, "site.landing.accountCta")}
              </Link>
            )}
          </div>
          <ul className="landing-benefit-list landing-account-list">
            <li>
              <div>
                <strong>{tSiteChrome(locale, "site.landing.accountItemProgressTitle")}</strong>
                <span>{tSiteChrome(locale, "site.landing.accountItemProgressBody")}</span>
              </div>
            </li>
            <li>
              <div>
                <strong>{tSiteChrome(locale, "site.landing.accountItemSpacedTitle")}</strong>
                <span>{tSiteChrome(locale, "site.landing.accountItemSpacedBody")}</span>
              </div>
            </li>
            <li>
              <div>
                <strong>{tSiteChrome(locale, "site.landing.accountItemSyncTitle")}</strong>
                <span>{tSiteChrome(locale, "site.landing.accountItemSyncBody")}</span>
              </div>
            </li>
          </ul>
        </section>

        {/* SIG-1773: trust strip — rounded-down counts from
            landing-stats.ts (documented production data) and the open
            sources behind them. Contact lives in the footer below. */}
        <section className="landing-wrap landing-trust landing-reveal" aria-labelledby="landing-trust-title">
          <h2 id="landing-trust-title" className="landing-benefit-title">
            {tSiteChrome(locale, "site.landing.trustTitle")}
          </h2>
          <ul className="landing-trust-list">
            <li>
              <strong>{tSiteChrome(locale, "site.landing.trustPuzzlesStat", trustVars)}</strong>
              <span>{tSiteChrome(locale, "site.landing.trustPuzzlesSource")}</span>
            </li>
            <li>
              <strong>{tSiteChrome(locale, "site.landing.trustExplorerStat", trustVars)}</strong>
              <span>{tSiteChrome(locale, "site.landing.trustExplorerSource")}</span>
            </li>
            <li>
              <strong>{tSiteChrome(locale, "site.landing.trustEngineStat")}</strong>
              <span>{tSiteChrome(locale, "site.landing.trustEngineSource")}</span>
            </li>
          </ul>
        </section>

        {/* SIG-1775: early-access FAQ — native <details>/<summary>, no JS,
            one H2; questions and answers are real text in the SSR HTML.
            Copy rules (site-chrome-strings.ts): free during early access
            only, no dates/prices; after early access a free plan stays
            with unlimited review + engine analysis, a paid plan with
            weekly-updated databases announced in advance by e-mail;
            account/progress kept; guest use is honest; who = Xadrez
            Digital / LEGAL_COMPANY. */}
        <section className="landing-wrap landing-faq landing-reveal" aria-labelledby="landing-faq-title">
          <div className="landing-faq-copy">
            <p className="landing-eyebrow">{tSiteChrome(locale, "site.landing.faqEyebrow")}</p>
            <h2 id="landing-faq-title" className="landing-benefit-title">
              {tSiteChrome(locale, "site.landing.faqTitle")}
            </h2>
            <p className="landing-faq-intro">{tSiteChrome(locale, "site.landing.faqIntro")}</p>
          </div>
          <div className="landing-faq-list">
            {faqItems.map((item) => {
              const answer = tSiteChrome(locale, item.answer, item.vars);
              const contact = item.vars?.contact;
              const contactIndex = contact ? answer.indexOf(contact) : -1;
              return (
                <details
                  key={item.question}
                  className="landing-faq-item"
                  onToggle={(e) => {
                    if (e.currentTarget.open && !openedFaqsRef.current.has(item.id)) {
                      openedFaqsRef.current.add(item.id);
                      trackFunnelEvent({ event: "faq_open", cta: item.id, path: "/", locale });
                    }
                  }}
                >
                  <summary className="landing-faq-summary">
                    {tSiteChrome(locale, item.question)}
                    <ChevronDown size={16} aria-hidden className="landing-faq-chevron" />
                  </summary>
                  <p className="landing-faq-answer">
                    {contact && contactIndex >= 0 ? (
                      <>
                        {answer.slice(0, contactIndex)}
                        <a href={`mailto:${contact}`} className="landing-faq-contact-link">
                          {contact}
                        </a>
                        {answer.slice(contactIndex + contact.length)}
                      </>
                    ) : (
                      answer
                    )}
                  </p>
                </details>
              );
            })}
          </div>
        </section>

        {/* SIG-1775: final call to action — repeats the primary action
            ("Abrir o Studio" → /studio, prefetch on intent) with the
            early-access note, inside a framed card like the mockup
            .frame. Fires cta_click with its own allow-listed id. */}
        <section className="landing-wrap landing-final landing-reveal" aria-labelledby="landing-final-title">
          <div className="landing-final-card">
            <h2 id="landing-final-title" className="landing-benefit-title landing-final-title">
              {tSiteChrome(locale, "site.landing.finalTitle")}
            </h2>
            <p className="landing-benefit-body landing-final-body">{tSiteChrome(locale, "site.landing.finalBody")}</p>
            <div className="landing-final-actions">
              <HoverPrefetchLink
                href="/studio"
                className="landing-primary-cta"
                onClick={trackCta("final_open_studio")}
              >
                {tSiteChrome(locale, "site.landing.openStudio")}
                <ArrowRight size={15} aria-hidden />
              </HoverPrefetchLink>
            </div>
            <p className="landing-access-note">{tSiteChrome(locale, "site.landing.heroFreeNote")}</p>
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
