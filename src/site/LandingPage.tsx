"use client";

import { GamePreview, LandingPuzzle } from "./LandingDemo";
import Link from "next/link";
import { useEffect, useRef } from "react";
import {
  ArrowRight,
  ChevronDown,
  Bot,
  Database,
  Puzzle,
  Cpu,
  BookOpen,
  ScanSearch,
  Repeat2,
  Target,
  Check,
} from "lucide-react";
import { trackFunnelEvent } from "@/src/lib/analytics-reporter";
import type { CtaId, FaqId } from "@/src/lib/analytics-events";
import { LEGAL_COMPANY } from "@/src/lib/legal/config";
import { tSiteChrome, type SiteChromeStringKey } from "@/src/i18n/site-chrome-strings";
import { LANDING_PUZZLE_FLOOR, landingTrustVars } from "@/src/site/landing-stats";
import { usePreferencesStore } from "@/src/store/preferences-store";
import { HoverPrefetchLink } from "@/src/site/HoverPrefetchLink";
import { SiteFooter } from "@/src/site/SiteFooter";
import { MAIN_CONTENT_ID } from "@/src/site/SkipLink";

const DATABASE_SHOWCASES: ReadonlyArray<{
  src: string;
  altKey: SiteChromeStringKey;
  titleKey: SiteChromeStringKey;
  bodyKey: SiteChromeStringKey;
  useTrustVars?: boolean;
}> = [
  {
    src: "/landing/database-book-w694",
    altKey: "site.landing.databaseBookImageAlt",
    titleKey: "site.landing.databaseBookTitle",
    bodyKey: "site.landing.databaseBookBody",
    useTrustVars: true,
  },
  {
    src: "/landing/database-games-w694",
    altKey: "site.landing.databaseGamesImageAlt",
    titleKey: "site.landing.databaseGamesTitle",
    bodyKey: "site.landing.databaseGamesBody",
  },
];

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
    const belowFold = [...sections].filter((el) => el.getBoundingClientRect().top >= window.innerHeight);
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
  const en = locale === "en";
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
    {
      id: "faq_progress",
      question: "site.landing.faqProgressQuestion",
      answer: "site.landing.faqProgressAnswer",
    },
    {
      id: "faq_account",
      question: "site.landing.faqAccountQuestion",
      answer: "site.landing.faqAccountAnswer",
    },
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
                <Link href="/courses" className="landing-secondary-link" onClick={trackCta("hero_courses")}>
                  <BookOpen size={17} aria-hidden />
                  {tSiteChrome(locale, "site.landing.viewCourses")}
                </Link>
              </div>
              <p className="landing-access-note">
                <Check size={15} aria-hidden />
                {tSiteChrome(locale, "site.landing.heroFreeNote")}
              </p>
            </div>
            {/* Sample position before 16.Nxe6. Stockfish 19 lite depth 16 (+793 cp)
                and Pinokio base at 1600/1600 with eight plies of history (71.4%). */}
            <figure className="xd-scene">
              {/* eslint-disable-next-line @next/next/no-img-element -- transparent, pre-encoded render shared by Next and Vinext */}
              <img
                src="/landing/sicilian.webp"
                width={1800}
                height={1440}
                fetchPriority="high"
                alt={tSiteChrome(locale, "site.landing.heroImageAlt")}
              />
              <svg className="xd-arrow" viewBox="0 0 1000 800" aria-hidden="true">
                <path d="M470 380 L578 328" stroke="#2887ff" strokeWidth="17" strokeLinecap="round" />
                <path
                  d="M606 315 L548 312 L571 358 Z"
                  fill="#2887ff"
                  stroke="#2887ff"
                  strokeLinejoin="round"
                  strokeWidth="5"
                />
              </svg>
              <div className="xd-eval">
                <b>+7.93</b>
              </div>
              <figcaption className="xd-pin">
                <div>
                  <Bot aria-hidden /> Pinokio <small>1600 Elo</small>
                </div>
                <p>
                  {en ? "At 1600, I’d play " : "Com 1600, eu jogaria "}
                  <strong>{en ? "16.Nxe6!" : "16.Cxe6!"}</strong>{" "}
                  {en
                    ? "The knight forks the queen and rook."
                    : "O cavalo ataca a dama e a torre ao mesmo tempo."}
                </p>
                <aside>
                  <span>{en ? "Sicilian Defense" : "Defesa Siciliana"}</span>
                  <b>71% · {en ? "move probability" : "probabilidade"}</b>
                </aside>
              </figcaption>
            </figure>
          </div>
        </section>

        <section className="landing-wrap xd-stats" aria-labelledby="landing-trust-title">
          <h2 className="sr-only" id="landing-trust-title">
            {tSiteChrome(locale, "site.landing.trustTitle")}
          </h2>
          <div>
            <Database />
            <p>
              <strong>{trustVars.millions}M+</strong>
              {tSiteChrome(locale, "site.landing.trustExplorerSource")}
            </p>
          </div>
          <div>
            <Puzzle />
            <p>
              <strong>{LANDING_PUZZLE_FLOOR / 1000}k+</strong>
              {en ? "puzzles " : "exercícios "}
              {tSiteChrome(locale, "site.landing.trustPuzzlesSource")}
            </p>
          </div>
          <div>
            <Cpu />
            <p>
              <strong>Stockfish + Pinokio</strong>
              {en ? "Analysis in your browser" : "Análise direto no navegador"}
            </p>
          </div>
        </section>

        <section
          className="landing-wrap landing-benefit xd-import landing-reveal"
          aria-labelledby="landing-review-title"
        >
          <div className="landing-benefit-copy">
            <p className="landing-eyebrow">{tSiteChrome(locale, "site.landing.reviewEyebrow")}</p>
            <h2 id="landing-review-title" className="landing-benefit-title">
              {tSiteChrome(locale, "site.landing.reviewTitle")}
            </h2>
            <p className="landing-benefit-body">{tSiteChrome(locale, "site.landing.reviewBody")}</p>
            <GamePreview locale={locale} />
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
            <HoverPrefetchLink
              href="/studio"
              className="landing-benefit-link"
              onClick={trackCta("benefit_review")}
            >
              {tSiteChrome(locale, "site.landing.reviewCta")}
              <ArrowRight size={15} aria-hidden />
            </HoverPrefetchLink>
          </div>
        </section>

        <section className="landing-wrap xd-flow landing-reveal">
          <p className="landing-eyebrow">{en ? "Spaced repetition" : "Repetição espaçada"}</p>
          <h2 className="landing-benefit-title">
            {en ? "Your mistakes become your training." : "Seus erros viram treino."}
          </h2>
          <ol>
            <li>
              <ScanSearch />
              <strong>{en ? "Find the blunder" : "Encontre o erro"}</strong>
              {en
                ? "Stockfish spots the move that changed the game."
                : "O Stockfish identifica o lance que mudou a partida."}
            </li>
            <li>
              <Target />
              <strong>{en ? "Replay the position" : "Refaça o lance"}</strong>
              {en
                ? "The position becomes a puzzle automatically. Find the tactic you missed."
                : "A posição vira um exercício automaticamente. Encontre a tática que passou batida."}
            </li>
            <li>
              <Repeat2 />
              <strong>{en ? "Review at intervals" : "Revise no tempo certo"}</strong>
              {en
                ? "Solve it again after a break. Correct answers space out the next reviews."
                : "Resolva de novo depois de uma pausa. A cada acerto, o intervalo aumenta."}
            </li>
          </ol>
        </section>

        <section
          className="landing-wrap landing-benefit landing-benefit-flip landing-reveal"
          aria-labelledby="landing-puzzles-title"
        >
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
          <LandingPuzzle locale={locale} />
        </section>

        {/* SIG-1773: live broadcasts, full-width (title + text side by
            side, wide framed screenshot below; phones crop to one board).
            Facts verified in src/studio/live (MAX_LIVE_BOARDS = 6); no
            win chances until SIG-1777 ships. */}
        <section
          className="landing-wrap landing-benefit landing-benefit-wide landing-reveal"
          aria-labelledby="landing-live-title"
        >
          <div className="landing-wide-copy">
            <div>
              <p className="landing-eyebrow">{tSiteChrome(locale, "site.landing.liveEyebrow")}</p>
              <h2 id="landing-live-title" className="landing-benefit-title">
                {tSiteChrome(locale, "site.landing.liveTitle")}
              </h2>
            </div>
            <div>
              <p className="landing-benefit-body landing-wide-body">
                {tSiteChrome(locale, "site.landing.liveBody")}
              </p>
              <div className="landing-chip-row">
                <span className="landing-chip landing-chip-live">
                  {tSiteChrome(locale, "site.landing.liveChipLive")}
                </span>
                <span className="landing-chip">{tSiteChrome(locale, "site.landing.liveChipBoards")}</span>
                <span className="landing-chip">{tSiteChrome(locale, "site.landing.liveChipStandings")}</span>
                <span className="landing-chip">{tSiteChrome(locale, "site.landing.liveChipEval")}</span>
              </div>
              <HoverPrefetchLink
                href="/studio?view=live"
                className="landing-benefit-link"
                onClick={trackCta("benefit_live")}
              >
                {tSiteChrome(locale, "site.landing.liveCta")}
                <ArrowRight size={15} aria-hidden />
              </HoverPrefetchLink>
            </div>
          </div>
          <figure className="landing-frame landing-live-frame">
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

        {/* SIG-1786: Base Xadrez Digital & Pergunte ao Mestre. The count
            interpolates {millions} from landing-stats.ts (never hardcoded);
            two static 694×531 captures of the real Studio panels
            (public/landing/database-{book,games}-w694.{avif,webp}; recapture
            if those Studio panels change), with <p> card titles to keep the
            section heading outline flat. */}
        <section
          className="landing-wrap landing-benefit landing-benefit-wide landing-reveal"
          aria-labelledby="landing-database-title"
        >
          <div className="landing-wide-copy">
            <div>
              <p className="landing-eyebrow">{tSiteChrome(locale, "site.landing.databaseEyebrow")}</p>
              <h2 id="landing-database-title" className="landing-benefit-title">
                {tSiteChrome(locale, "site.landing.databaseTitle", trustVars)}
              </h2>
            </div>
            <div>
              <p className="landing-benefit-body landing-wide-body">
                {tSiteChrome(locale, "site.landing.databaseBody")}
              </p>
              <div className="landing-chip-row">
                <span className="landing-chip">{tSiteChrome(locale, "site.landing.databaseChipBook")}</span>
                <span className="landing-chip">{tSiteChrome(locale, "site.landing.databaseChipGames")}</span>
                <span className="landing-chip">
                  {tSiteChrome(locale, "site.landing.databaseChipRepertoire")}
                </span>
                <span className="landing-chip">
                  {tSiteChrome(locale, "site.landing.databaseChipAskMaster")}
                </span>
              </div>
              <HoverPrefetchLink
                href="/studio"
                className="landing-benefit-link"
                onClick={trackCta("benefit_database")}
              >
                {tSiteChrome(locale, "site.landing.databaseCta")}
                <ArrowRight size={15} aria-hidden />
              </HoverPrefetchLink>
            </div>
          </div>
          <div className="landing-database-grid">
            {DATABASE_SHOWCASES.map((showcase) => (
              <div key={showcase.src} className="landing-database-showcase">
                <figure className="landing-frame">
                  <div className="landing-database-window">
                    <picture>
                      <source
                        type="image/avif"
                        srcSet={`${showcase.src}.avif 694w`}
                        sizes="(max-width: 900px) calc(100vw - 40px), 46vw"
                      />
                      <source
                        type="image/webp"
                        srcSet={`${showcase.src}.webp 694w`}
                        sizes="(max-width: 900px) calc(100vw - 40px), 46vw"
                      />
                      <img
                        src={`${showcase.src}.webp`}
                        width={694}
                        height={531}
                        loading="lazy"
                        decoding="async"
                        alt={tSiteChrome(
                          locale,
                          showcase.altKey,
                          showcase.useTrustVars ? trustVars : undefined,
                        )}
                      />
                    </picture>
                  </div>
                </figure>
                <div className="landing-database-caption">
                  <p className="landing-database-card-title">{tSiteChrome(locale, showcase.titleKey)}</p>
                  <p className="landing-database-card-body">{tSiteChrome(locale, showcase.bodyKey)}</p>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* SIG-1773: why create an account — saved progress, spaced
            review, sync across devices (all shipped account features). */}
        <section
          className="landing-wrap landing-benefit landing-reveal"
          aria-labelledby="landing-account-title"
        >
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
              <Link
                href="/login?mode=signup"
                className="landing-primary-cta landing-account-cta"
                onClick={trackCta("account_signup")}
              >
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

        <section className="landing-wrap xd-voices landing-reveal">
          <h2 className="landing-eyebrow">
            {en
              ? "Illustrative reviews · Brazilian players"
              : "Depoimentos ilustrativos · jogadores brasileiros"}
          </h2>
          <figure>
            <blockquote>
              {en
                ? "“I entered Saturday’s game from my scoresheet. The exchange I blamed for the loss was fine. I’d missed a fork three moves earlier.”"
                : "“Passei a partida de sábado da planilha pro Studio. A troca que eu achei que tinha perdido o jogo era boa. Deixei passar um garfo três lances antes.”"}
            </blockquote>
            <figcaption>
              {en ? "Club player · Curitiba, PR" : "Enxadrista de clube · Curitiba, PR"}
            </figcaption>
          </figure>
          <figure>
            <blockquote>
              {en
                ? "“I play 10+0 after work. Before the next game, I redo two positions from yesterday’s games. That fits my schedule.”"
                : "“Jogo 10+0 depois do trabalho. Antes de entrar na fila, refaço duas posições das partidas de ontem. Isso cabe na minha rotina.”"}
            </blockquote>
            <figcaption>
              {en ? "Online rapid player · Recife, PE" : "Jogador de rápidas online · Recife, PE"}
            </figcaption>
          </figure>
        </section>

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

        <section className="landing-wrap landing-final landing-reveal" aria-labelledby="landing-final-title">
          <div className="landing-final-card">
            <h2 id="landing-final-title" className="landing-benefit-title landing-final-title">
              {tSiteChrome(locale, "site.landing.finalTitle")}
            </h2>
            <p className="landing-benefit-body landing-final-body">
              {tSiteChrome(locale, "site.landing.finalBody")}
            </p>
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
