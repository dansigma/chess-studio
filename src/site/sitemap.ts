// SIG-1707: pure sitemap/robots builders for the metadata routes in
// app/sitemap.ts and app/robots.ts. No Supabase or Next imports here, so
// the URL policy is unit-testable on its own: apex-host absolute URLs,
// static public pages plus published course pages — and, since SIG-1714,
// lesson pages of published FREE courses only (their text is
// server-rendered). Never lessons of premium/paid courses, redirects,
// noindex, or private routes.

import { isPublishedCourse } from "@/src/courses/catalog";

export const SITE_URL = "https://xadrez.digital" as const;

export const SITEMAP_URL = `${SITE_URL}/sitemap.xml` as const;

/**
 * Non-page paths only: crawlers must still be able to fetch noindex pages
 * (/login, /admin, /courses/admin, /shared/, /coach-invite/, /media/…) to
 * see their noindex directive, so those stay out of this list.
 */
export const ROBOTS_DISALLOW_PATHS = ["/api/", "/auth/", "/engine/", "/book/"] as const;

/** Public static routes. `/` first (SIG-1713: the indexable landing page). */
export const STATIC_SITEMAP_PATHS = [
  "/",
  "/studio",
  "/courses",
  "/puzzles",
  "/privacidade",
  "/termos",
] as const;

export type SitemapEntry = {
  url: string;
  lastModified?: string;
};

export type SitemapCourseInput = {
  slug: string;
  /** SIG-1050: status is the source of truth when present. */
  status?: string | null;
  published_at?: string | Date | null;
  updated_at?: string | Date | null;
  /** SIG-1714: lesson URLs are emitted only for the free tier (absent
   * reads as free, mirroring toCourse's legacy default). */
  access_tier?: string | null;
  /** SIG-1714: lesson (variation) ids from the public outline. */
  variationIds?: readonly string[];
};

/** Same rule as the course pages (status wins, published_at fallback). */
function isPublished(input: SitemapCourseInput): boolean {
  const publishedAt = input.published_at instanceof Date ? input.published_at.toISOString() : input.published_at || null;
  return isPublishedCourse({ status: input.status, published_at: publishedAt });
}

function toLastModified(value: string | Date | null | undefined): string | undefined {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? undefined : value.toISOString();
  }
  if (typeof value === "string" && value.trim() !== "" && !Number.isNaN(Date.parse(value))) {
    return value;
  }
  return undefined;
}

/** A path segment that cannot mint or escape a lesson-style URL. */
function isPathSegment(value: string): boolean {
  return value !== "" && value !== "." && value !== ".." && !value.includes("/") && !value.includes("\\");
}

/**
 * Builds the sitemap entries: the static public routes on the apex host,
 * then one entry per published course plus — for published FREE courses
 * only (SIG-1714) — one entry per lesson (`/courses/[slug]/[variationId]`,
 * ids from the public outline). Premium/paid lessons never appear.
 * `lastModified` prefers `updated_at` and falls back to `published_at`.
 */
export function buildSitemapEntries(
  courses: readonly SitemapCourseInput[] = [],
): SitemapEntry[] {
  const entries: SitemapEntry[] = STATIC_SITEMAP_PATHS.map((path) => ({
    url: `${SITE_URL}${path}`,
  }));
  const seen = new Set<string>();
  const seenLessons = new Set<string>();
  for (const course of courses) {
    if (!isPublished(course)) continue;
    const slug = course.slug.trim();
    // A slug containing a path separator would mint a lesson-style URL.
    if (!isPathSegment(slug)) {
      continue;
    }
    if (seen.has(slug)) continue;
    seen.add(slug);
    const lastModified =
      toLastModified(course.updated_at) ?? toLastModified(course.published_at);
    entries.push({
      url: `${SITE_URL}/courses/${encodeURIComponent(slug)}`,
      ...(lastModified ? { lastModified } : {}),
    });
    // SIG-1714: free tier only (absent tier reads free, like toCourse).
    if (course.access_tier == null || course.access_tier === "free") {
      for (const rawId of course.variationIds ?? []) {
        const variationId = rawId.trim();
        if (!isPathSegment(variationId)) continue;
        const path = `/courses/${encodeURIComponent(slug)}/${encodeURIComponent(variationId)}`;
        if (seenLessons.has(path)) continue;
        seenLessons.add(path);
        entries.push({
          url: `${SITE_URL}${path}`,
          ...(lastModified ? { lastModified } : {}),
        });
      }
    }
  }
  return entries;
}
