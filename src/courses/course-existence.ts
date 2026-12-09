// SIG-1727 (review): visitor-independent existence check behind the
// course routes' archived fallback. The published read (loadCourse,
// cookie-free public client) cannot see archived/beta/draft rows, but
// the question the route must answer before it can 404 is only whether
// the slug exists at all — a decision that must not depend on the
// visitor, because `/courses/[slug]` is ISR: a per-visitor (session
// cookie) answer would be cached and served to other visitors. So the
// lookup runs through the service-role client (RLS bypassed) selecting
// only `id`; no course data reaches the client, and the browser
// fallback still decides who may actually read the course (RLS on the
// student's session, SIG-1654):
//
// - "exists": a row with this slug exists in some state — render the
//   fallback, which resolves access in the browser as before.
// - "missing": no such slug (or no courses schema / no Supabase
//   configured at all) — the route answers a real 404.
// - "unavailable": the lookup could not run (no service key although
//   Supabase is configured, or the read failed) — render the fallback
//   and let the browser decide, rather than 404 a course that exists.
import { isMissingSchemaError } from "./catalog";
import { createServiceSupabase } from "@/src/lib/supabase/admin";
import { isSupabaseConfigured } from "@/src/lib/supabase/env";

export type CourseSlugLookup = "exists" | "missing" | "unavailable";

export async function courseSlugLookup(slug: string): Promise<CourseSlugLookup> {
  if (!isSupabaseConfigured()) {
    return "missing";
  }
  const supabase = createServiceSupabase();
  if (!supabase) {
    return "unavailable";
  }
  try {
    const { data, error } = await supabase.from("courses").select("id").eq("slug", slug).maybeSingle();
    if (error) {
      return isMissingSchemaError(error) ? "missing" : "unavailable";
    }
    return data ? "exists" : "missing";
  } catch {
    return "unavailable";
  }
}
