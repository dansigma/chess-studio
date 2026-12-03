// SIG-1655: admin-only course dashboard read. Re-checks the admin role
// (fail-closed for anonymous, students and coaches) and then calls the
// service-role-only SQL functions; RLS stays own-rows-only.
"use server";

import { getRole, isAdmin } from "@/src/lib/auth/roles";
import { createServiceSupabase } from "@/src/lib/supabase/admin";
import { createServerSupabase } from "@/src/lib/supabase/server";
import { isCourseId } from "@/src/courses/catalog";
import { buildDashboard, type CourseDashboard, type PurchaseSourceRow, type StudentSourceRow } from "@/src/admin/course-dashboard";

export type CourseDashboardCode = "invalid_id" | "forbidden" | "not_found" | "unavailable";
export type CourseDashboardResult =
  | { ok: true; data: { title: string; dashboard: CourseDashboard } }
  | { ok: false; code: CourseDashboardCode };

export async function loadCourseDashboardAction(courseId: string): Promise<CourseDashboardResult> {
  const supabase = await createServerSupabase();
  if (!supabase) return { ok: false, code: "forbidden" };
  const { data: auth } = await supabase.auth.getUser();
  const user = auth?.user;
  if (!user || !isAdmin(await getRole(supabase, user))) {
    return { ok: false, code: "forbidden" };
  }
  if (!isCourseId(courseId)) return { ok: false, code: "invalid_id" };
  const admin = createServiceSupabase();
  if (!admin) return { ok: false, code: "unavailable" };

  const { data: course, error: courseError } = await admin.from("courses").select("id, title, outline").eq("id", courseId).maybeSingle();
  if (courseError) return { ok: false, code: "unavailable" };
  if (!course) return { ok: false, code: "not_found" };

  const [students, purchases] = await Promise.all([
    admin.rpc("admin_course_students", { p_course_id: courseId }),
    admin.rpc("admin_course_purchases", { p_course_id: courseId }),
  ]);
  if (students.error || purchases.error) return { ok: false, code: "unavailable" };

  const dashboard = buildDashboard(
    (students.data ?? []) as StudentSourceRow[],
    (purchases.data ?? []) as PurchaseSourceRow[],
    (course as { outline?: unknown }).outline,
    new Date(),
  );
  return { ok: true, data: { title: String((course as { title?: unknown }).title ?? ""), dashboard } };
}
