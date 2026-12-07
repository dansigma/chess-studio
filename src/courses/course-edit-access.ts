// SIG-1695: the course author gate and the per-course draft-edit decision,
// shared by the publish server actions (publish.ts) and the cover-upload
// route (app/api/course-media/route.ts) so both apply exactly the same
// rules. Not a "use server" module: the upload route needs HTTP statuses
// alongside the decision, and these helpers take the service client
// explicitly like team-access.ts.
import type { SupabaseClient } from "@supabase/supabase-js";
import { canAuthorCourses, getRole, isAdmin, type Role } from "@/src/lib/auth/roles";
import type { Database } from "@/src/lib/supabase/database.types";
import { createServiceSupabase } from "@/src/lib/supabase/admin";
import { createServerSupabase } from "@/src/lib/supabase/server";
import type { CourseAdminMessage } from "@/src/i18n/course-admin-strings";
import { canTransition } from "./status";
import { isCourseCoauthor } from "./team-access";
import type { CourseStatus } from "./types";

type Client = SupabaseClient<Database>;

/** Row shape the draft-edit decision reads (id + owner + status). */
export type CourseEditRow = {
  id: string;
  created_by: string | null;
  status?: string | null;
};

/** Coerces a stored status (or a missing row) to a CourseStatus, defaulting to draft. */
export function courseRowStatus(row: CourseEditRow | null | undefined): CourseStatus {
  const status = row?.status;
  return status === "draft" || status === "in_review" || status === "published" || status === "rejected" || status === "archived"
    ? status
    : "draft";
}

export type CourseAuthorGate =
  | { ok: true; userId: string; role: Role; superAdmin: boolean; admin: NonNullable<ReturnType<typeof createServiceSupabase>> }
  | { ok: false; status: 401 | 403 | 503; error: CourseAdminMessage };

/**
 * SIG-1113: coach-or-admin gate for draft work. Coaches pass here and are
 * then constrained per-course by resolveCourseDraftEdit; publish stays
 * admin-only. The HTTP status rides along for route handlers (SIG-1695).
 */
export async function resolveCourseAuthor(): Promise<CourseAuthorGate> {
  const supabase = await createServerSupabase();
  if (!supabase) {
    return { ok: false, status: 503, error: { key: "course.admin.error.supabaseNotConfigured" } };
  }
  const { data } = await supabase.auth.getUser();
  const user = data.user;
  if (!user?.email) {
    return { ok: false, status: 401, error: { key: "course.admin.error.signinRequired" } };
  }
  const role = await getRole(supabase, user);
  if (!role || !canAuthorCourses(role)) {
    return { ok: false, status: 403, error: { key: "course.admin.error.cannotPublish" } };
  }
  const admin = createServiceSupabase();
  if (!admin) {
    return { ok: false, status: 503, error: { key: "course.admin.error.serverUnavailable" } };
  }
  return { ok: true, userId: user.id, role, superAdmin: isAdmin(role), admin };
}

export type CourseDraftEdit = { viaCoauthor: boolean; from: CourseStatus; target: CourseStatus };

/**
 * SIG-1653: whether this author may edit the draft of an existing course,
 * with the exact rules saveCourseDraft applies — super-admin, owner or
 * co-author, plus the canTransition matrix for the save target (an admin
 * save keeps the current status; coaches and new courses land on draft).
 * A null row is a new course, which any author may start.
 */
export async function resolveCourseDraftEdit(args: {
  admin: Client;
  userId: string;
  role: Role;
  superAdmin: boolean;
  row: CourseEditRow | null;
}): Promise<{ ok: true; edit: CourseDraftEdit } | { ok: false; error: CourseAdminMessage }> {
  const { admin, userId, role, superAdmin, row } = args;
  const from = courseRowStatus(row);
  const viaCoauthor = Boolean(
    row && !superAdmin && row.created_by !== userId && (await isCourseCoauthor(admin, row.id, userId)),
  );
  if (!superAdmin && row && row.created_by !== userId && !viaCoauthor) {
    return { ok: false, error: { key: "course.admin.error.not_owner" } };
  }
  const target: CourseStatus = role === "admin" && row ? from : "draft";
  if (row) {
    const isOwner = viaCoauthor || superAdmin || row.created_by === userId;
    const transition = canTransition({
      role,
      isOwner,
      from,
      to: target,
      // Keeping `rejected` writes no new note; the existing one stays.
      hasNote: target === "rejected",
    });
    if (!transition.ok) {
      return { ok: false, error: { key: `course.admin.error.${transition.reason}` } };
    }
  }
  return { ok: true, edit: { viaCoauthor, from, target } };
}
