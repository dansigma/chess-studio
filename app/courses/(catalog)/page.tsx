import { loadCourseRatings } from "@/src/courses/ratings";
import type { Metadata } from "next";
import { CatalogView } from "@/src/courses/CatalogView";
import { COURSE_SELECT_FIELDS, MISSING_SCHEMA_NOTICE, isMissingSchemaError, isPublishedCourse, toCatalogCourses, toCourse } from "@/src/courses/catalog";
import type { CatalogCourse, Course } from "@/src/courses/types";
import { createPublicServerSupabase } from "@/src/lib/supabase/server";
import { buildPageMetadata } from "@/src/site/page-metadata";

// ISR: the catalog revalidates every 60s. A newly published course appears
// for visitors within the window; the publisher's own admin list is
// client-fetched and the catalog refreshes on next navigation/refresh.
// The fetch uses the cookie-free public client (no `cookies()` in the
// render path), so the route stays statically renderable.
//
// NB: this page lives in the `(catalog)` group so the catalog skeleton in
// `(catalog)/loading.tsx` does not wrap the `[slug]` segments. A loading
// above those segments puts a Suspense fallback between the layout and the
// page, and a `notFound()` thrown under a committed fallback keeps HTTP 200
// (verified). With the skeleton scoped to the catalog, a missing
// course/variation 404s with a real HTTP 404.
export const revalidate = 60;

export async function generateMetadata(): Promise<Metadata> {
  return buildPageMetadata({
    title: "Cursos",
    description:
      "Escolha um tema, abra um curso e estude lance a lance com a explicação ao lado do tabuleiro.",
    path: "/courses",
  });
}

async function loadCatalog(): Promise<{ courses: CatalogCourse[]; notice: string | null }> {
  const supabase = createPublicServerSupabase();
  if (!supabase) {
    return { courses: [], notice: null };
  }
  const { data, error } = await supabase
    .from("courses")
    .select(COURSE_SELECT_FIELDS)
    .order("updated_at", { ascending: false });
  if (error) {
    // A missing table/schema (fresh project) is not a failure: serve an
    // empty catalog with a notice, like the pre-RSC client path does.
    // Genuine failures reach the error boundary (HTTP 500), not an empty list.
    if (isMissingSchemaError(error)) {
      return { courses: [], notice: MISSING_SCHEMA_NOTICE };
    }
    throw new Error("Published courses could not be loaded.");
  }
  const published: Course[] = [];
  for (const row of data ?? []) {
    const course = toCourse(row);
    // SIG-861: RLS already returns only published rows to anon, but belt
    // and suspenders — never merge a draft into the public catalog.
    if (course && isPublishedCourse(course)) {
      published.push(course);
    }
  }
  const ids = published.map(({ id }) => id);
  const [ratings, enrollments] = await Promise.all([
    loadCourseRatings(supabase, ids),
    ids.length ? supabase.rpc("course_enrollment_counts", { p_course_ids: ids }) : null,
  ]);
  const counts = new Map(enrollments?.data?.map(({ course_id, count }) => [course_id, count]));
  const courses = toCatalogCourses(published).map((course) => ({
    ...course,
    rating: ratings.get(course.id),
    enrollmentCount: counts.get(course.id),
  }));
  return { courses, notice: null };
}

export default async function CoursesPage() {
  const { courses, notice } = await loadCatalog();
  return (
    <>
      {notice ? (
        <p className="border-b border-studio-border bg-studio-chrome px-6 py-2 text-center text-caption text-studio-warning-fg">
          {notice}
        </p>
      ) : null}
      <CatalogView courses={courses} />
    </>
  );
}
