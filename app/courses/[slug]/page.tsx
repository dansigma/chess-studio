import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ArchivedCourseFallback } from "@/src/courses/ArchivedCourseFallback";
import { courseSlugLookup } from "@/src/courses/course-existence";
import { CourseView } from "@/src/courses/CourseView";
import { loadCourse } from "@/src/courses/load-course";
import { coursePageMetadata } from "@/src/courses/course-metadata";
import { isSupabaseConfigured } from "@/src/lib/supabase/env";
import { createPublicServerSupabase } from "@/src/lib/supabase/server";

// ISR with on-demand params: pre-rendered slugs revalidate every 60s and a
// newly published slug renders on first visit (dynamicParams), so visitors
// see it within the window without a redeploy.
export const revalidate = 60;
export const dynamicParams = true;

async function loadAllSlugs(): Promise<string[]> {
  const slugs = new Set<string>();
  const supabase = createPublicServerSupabase();
  if (supabase) {
    // SIG-861: drafts never pre-render — skip non-published rows.
    // SIG-1050: status is the source of truth.
    const { data } = await supabase.from("courses").select("slug").eq("status", "published");
    for (const row of data ?? []) {
      if (typeof row.slug === "string" && row.slug) {
        slugs.add(row.slug);
      }
    }
  }
  return [...slugs];
}

export async function generateStaticParams(): Promise<{ slug: string }[]> {
  if (!isSupabaseConfigured()) {
    return [];
  }
  try {
    return (await loadAllSlugs()).map((slug) => ({ slug }));
  } catch {
    return [];
  }
}

// SIG-1710: branch policy lives in coursePageMetadata (unit-tested there);
// the not-found branch is noindex with no canonical/og:url.
export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  return coursePageMetadata(slug);
}

export default async function CoursePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { course, notice } = await loadCourse(slug, true);
  if (!course && notice) {
    // Fresh project (missing courses schema): keep the explanatory
    // notice like the catalog does instead of 404ing every slug.
    return (
      <>
        <p className="border-b border-studio-border bg-studio-chrome px-6 py-2 text-center text-caption text-studio-warning-fg">
          {notice}
        </p>
        <ArchivedCourseFallback slug={slug} />
      </>
    );
  }
  if (!course) {
    // SIG-1727: a slug that does not exist is a real 404 (the courses
    // not-found boundary), not a 200 shell. The existence check is
    // visitor-independent (service role, `id` only — see
    // course-existence.ts) so the ISR cache stays visitor-neutral: an
    // existing archived/beta course still resolves in the browser per
    // SIG-1654, and a failed lookup falls back to that resolution.
    if ((await courseSlugLookup(slug)) === "missing") {
      notFound();
    }
    return <ArchivedCourseFallback slug={slug} />;
  }
  return (
    <>
      {notice ? (
        <p className="border-b border-studio-border bg-studio-chrome px-6 py-2 text-center text-caption text-studio-warning-fg">
          {notice}
        </p>
      ) : null}
      <CourseView course={course} />
    </>
  );
}
