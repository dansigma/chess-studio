"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { BookOpen, Compass, Cpu, Puzzle, type LucideIcon } from "lucide-react";
import { trackFunnelEvent } from "@/src/lib/analytics-reporter";
import type { CtaId } from "@/src/lib/analytics-events";
import type { CatalogCourse, CourseTheme } from "@/src/courses/types";
import { CourseCoverImg } from "@/src/courses/ui/CourseCoverImg";
import type { SiteLocale } from "@/src/i18n/locale";
import { tSiteChrome, type SiteChromeStringKey } from "@/src/i18n/site-chrome-strings";
import { usePreferencesStore } from "@/src/store/preferences-store";
import { buttonClasses } from "@/src/studio/ui/Button";
import { HoverPrefetchLink } from "@/src/site/HoverPrefetchLink";
import type { LandingCourseCardData } from "@/src/site/landing-course-labels";
import { SiteFooter } from "@/src/site/SiteFooter";
import { MAIN_CONTENT_ID } from "@/src/site/SkipLink";

// SIG-1713: the landing page at `/`, mounted by `app/page.tsx` under the
// site header and ISR-cached. SIG-1744: copy follows the saved locale
// from the preferences store (EN after hydration); the server render
// still uses the store's pt-BR default, so the indexable HTML crawlers
// fetch stays pt-BR (see page-metadata.ts). Landing strings live in the
// small site-chrome table, and course-card strings arrive precomputed
// for both locales from the server (landing-course-labels.ts), so
// neither the course dictionary nor the summary sanitizer ships in the
// `/` client bundle (SIG-1729).
const FEATURES: Array<{
  icon: LucideIcon;
  titleKey: SiteChromeStringKey;
  textKey: SiteChromeStringKey;
  href: string;
  /** SIG-1736: stable funnel CTA id (allow-listed server-side). */
  cta: CtaId;
}> = [
  {
    icon: Cpu,
    titleKey: "site.landing.featureStudioTitle",
    textKey: "site.landing.featureStudioText",
    href: "/studio",
    cta: "feature_studio",
  },
  {
    icon: Compass,
    titleKey: "site.landing.featureExplorerTitle",
    textKey: "site.landing.featureExplorerText",
    href: "/studio",
    cta: "feature_explorer",
  },
  {
    icon: BookOpen,
    titleKey: "site.landing.featureCoursesTitle",
    textKey: "site.landing.featureCoursesText",
    href: "/courses",
    cta: "feature_courses",
  },
  {
    icon: Puzzle,
    titleKey: "site.landing.featurePuzzlesTitle",
    textKey: "site.landing.featurePuzzlesText",
    href: "/puzzles",
    cta: "feature_puzzles",
  },
];

// Same per-theme backgrounds as CourseCoverFallback, inlined so importing
// that component does not drag the course catalog (and its dictionary)
// into the landing client bundle; the label text arrives precomputed.
const THEME_BACKGROUNDS: Record<CourseTheme, string> = {
  openings: "bg-studio-accent-soft text-studio-accent-text",
  strategy: "bg-studio-hover-strong text-studio-fg",
  tactics: "bg-studio-warning-bg text-studio-warning-fg",
  endgames: "bg-studio-selected text-studio-fg",
};

/** One published course on the landing: a lean card (cover, title,
 * summary, fit) linking to the course page. The catalog `CourseCard`
 * carries progress/skeleton states that only make sense logged-in.
 * Card strings/summary/cover are precomputed server-side for both
 * locales (landing-course-labels.ts); this client card only picks the
 * active locale's labels. */
function LandingCourseCard({
  course,
  locale,
  data,
}: {
  course: CatalogCourse;
  locale: SiteLocale;
  data: LandingCourseCardData;
}) {
  const href = `/courses/${encodeURIComponent(course.slug)}`;
  const labels = data.labels[locale];
  return (
    <article className="flex flex-col overflow-hidden rounded-xl border border-studio-border bg-studio-chrome hover:border-studio-border-strong">
      <div className="aspect-video bg-studio-hover">
        {data.cover ? (
          // SIG-1730: landing cards sit below the fold — responsive
          // variants, lazy-loaded, never preloaded.
          <CourseCoverImg
            coverUrl={data.cover}
            sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 320px"
            className="h-full w-full object-cover"
          />
        ) : (
          <div
            aria-hidden
            data-testid="course-cover-fallback"
            className={`flex h-full w-full items-center justify-center px-4 ${THEME_BACKGROUNDS[course.theme]}`}
          >
            <span className="line-clamp-2 text-center font-semibold text-title">{labels.coverLabel}</span>
          </div>
        )}
      </div>
      <div className="flex flex-1 flex-col p-5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex h-[18px] shrink-0 items-center rounded-[5px] bg-studio-accent-soft px-1.5 text-caption font-semibold text-studio-accent-text">
            {labels.level}
          </span>
        </div>
        <h3 className="mt-2 text-lg font-semibold text-studio-fg">
          <Link
            href={href}
            className="hover:underline"
            onClick={() => trackFunnelEvent({ event: "cta_click", cta: "course_card_title", locale })}
          >
            {course.title}
          </Link>
        </h3>
        {labels.by ? <p className="mt-1 text-caption text-studio-muted">{labels.by}</p> : null}
        <p className="mt-2 line-clamp-2 text-body text-studio-muted">{data.summaryText}</p>
        <div className="mt-4 text-caption text-studio-faint">
          {labels.counts}
          {labels.duration ? ` · ${labels.duration}` : null}
        </div>
        <div className="mt-auto pt-4">
          <Link
            href={href}
            aria-label={labels.startAria}
            className={buttonClasses({ variant: "primary", block: true })}
            onClick={() => trackFunnelEvent({ event: "cta_click", cta: "course_card", locale })}
          >
            {labels.start}
          </Link>
        </div>
      </div>
    </article>
  );
}

export function LandingPage({
  courses,
  cardData,
}: {
  courses: readonly CatalogCourse[];
  /** Server-precomputed card data per course id (landing-course-labels.ts). */
  cardData: Record<string, LandingCourseCardData>;
}) {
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
    <div className="min-h-screen bg-studio-bg text-studio-fg">
      <main id={MAIN_CONTENT_ID} tabIndex={-1} className="outline-none">
        <section className="mx-auto max-w-5xl px-4 pt-12 pb-10 sm:px-6 sm:pt-16">
          <h1 className="max-w-3xl text-3xl font-semibold tracking-tight sm:text-4xl">
            {tSiteChrome(locale, "site.landing.heroTitle")}
          </h1>
          <p className="mt-4 max-w-2xl text-body leading-relaxed text-studio-muted">
            {tSiteChrome(locale, "site.landing.heroBody")}
          </p>
          <div className="mt-6 flex flex-wrap items-center gap-3">
            {/* SIG-1728: heavy routes prefetch on intent only, not on load. */}
            <HoverPrefetchLink href="/studio" className={buttonClasses({ variant: "primary" })} onClick={trackCta("hero_open_studio")}>
              {tSiteChrome(locale, "site.landing.openStudio")}
            </HoverPrefetchLink>
            <Link href="/courses" className={buttonClasses({ variant: "secondary" })} onClick={trackCta("hero_courses")}>
              {tSiteChrome(locale, "site.landing.viewCourses")}
            </Link>
            <HoverPrefetchLink href="/puzzles" className={buttonClasses({ variant: "secondary" })} onClick={trackCta("hero_puzzles")}>
              {tSiteChrome(locale, "site.landing.trainPuzzles")}
            </HoverPrefetchLink>
          </div>
        </section>

        <section
          aria-label={tSiteChrome(locale, "site.landing.featuresLabel")}
          className="border-t border-studio-border"
        >
          <div className="mx-auto grid max-w-5xl grid-cols-1 gap-4 px-4 py-10 sm:grid-cols-2 sm:px-6 lg:grid-cols-4">
            {FEATURES.map(({ icon: Icon, titleKey, textKey, href, cta }) => {
              // SIG-1728: Studio/Puzzles feature cards prefetch on intent only.
              const FeatureLink =
                href === "/studio" || href === "/puzzles" ? HoverPrefetchLink : Link;
              return (
                <FeatureLink
                  key={titleKey}
                  href={href}
                  className="block rounded-xl border border-studio-border bg-studio-chrome p-5 hover:border-studio-border-strong"
                  onClick={trackCta(cta)}
                >
                  <Icon size={20} aria-hidden className="text-studio-accent-text" />
                  <h2 className="mt-3 text-body font-semibold">
                    {tSiteChrome(locale, titleKey)}
                  </h2>
                  <p className="mt-1.5 text-body leading-relaxed text-studio-muted">
                    {tSiteChrome(locale, textKey)}
                  </p>
                </FeatureLink>
              );
            })}
          </div>
        </section>

        {courses.length > 0 ? (
          <section aria-labelledby="landing-courses-heading" className="border-t border-studio-border">
            <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <h2 id="landing-courses-heading" className="text-2xl font-semibold tracking-tight">
                  {tSiteChrome(locale, "site.landing.publishedCourses")}
                </h2>
                <Link href="/courses" className="inline-flex min-h-6 items-center text-body text-studio-accent-text hover:underline" onClick={trackCta("courses_view_all")}>
                  {tSiteChrome(locale, "site.landing.viewAllCourses")}
                </Link>
              </div>
              <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {courses.map((course) => (
                  <LandingCourseCard
                    key={course.id}
                    course={course}
                    locale={locale}
                    data={cardData[course.id]}
                  />
                ))}
              </div>
            </div>
          </section>
        ) : null}
      </main>

      {/* SIG-1743: the shared site footer (Courses, Puzzles, Studio,
          Contact, Terms, Privacy) replaces the landing-only legal pair. */}
      <SiteFooter />
    </div>
  );
}
