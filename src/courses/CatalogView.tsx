"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { loginHref } from "@/src/lib/auth/redirect-path";
import { createBrowserSupabase } from "@/src/lib/supabase/client";
import { CatalogFilters } from "./ui/CatalogFilters";
import {
  EMPTY_CATALOG_QUERY,
  filterCatalog,
  parseCatalogQuery,
  serializeCatalogQuery,
  type CatalogQuery,
} from "./catalog-filter";
import { tCourse } from "@/src/i18n/course-strings";
import { SiteFooter } from "@/src/site/SiteFooter";
import { CourseChrome } from "./CourseChrome";
import { MAIN_CONTENT_ID } from "@/src/site/SkipLink";
import { usePreferencesStore } from "@/src/store/preferences-store";
import type { CatalogCourse } from "./types";
import { BetaRail } from "./ui/BetaRail";
import { ContinueRail } from "./ui/ContinueRail";
import { DifficultMoves } from "./ui/DifficultMoves";
import { CourseCard } from "./ui/CourseCard";
import { projectMoveProgress } from "./move-progress";
import { hasStartedLine } from "./progress";
import { useCourseData } from "./use-courses";

export function CatalogView({ courses }: { courses: CatalogCourse[] }) {
  const locale = usePreferencesStore((state) => state.locale);
  const { progress, moveProgress, admin, isAdmin, ready, signedIn, source } = useCourseData();
  // SIG-1356: the filters live in the address. They are read on mount (not
  // with useSearchParams) so the static page still prerenders the full grid
  // instead of an empty Suspense fallback. Local state keeps typing responsive.
  const [query, setQuery] = useState<CatalogQuery>(EMPTY_CATALOG_QUERY);
  useEffect(() => {
    const readUrl = () => setQuery(parseCatalogQuery(new URLSearchParams(window.location.search)));
    readUrl();
    window.addEventListener("popstate", readUrl);
    return () => window.removeEventListener("popstate", readUrl);
  }, []);
  const [positionResult, setPositionResult] = useState<{ key: string; matches: ReadonlySet<string> | null } | null>(null);
  const position = query.position;
  useEffect(() => {
    if (!position) return;
    const controller = new AbortController();
    void (async () => {
      const result = await createBrowserSupabase()?.rpc("courses_with_position", { fen_key: position })
        .abortSignal(controller.signal);
      if (!controller.signal.aborted) {
        setPositionResult({ key: position, matches: result?.data ? new Set(result.data) : null });
      }
    })();
    return () => controller.abort();
  }, [position]);
  const projections = useMemo(
    () => new Map(courses.map((course) => [course.id, projectMoveProgress(progress, moveProgress?.[course.id], course.id)])),
    [courses, moveProgress, progress],
  );
  const started = useMemo(() => new Set(courses
    .filter((course) => course.variationIds.some((id) => hasStartedLine(projections.get(course.id)?.[id])))
    .map(({ id }) => id)), [courses, projections]);
  const result = positionResult?.key === position ? positionResult : null;
  const loading = Boolean((position && !result) || (query.mine && !ready));
  const positionError = result?.matches === null;
  const visible = filterCatalog(courses, query, { started, matches: result?.matches ?? undefined });
  // SIG-1721: the sign-in link returns here with the active filters, so the
  // signed-in catalog reopens exactly as the guest left it.
  const catalogQuery = serializeCatalogQuery(query);
  const signInHref = loginHref(`/courses${catalogQuery ? `?${catalogQuery}` : ""}`);
  const updateQuery = (next: CatalogQuery) => {
    setQuery(next);
    const qs = serializeCatalogQuery(next);
    const { pathname, hash } = window.location;
    window.history.replaceState(null, "", `${pathname}${qs ? `?${qs}` : ""}${hash}`);
  };

  return (
    <div className="min-h-full bg-studio-bg">
      <CourseChrome admin={admin} isAdmin={isAdmin} />
      <main id={MAIN_CONTENT_ID} tabIndex={-1} className="mx-auto max-w-5xl px-6 py-8 outline-none">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold text-studio-fg">{tCourse(locale, "course.catalog.heading")}</h1>
            <p className="mt-2 max-w-2xl text-body text-studio-muted">
              {tCourse(locale, "course.catalog.intro")}
            </p>
          </div>
        </div>
        <ContinueRail courses={courses} progress={progress} moveProgress={moveProgress} locale={locale} ready={ready} signedIn={signedIn} />
        <BetaRail locale={locale} ready={ready} signedIn={signedIn} />
        {ready && moveProgress ? <DifficultMoves courses={courses} progress={moveProgress} locale={locale} /> : null}
        <CatalogFilters locale={locale} query={query} onChange={updateQuery} />
        {ready && !signedIn ? (
          <p className="mt-3 text-caption text-studio-muted">
            <Link href={signInHref} className="inline-block min-h-6 min-w-6 text-studio-accent-text underline underline-offset-2">
              {tCourse(locale, "course.common.signIn")}
            </Link>{" "}
            {tCourse(locale, "course.catalog.signinSuffix")}
          </p>
        ) : null}
        {signedIn && source === "browser" ? (
          <p className="mt-3 text-caption text-studio-warning-fg">{tCourse(locale, "course.catalog.browserOnly")}</p>
        ) : null}
        <div className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {loading ? (
            <p role="status" className="text-body text-studio-muted">{tCourse(locale, "course.catalog.loadingResults")}</p>
          ) : positionError ? (
            <p role="alert" className="text-body text-studio-warning-fg">{tCourse(locale, "course.catalog.position.error")}</p>
          ) : courses.length === 0 ? (
            <p className="text-body text-studio-muted">{tCourse(locale, "course.catalog.empty")}</p>
          ) : visible.length === 0 ? (
            <div className="sm:col-span-2 lg:col-span-3">
              <p className="text-body text-studio-muted">{tCourse(locale, "course.catalog.noResults")}</p>
              <button
                type="button"
                onClick={() => updateQuery(EMPTY_CATALOG_QUERY)}
                className="mt-3 rounded-lg border border-studio-border bg-studio-chrome px-3 py-2 text-body text-studio-fg hover:border-studio-border-strong"
              >
                {tCourse(locale, "course.catalog.clearFilters")}
              </button>
            </div>
          ) : null}
          {!loading && !positionError && visible.map((course, index) => (
            // SIG-1730: only the first card's cover can be above the fold.
            <CourseCard key={course.id} course={course} locale={locale} progress={projections.get(course.id) ?? {}} ready={ready} isAdmin={isAdmin} priority={index === 0} />
          ))}
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
