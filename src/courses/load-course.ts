import { COURSE_SELECT_FIELDS, MISSING_SCHEMA_NOTICE, isMissingSchemaError, toCourse } from "@/src/courses/catalog";
import type { Course } from "@/src/courses/types";
import { createServerSupabase } from "@/src/lib/supabase/server";

export async function loadCourse(slug: string): Promise<{ course: Course | null; notice: string | null }> {
  const supabase = await createServerSupabase();
  let schemaMissing = false;
  if (supabase) {
    const { data, error } = await supabase.from("courses").select(COURSE_SELECT_FIELDS).eq("slug", slug).maybeSingle();
    if (error && !isMissingSchemaError(error)) {
      // A genuine DB failure is a 500 (error boundary), not a 404: only a
      // missing schema falls through to "not found" with a notice.
      throw new Error("Course could not be loaded.");
    }
    schemaMissing = isMissingSchemaError(error);
    const course = data ? toCourse(data) : null;
    if (course?.status === "published" || course?.status === "archived") {
      return { course, notice: null };
    }
  }
  return {
    course: null,
    notice: schemaMissing ? MISSING_SCHEMA_NOTICE : null,
  };
}
