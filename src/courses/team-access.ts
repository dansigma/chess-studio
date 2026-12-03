// SIG-1653: server-side helpers shared by publish.ts and the team actions.
// Not a "use server" module on purpose: these take a service-role client and
// must never be callable from the browser.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/src/lib/supabase/database.types";
import type { CourseActivityAction, CourseMemberRole } from "./team";

type Client = SupabaseClient<Database>;

/** Membership role of a user on a course, or null. Fail-closed on errors. */
export async function courseMemberRole(admin: Client, courseId: string, userId: string): Promise<CourseMemberRole | null> {
  const { data, error } = await admin
    .from("course_members")
    .select("role")
    .eq("course_id", courseId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error || !data) return null;
  const role = (data as { role?: unknown }).role;
  return role === "coauthor" || role === "beta" ? role : null;
}

export async function isCourseCoauthor(admin: Client, courseId: string, userId: string): Promise<boolean> {
  return (await courseMemberRole(admin, courseId, userId)) === "coauthor";
}

/** Best-effort activity log write: a log failure never fails the action. */
export async function logCourseActivity(
  admin: Client,
  courseId: string,
  actorId: string,
  action: CourseActivityAction,
  detail: Record<string, Json | undefined> = {},
): Promise<void> {
  try {
    await admin.from("course_activity").insert({ course_id: courseId, actor_id: actorId, action, detail: detail as Json });
  } catch {
    // Intentionally ignored.
  }
}
