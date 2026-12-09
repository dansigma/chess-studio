// SIG-1727: server-side existence check behind the course routes'
// archived fallback. The published read (loadCourse, cookie-free public
// client) cannot see archived/beta/draft rows, but the visitor's session
// can when RLS allows it (enrolled students on archived courses, SIG-1654;
// beta testers and co-authors, SIG-1653) — the same read
// ArchivedCourseFallback makes in the browser. The course page uses this
// to decide between a real 404 (`notFound()`) and rendering that fallback:
//
// - "readable": the session client sees a valid course row — render the
//   fallback, which re-reads in the browser and shows the course view.
// - "missing": no row is readable (unknown slug, a course the visitor has
//   no access to, a missing schema, or Supabase unconfigured) — the slug
//   404s for this visitor with the courses not-found UI.
// - "unavailable": the read failed for another reason — render the
//   fallback anyway and let the browser read decide, rather than 404 a
//   student whose course exists because of a transient server error.
import { COURSE_SELECT_FIELDS, isMissingSchemaError, toCourse } from "./catalog";
import { createServerSupabase } from "@/src/lib/supabase/server";

export type SessionCourseAccess = "readable" | "missing" | "unavailable";

export async function sessionCourseAccess(slug: string): Promise<SessionCourseAccess> {
  const supabase = await createServerSupabase();
  if (!supabase) {
    return "missing";
  }
  try {
    const { data, error } = await supabase
      .from("courses")
      .select(COURSE_SELECT_FIELDS)
      .eq("slug", slug)
      .maybeSingle();
    if (error) {
      return isMissingSchemaError(error) ? "missing" : "unavailable";
    }
    return data && toCourse(data) ? "readable" : "missing";
  } catch {
    return "unavailable";
  }
}
