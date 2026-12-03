// SIG-1653: browser-side reads/writes for a beta tester. Memberships and the
// course rows are read under RLS with the user's own session, so a course only
// shows up while the tester's access is live (see public.can_access_course).
import type { SupabaseClient } from "@supabase/supabase-js";
import { COURSE_SELECT_FIELDS, toCourse } from "./catalog";
import type { Course } from "./types";

type Client = SupabaseClient;

/** Courses the signed-in user was invited to test and can currently read. */
export async function fetchBetaCourses(supabase: Client, userId: string): Promise<Course[]> {
  const { data: memberships, error } = await supabase
    .from("course_members")
    .select("course_id")
    .eq("user_id", userId)
    .eq("role", "beta");
  if (error || !memberships?.length) return [];
  const { data } = await supabase
    .from("courses")
    .select(COURSE_SELECT_FIELDS)
    .in("id", memberships.map((row: { course_id: string }) => row.course_id));
  const courses: Course[] = [];
  for (const row of data ?? []) {
    const course = toCourse(row);
    // A kept-beta course that is published already shows in the catalog.
    if (course && course.status !== "published" && course.status !== "archived") courses.push(course);
  }
  return courses;
}

/** The viewer's membership role on a course, or null (RLS: own row only). */
export async function fetchOwnMemberRole(supabase: Client, courseId: string, userId: string): Promise<"coauthor" | "beta" | null> {
  const { data } = await supabase
    .from("course_members")
    .select("role")
    .eq("course_id", courseId)
    .eq("user_id", userId)
    .maybeSingle();
  const role = (data as { role?: unknown } | null)?.role;
  return role === "coauthor" || role === "beta" ? role : null;
}

export async function fetchOwnBetaFeedback(supabase: Client, courseId: string, userId: string): Promise<string> {
  const { data } = await supabase
    .from("course_beta_feedback")
    .select("body")
    .eq("course_id", courseId)
    .eq("user_id", userId)
    .maybeSingle();
  const body = (data as { body?: unknown } | null)?.body;
  return typeof body === "string" ? body : "";
}
