// SIG-1656: admin-only courses overview read. Re-checks the admin role
// (fail-closed for anonymous, students and coaches, same as the SIG-1655
// dashboard action) and then calls the service-role-only SQL function.
"use server";

import { getRole, isAdmin } from "@/src/lib/auth/roles";
import { createServiceSupabase } from "@/src/lib/supabase/admin";
import { createServerSupabase } from "@/src/lib/supabase/server";
import { buildOverviewRows, type OverviewRow, type OverviewSourceRow } from "@/src/admin/courses-overview";

export type CoursesOverviewCode = "forbidden" | "invalid_period" | "unavailable";
export type CoursesOverviewResult = { ok: true; rows: OverviewRow[] } | { ok: false; code: CoursesOverviewCode };

const PERIODS = new Set([7, 30, 90]);

/** `days` is 7, 30 or 90; null means all time. */
export async function loadCoursesOverviewAction(days: number | null): Promise<CoursesOverviewResult> {
  const supabase = await createServerSupabase();
  if (!supabase) return { ok: false, code: "forbidden" };
  const { data: auth } = await supabase.auth.getUser();
  const user = auth?.user;
  if (!user || !isAdmin(await getRole(supabase, user))) {
    return { ok: false, code: "forbidden" };
  }
  if (days !== null && !PERIODS.has(days)) return { ok: false, code: "invalid_period" };
  const admin = createServiceSupabase();
  if (!admin) return { ok: false, code: "unavailable" };
  const { data, error } = await admin.rpc("admin_courses_overview", { p_days: days });
  if (error || !Array.isArray(data)) return { ok: false, code: "unavailable" };
  return { ok: true, rows: buildOverviewRows(data as OverviewSourceRow[]) };
}
