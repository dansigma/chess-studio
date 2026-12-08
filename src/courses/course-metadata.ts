// SIG-1710: metadata for the public course and lesson routes, extracted
// from the page components so the branch policy is unit-testable without
// loading the client component trees. `generateMetadata` in
// app/courses/[slug]/page.tsx and app/courses/[slug]/[variationId]/page.tsx
// delegates here.
//
// Policy: a published course/line gets canonical + full OG/Twitter via
// buildPageMetadata (cover as og:image when present, `images` omitted so
// the default OG image applies otherwise). The not-found branches stay
// noindex and emit neither canonical nor og:url — the root layout carries
// neither, so returning only title + robots is enough.

import type { Metadata } from "next";
import { loadCourse } from "./load-course";
import { courseSummaryText } from "./description";
import { findVariation } from "./store";
import { buildPageMetadata } from "@/src/site/page-metadata";
import type { Course } from "./types";

const FALLBACK_DESCRIPTION = "Estude este curso lance a lance com a explicação ao lado do tabuleiro.";

export async function coursePageMetadata(slug: string): Promise<Metadata> {
  let course: Course | null = null;
  try {
    ({ course } = await loadCourse(slug));
  } catch {
    course = null;
  }
  if (!course) {
    // The page may still render an archived course for enrolled students
    // (client fallback), so never index the empty case.
    return { title: "Curso não encontrado", robots: { index: false, follow: false } };
  }
  return buildPageMetadata({
    title: course.title,
    description: courseSummaryText(course.summary) || FALLBACK_DESCRIPTION,
    path: `/courses/${encodeURIComponent(course.slug)}`,
    // The cover (absolute https or site-relative /media/…, resolved
    // against metadataBase) becomes the social image when present.
    images: course.coverUrl ? [course.coverUrl] : undefined,
  });
}

export async function lessonPageMetadata(slug: string, variationId: string): Promise<Metadata> {
  let course: Course | null = null;
  try {
    ({ course } = await loadCourse(slug));
  } catch {
    course = null;
  }
  const found = course ? findVariation(course, variationId) : null;
  if (!course || !found) {
    return { title: "Linha não encontrada", robots: { index: false, follow: false } };
  }
  return buildPageMetadata({
    title: `${found.variation.title} · ${course.title}`,
    description: courseSummaryText(course.summary) || FALLBACK_DESCRIPTION,
    path: `/courses/${encodeURIComponent(course.slug)}/${encodeURIComponent(variationId)}`,
    // Lessons share the course cover as their social image.
    images: course.coverUrl ? [course.coverUrl] : undefined,
  });
}
