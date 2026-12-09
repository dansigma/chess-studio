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

function normalizeMetaCompare(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * SIG-1719: a summary that merely repeats the course title (flagged by
 * `courseQualityWarnings` in the admin checklist) would make every meta
 * description just echo the <title>; use the generated fallback instead.
 * The comparison mirrors quality.ts: plain summary text, case- and
 * whitespace-insensitive.
 */
function courseMetaDescription(course: Course): string {
  const summary = courseSummaryText(course.summary);
  if (!summary || normalizeMetaCompare(summary) === normalizeMetaCompare(course.title)) {
    return FALLBACK_DESCRIPTION;
  }
  return summary;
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
    // The cover (absolute https or site-relative /media/…, resolved
    // against metadataBase) becomes the social image when present.
    images: course.coverUrl ? [course.coverUrl] : undefined,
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
    images: course.coverUrl ? [course.coverUrl] : undefined,
  });
}
