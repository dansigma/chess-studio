import { loadCourseRatings } from "./ratings";
import { COURSE_SELECT_FIELDS, MISSING_SCHEMA_NOTICE, isMissingSchemaError, isPublishedCourse, toCourse } from "@/src/courses/catalog";
import type { Course } from "@/src/courses/types";
import { createPublicServerSupabase } from "@/src/lib/supabase/server";

export async function loadCourse(slug: string, withOverview = false): Promise<{ course: Course | null; notice: string | null }> {
  const supabase = createPublicServerSupabase();
  let schemaMissing = false;
  if (supabase) {
    const { data, error } = await supabase.from("courses").select(`${COURSE_SELECT_FIELDS}, created_by`).eq("slug", slug).maybeSingle();
    if (error && !isMissingSchemaError(error)) {
      // A genuine DB failure is a 500 (error boundary), not a 404: only a
      // missing schema falls through to "not found" with a notice.
      throw new Error("Course could not be loaded.");
    }
    schemaMissing = isMissingSchemaError(error);
    const published = data ? toCourse(data) : null;
    // SIG-861: a draft slug is a 404 for anon.
    if (published && isPublishedCourse(published)) {
      if (withOverview) {
        const owner = data?.created_by;
        const [ratings, reviews, otherCourses] = await Promise.all([
          loadCourseRatings(supabase, [published.id]),
          supabase.rpc("course_reviews", { p_course_id: published.id }),
          published.authorName && owner
            ? supabase.from("courses").select("slug, title")
              .eq("created_by", owner).eq("author_display_name", published.authorName)
              .eq("status", "published").neq("id", published.id).order("title").limit(5)
            : null,
        ]);
        published.rating = ratings.get(published.id);
        published.reviews = reviews.data ?? undefined;
        published.authorCourses = otherCourses?.data ?? undefined;
      }
      return { course: published, notice: null };
    }
  }
  return {
    course: null,
    notice: schemaMissing ? MISSING_SCHEMA_NOTICE : null,
  };
}
