// SIG-1714: server-side read of the gated lesson payload for FREE courses
// only, so the ISR lesson page ships the lesson text in its server HTML.
// The read goes through the cookie-free public client: RLS
// (`can_access_course`, SIG-1119) is the gate — anon may read
// `course_content` only for published free courses. The tier check here is
// a second guard: for premium/paid courses the query never runs, so their
// lesson content can never enter the public HTML or RSC payload. Row →
// chapters parsing reuses `parseContentChapters`, the same parser the
// client fetch in use-course-content.ts uses.
import { parseContentChapters } from "./store";
import type { Course, CourseChapter } from "./types";
import { createPublicServerSupabase } from "@/src/lib/supabase/server";

type CourseContentClient = {
  from: (table: string) => {
    select: (cols: string) => {
      eq: (col: string, v: string) => {
        maybeSingle: () => Promise<{ data: { chapters?: unknown } | null; error: { code?: string; message?: string } | null }>;
      };
    };
  };
};

/**
 * The course's gated chapters as readable by anon, or null when the tier
 * is not free, no row is visible, or the read fails (the client fetch in
 * useCourseContent then remains the fallback path).
 */
export async function loadFreeCourseContent(
  course: Pick<Course, "id" | "accessTier">,
): Promise<CourseChapter[] | null> {
  if (course.accessTier !== "free") {
    return null;
  }
  const supabase = createPublicServerSupabase();
  if (!supabase) {
    return null;
  }
  try {
    const client = supabase as unknown as CourseContentClient;
    const { data, error } = await client.from("course_content").select("chapters").eq("course_id", course.id).maybeSingle();
    if (error || !data) {
      return null;
    }
    const chapters = parseContentChapters(data.chapters);
    return chapters.length > 0 ? chapters : null;
  } catch {
    return null;
  }
}
