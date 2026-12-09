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
import { normalizeQualityCompare } from "./quality";
import { findVariation } from "./store";
import { buildPageMetadata, type PageMetadataImage } from "@/src/site/page-metadata";
import { courseCoverOgImage } from "./media";
import type { Course } from "./types";

const FALLBACK_DESCRIPTION = "Estude este curso lance a lance com a explicação ao lado do tabuleiro.";

/**
 * SIG-1719: a summary that merely repeats the course title (flagged by
 * `courseQualityWarnings` in the admin checklist) would make every meta
 * description just echo the <title>; use the generated fallback instead.
 * The comparison reuses quality.ts's: plain summary text, case- and
 * whitespace-insensitive.
 */
function courseMetaDescription(course: Course): string {
  const summary = courseSummaryText(course.summary);
  if (!summary || normalizeQualityCompare(summary) === normalizeQualityCompare(course.title)) {
    return FALLBACK_DESCRIPTION;
  }
  return summary;
}

/**
 * SIG-1730: social images for a course/lesson. An uploaded cover has a
 * derived 1200×630 og variant (media.ts) so `summary_large_image`
 * previews stop cropping the square original; any other cover keeps
 * the previous behavior (the cover URL itself, resolved against
 * metadataBase). No cover -> undefined, so the default OG image applies.
 */
function courseOgImages(course: Course): readonly (string | PageMetadataImage)[] | undefined {
  const og = courseCoverOgImage(course.coverUrl);
  if (og) {
    return [og];
  }
  return course.coverUrl ? [course.coverUrl] : undefined;
}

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
    description: courseMetaDescription(course),
    path: `/courses/${encodeURIComponent(course.slug)}`,
    images: courseOgImages(course),
  });
}

/**
 * SIG-1714: distinct lesson titles. Two lessons can share a line title
 * (e.g. "1.e4 c5 2.c3"), so the title carries the chapter too; when
 * chapter + line titles still collide within the course, an occurrence
 * index ("· 2") keeps every lesson's <title> unique.
 */
export function lessonPageTitle(course: Course, variationId: string): string | null {
  const found = findVariation(course, variationId);
  if (!found) {
    return null;
  }
  const baseFor = (chapterTitle: string, variationTitle: string) =>
    `${variationTitle} · ${chapterTitle} · ${course.title}`;
  const targetBase = baseFor(found.chapter.title, found.variation.title);
  let total = 0;
  let occurrence = 0;
  for (const chapter of course.chapters) {
    for (const variation of chapter.variations) {
      if (baseFor(chapter.title, variation.title) === targetBase) {
        total += 1;
        if (variation.id === variationId) {
          occurrence = total;
        }
      }
    }
  }
  return total > 1 && occurrence > 0 ? `${targetBase} · ${occurrence}` : targetBase;
}

export async function lessonPageMetadata(slug: string, variationId: string): Promise<Metadata> {
  let course: Course | null = null;
  try {
    ({ course } = await loadCourse(slug));
  } catch {
    course = null;
  }
  const title = course ? lessonPageTitle(course, variationId) : null;
  if (!course || !title) {
    return { title: "Linha não encontrada", robots: { index: false, follow: false } };
  }
  return buildPageMetadata({
    title,
    description: courseMetaDescription(course),
    path: `/courses/${encodeURIComponent(course.slug)}/${encodeURIComponent(variationId)}`,
    // Lessons share the course cover as their social image.
    images: courseOgImages(course),
  });
}
