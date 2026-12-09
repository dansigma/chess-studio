import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ArchivedCourseFallback } from "@/src/courses/ArchivedCourseFallback";
import { courseSlugLookup } from "@/src/courses/course-existence";
import { LessonRouteView } from "@/src/courses/LessonRouteView";
import { COURSE_SELECT_FIELDS, isPublishedCourse, toCourse } from "@/src/courses/catalog";
import { loadCourse } from "@/src/courses/load-course";
import { loadFreeCourseContent } from "@/src/courses/load-course-content";
import type { ContentState } from "@/src/courses/use-course-content";
import { lessonPageMetadata } from "@/src/courses/course-metadata";
import { findVariation } from "@/src/courses/store";
import type { Course } from "@/src/courses/types";
import { isSupabaseConfigured } from "@/src/lib/supabase/env";
import { createPublicServerSupabase } from "@/src/lib/supabase/server";

// Same ISR choice as the course page: pre-rendered lines revalidate every
// 60s and newly published lines render on first visit (dynamicParams).
export const revalidate = 60;
export const dynamicParams = true;

async function loadAllLines(): Promise<{ slug: string; variationId: string }[]> {
  const supabase = createPublicServerSupabase();
  const published: Course[] = [];
  if (supabase) {
    // SIG-1050: status is the source of truth for pre-render filtering.
    const { data } = await supabase.from("courses").select(COURSE_SELECT_FIELDS).eq("status", "published");
    for (const row of data ?? []) {
      const course = toCourse(row);
      // SIG-861: drafts never pre-render (mirrors [slug] loadAllSlugs).
      if (course && isPublishedCourse(course)) {
        published.push(course);
      }
    }
  }
  return published.flatMap((course) =>
    course.chapters.flatMap((chapter) =>
      chapter.variations.map((variation) => ({ slug: course.slug, variationId: variation.id })),
    ),
  );
}

export async function generateStaticParams(): Promise<{ slug: string; variationId: string }[]> {
  if (!isSupabaseConfigured()) {
    return [];
  }
  try {
    return await loadAllLines();
  } catch {
    return [];
  }
}

// SIG-1710: branch policy lives in lessonPageMetadata (unit-tested
// there); both not-found branches are noindex with no canonical/og:url.
export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string; variationId: string }>;
}): Promise<Metadata> {
  const { slug, variationId } = await params;
  return lessonPageMetadata(slug, variationId);
}

export default async function LessonPage({
  params,
}: {
  params: Promise<{ slug: string; variationId: string }>;
}) {
  const { slug, variationId } = await params;
  const { course, notice } = await loadCourse(slug);
  const found = course ? findVariation(course, variationId) : null;
  if (!course && notice) {
    // Fresh project (missing courses schema): keep the explanatory
    // notice like the catalog does instead of 404ing every slug.
    return (
      <>
        <p className="border-b border-studio-border bg-studio-chrome px-6 py-2 text-center text-caption text-studio-warning-fg">
          {notice}
        </p>
        <ArchivedCourseFallback slug={slug} variationId={variationId} />
      </>
    );
  }
  if (!course) {
    // SIG-1654: archived courses resolve in the browser (see course page).
    // SIG-1727: a nonexistent slug 404s here too instead of a 200 shell.
    if ((await courseSlugLookup(slug)) === "missing") {
      notFound();
    }
    return <ArchivedCourseFallback slug={slug} variationId={variationId} />;
  }
  if (!found) {
    notFound();
  }
  // SIG-1714: FREE courses ship their gated chapters in the server HTML
  // (seeded into the client tree, so LessonView renders the lesson text
  // during SSR and crawlers see it). The loader runs on the cookie-free
  // public client (RLS is the gate) and never queries for premium/paid
  // tiers; those seed "locked" so the server renders title + outline +
  // locked CTA only, while the client fetch can still unlock for a
  // signed-in student with access. No searchParams read: the route
  // stays ISR.
  const freeChapters = await loadFreeCourseContent(course);
  const initialContent: ContentState | undefined = freeChapters
    ? { status: "ready", chapters: freeChapters }
    : course.accessTier !== "free"
      ? { status: "locked", chapters: [] }
      : undefined;
  return (
    <>
      {notice ? (
        <p className="border-b border-studio-border bg-studio-chrome px-6 py-2 text-center text-caption text-studio-warning-fg">
          {notice}
        </p>
      ) : null}
      <LessonRouteView course={course} variationId={variationId} initialContent={initialContent} />
    </>
  );
}
