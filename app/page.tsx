import type { Metadata } from "next";
import {
  COURSE_SELECT_FIELDS,
  isMissingSchemaError,
  isPublishedCourse,
  toCatalogCourses,
  toCourse,
} from "@/src/courses/catalog";
import type { CatalogCourse, Course } from "@/src/courses/types";
import { createPublicServerSupabase } from "@/src/lib/supabase/server";
import { LandingPage } from "@/src/site/LandingPage";
import { landingCourseCardDataById } from "@/src/site/landing-course-labels";
import { buildPageMetadata } from "@/src/site/page-metadata";
import { SITE_NAME } from "@/src/site/sections";
import { SiteHeader } from "@/src/site/SiteHeader";

// SIG-1713: `/` is a real pt-BR landing page instead of a 307 to `/studio` —
// it is the only URL Google has indexed, and it now carries indexable
// content. The fetch uses the cookie-free public client (no `cookies()` or
// session read in the render path, and no redirect for signed-in users), so
// the route stays statically renderable; `revalidate` keeps newly published
// courses appearing within the window.
export const revalidate = 300;

const LANDING_COURSE_LIMIT = 6;

const LANDING_TITLE = `${SITE_NAME} – análise de xadrez com engine`;

// Full canonical + Open Graph/Twitter block from the shared helper (SIG-1710);
// the title is absolute so the root template does not append the name again.
// SIG-1771: the home og:image is the Studio product screenshot
// (`npm run screenshots:landing` regenerates it), replacing the generic
// file-based `app/opengraph-image.png` fallback for `/` only.
export const metadata: Metadata = {
  ...buildPageMetadata({
    title: LANDING_TITLE,
    description:
      "Estúdio de análise de xadrez com engine e explorador de aberturas, além de cursos completos e exercícios de tática.",
    path: "/",
    images: [
      {
        url: "/landing/og-image.jpg",
        width: 1200,
        height: 630,
        type: "image/jpeg",
        alt: "Studio do Xadrez Digital analisando Sindarov contra Gukesh: tabuleiro, linhas do Stockfish, lances humanos, notação e a Base Xadrez Digital.",
      },
    ],
  }),
  title: { absolute: LANDING_TITLE },
};

/**
 * Published courses for the landing highlight, via the same public query
 * pattern as the catalog (`status = 'published'`, then the canonical
 * row → Course mapping). Degrades to no course section when Supabase is
 * unconfigured/unreachable — the landing itself must never 500 over it.
 */
async function loadPublishedCourses(): Promise<CatalogCourse[]> {
  const supabase = createPublicServerSupabase();
  if (!supabase) {
    return [];
  }
  try {
    const { data, error } = await supabase
      .from("courses")
      .select(COURSE_SELECT_FIELDS)
      .eq("status", "published")
      // Newest first, capped: the landing highlights courses, the catalog lists them all.
      .order("published_at", { ascending: false })
      .limit(LANDING_COURSE_LIMIT);
    if (error) {
      if (!isMissingSchemaError(error)) {
        console.error("[landing] Published courses could not be loaded:", error.message);
      }
      return [];
    }
    const published: Course[] = [];
    for (const row of data ?? []) {
      const course = toCourse(row);
      // SIG-861: RLS already returns only published rows to anon, but belt
      // and suspenders — never highlight a draft on the landing.
      if (course && isPublishedCourse(course)) {
        published.push(course);
      }
    }
    return toCatalogCourses(published);
  } catch (cause) {
    console.error("[landing] Published courses could not be loaded:", cause);
    return [];
  }
}

export default async function Home() {
  const courses = await loadPublishedCourses();
  return (
    <>
      {/* SIG-1743: the landing shows the full "Xadrez Digital" wordmark on
          mobile too, not just the icon. */}
      <SiteHeader showFullBrand />
      {/* SIG-1744: card strings precomputed server-side for both locales
          so the course dictionary stays out of the `/` client bundle. */}
      <LandingPage courses={courses} cardData={landingCourseCardDataById(courses)} />
    </>
  );
}
