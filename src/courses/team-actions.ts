// SIG-1653: server actions for a course's team: co-authors, closed-beta
// testers, the keep-beta-access flag, tester feedback and the activity log.
// Every write goes through the service client after the permission check here
// (owner/admin manage the team; co-authors only read), because clients hold no
// write grants on the team tables.
"use server";

import { getRole, isAdmin } from "@/src/lib/auth/roles";
import { createServiceSupabase } from "@/src/lib/supabase/admin";
import { createServerSupabase } from "@/src/lib/supabase/server";
import type { CourseAdminMessage } from "@/src/i18n/course-admin-strings";
import { isCourseId } from "./catalog";
import {
  MAX_BETA_FEEDBACK_CHARS,
  betaAccessLive,
  canManageTeam,
  isMemberRole,
  normalizeMemberEmail,
  type CourseActivityEntry,
  type CourseBetaFeedbackEntry,
  type CourseMemberRole,
  type CourseTeam,
  type CourseTeamMember,
  type CourseViewerRole,
} from "./team";
import { courseMemberRole, logCourseActivity } from "./team-access";
import type { CourseStatus } from "./types";

type ServiceAdmin = NonNullable<ReturnType<typeof createServiceSupabase>>;
type Failure = { ok: false; error: CourseAdminMessage };

type TeamGate =
  | { ok: true; userId: string; viewer: CourseViewerRole; ownerId: string | null; admin: ServiceAdmin }
  | Failure;

const forbidden: Failure = { ok: false, error: { key: "course.admin.error.teamForbidden" } };
const failed: Failure = { ok: false, error: { key: "course.admin.error.teamFailed" } };

/** Who the caller is on this course: admin, owner or co-author — else refused. */
async function teamGate(courseId: string, needManage: boolean): Promise<TeamGate> {
  if (!isCourseId(courseId)) {
    return { ok: false, error: { key: "course.admin.error.invalidId" } };
  }
  const supabase = await createServerSupabase();
  if (!supabase) return { ok: false, error: { key: "course.admin.error.supabaseNotConfigured" } };
  const { data } = await supabase.auth.getUser();
  const user = data.user;
  if (!user?.email) return { ok: false, error: { key: "course.admin.error.signinRequired" } };
  const role = await getRole(supabase, user);
  if (role !== "admin" && role !== "coach") return forbidden;
  const admin = createServiceSupabase();
  if (!admin) return { ok: false, error: { key: "course.admin.error.serverUnavailable" } };
  const { data: course, error } = await admin.from("courses").select("id, created_by").eq("id", courseId).maybeSingle();
  if (error) return failed;
  if (!course) return { ok: false, error: { key: "course.admin.error.courseMissing" } };
  const ownerId = (course as { created_by: string | null }).created_by;
  let viewer: CourseViewerRole | null = null;
  if (isAdmin(role)) viewer = "admin";
  else if (ownerId === user.id) viewer = "owner";
  else if ((await courseMemberRole(admin, courseId, user.id)) === "coauthor") viewer = "coauthor";
  if (!viewer || (needManage && !canManageTeam(viewer))) return forbidden;
  return { ok: true, userId: user.id, viewer, ownerId, admin };
}

async function emailsFor(admin: ServiceAdmin, ids: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map();
  const { data } = await admin.rpc("course_user_emails", { p_ids: unique });
  return new Map((data ?? []).filter((row) => row.email).map((row) => [row.id, row.email as string]));
}

/** The Team tab payload: members (owner/admin only), feedback and the log. */
export async function getCourseTeamAction(courseId: string): Promise<{ ok: true; team: CourseTeam } | Failure> {
  const gate = await teamGate(courseId, false);
  if (!gate.ok) return gate;
  const { admin } = gate;
  const manage = canManageTeam(gate.viewer);
  const [course, members, feedback, activity] = await Promise.all([
    admin.from("courses").select("beta_keep_access").eq("id", courseId).maybeSingle(),
    manage ? admin.from("course_members").select("user_id, role, created_at").eq("course_id", courseId).order("created_at") : null,
    admin.from("course_beta_feedback").select("user_id, body, updated_at").eq("course_id", courseId).order("updated_at", { ascending: false }),
    admin
      .from("course_activity")
      .select("id, actor_id, action, detail, created_at")
      .eq("course_id", courseId)
      .order("created_at", { ascending: false })
      .limit(200),
  ]);
  if (course.error || members?.error || feedback.error || activity.error) return failed;
  const memberRows = members?.data ?? [];
  const feedbackRows = feedback.data ?? [];
  const activityRows = activity.data ?? [];
  const emails = await emailsFor(admin, [
    ...memberRows.map((row) => row.user_id),
    ...feedbackRows.map((row) => row.user_id),
    ...activityRows.flatMap((row) => (row.actor_id ? [row.actor_id] : [])),
  ]);
  const teamMembers: CourseTeamMember[] = memberRows.flatMap((row) =>
    isMemberRole(row.role)
      ? [{ userId: row.user_id, email: emails.get(row.user_id) ?? "", role: row.role, createdAt: row.created_at }]
      : [],
  );
  const feedbackEntries: CourseBetaFeedbackEntry[] = feedbackRows.map((row) => ({
    userId: row.user_id,
    email: emails.get(row.user_id) ?? "",
    body: row.body,
    updatedAt: row.updated_at,
  }));
  const activityEntries: CourseActivityEntry[] = activityRows.map((row) => ({
    id: row.id,
    actorId: row.actor_id,
    actorEmail: row.actor_id ? (emails.get(row.actor_id) ?? null) : null,
    action: row.action,
    detail: row.detail && typeof row.detail === "object" && !Array.isArray(row.detail) ? (row.detail as Record<string, unknown>) : {},
    createdAt: row.created_at,
  }));
  return {
    ok: true,
    team: {
      viewer: gate.viewer,
      canManage: manage,
      members: teamMembers,
      keepBetaAccess: Boolean((course.data as { beta_keep_access?: boolean } | null)?.beta_keep_access),
      feedback: feedbackEntries,
      activity: activityEntries,
    },
  };
}

/** Adds (or switches the role of) a registered user: co-authors must be coaches. */
export async function addCourseMemberAction(
  courseId: string,
  email: string,
  role: CourseMemberRole,
): Promise<{ ok: true } | Failure> {
  if (!isMemberRole(role)) return failed;
  const normalized = normalizeMemberEmail(email);
  if (!normalized) return { ok: false, error: { key: "course.admin.error.teamInvalidEmail" } };
  const gate = await teamGate(courseId, true);
  if (!gate.ok) return gate;
  const { admin } = gate;
  const { data, error } = await admin.rpc("course_find_user_by_email", { p_email: normalized });
  if (error) return failed;
  const found = data?.[0];
  if (!found) return { ok: false, error: { key: "course.admin.error.teamUserNotFound" } };
  if (found.id === gate.ownerId) return { ok: false, error: { key: "course.admin.error.teamIsOwner" } };
  if (role === "coauthor" && found.role !== "coach") {
    return { ok: false, error: { key: "course.admin.error.teamNotCoach" } };
  }
  const existing = await courseMemberRole(admin, courseId, found.id);
  if (existing === role) return { ok: false, error: { key: "course.admin.error.teamAlreadyMember" } };
  const { error: writeError } = await admin
    .from("course_members")
    .upsert({ course_id: courseId, user_id: found.id, role, invited_by: gate.userId }, { onConflict: "course_id,user_id" });
  if (writeError) return failed;
  await logCourseActivity(admin, courseId, gate.userId, "member_added", { email: normalized, role });
  return { ok: true };
}

export async function removeCourseMemberAction(courseId: string, userId: string): Promise<{ ok: true } | Failure> {
  if (!isCourseId(userId)) return failed;
  const gate = await teamGate(courseId, true);
  if (!gate.ok) return gate;
  const { admin } = gate;
  const role = await courseMemberRole(admin, courseId, userId);
  if (!role) return { ok: true };
  const emails = await emailsFor(admin, [userId]);
  const { error } = await admin.from("course_members").delete().eq("course_id", courseId).eq("user_id", userId);
  if (error) return failed;
  await logCourseActivity(admin, courseId, gate.userId, "member_removed", { email: emails.get(userId) ?? "", role });
  return { ok: true };
}

/** Owner/admin choice: do beta testers keep access once the course is published? */
export async function setBetaKeepAccessAction(courseId: string, keep: boolean): Promise<{ ok: true } | Failure> {
  const gate = await teamGate(courseId, true);
  if (!gate.ok) return gate;
  const { error } = await gate.admin.from("courses").update({ beta_keep_access: Boolean(keep) }).eq("id", courseId);
  if (error) return failed;
  await logCourseActivity(gate.admin, courseId, gate.userId, "beta_keep_changed", { keep: Boolean(keep) });
  return { ok: true };
}

/** A beta tester's single feedback note on the course (replaced on each save). */
export async function saveBetaFeedbackAction(courseId: string, body: string): Promise<{ ok: true } | Failure> {
  if (!isCourseId(courseId)) return failed;
  const text = typeof body === "string" ? body.trim() : "";
  if (text.length < 1 || text.length > MAX_BETA_FEEDBACK_CHARS) {
    return { ok: false, error: { key: "course.admin.error.betaFeedbackInvalid" } };
  }
  const supabase = await createServerSupabase();
  if (!supabase) return { ok: false, error: { key: "course.admin.error.supabaseNotConfigured" } };
  const { data } = await supabase.auth.getUser();
  const user = data.user;
  if (!user) return { ok: false, error: { key: "course.admin.error.signinRequired" } };
  const admin = createServiceSupabase();
  if (!admin) return { ok: false, error: { key: "course.admin.error.serverUnavailable" } };
  const { data: course, error } = await admin.from("courses").select("status, beta_keep_access").eq("id", courseId).maybeSingle();
  if (error) return failed;
  const row = course as { status?: CourseStatus; beta_keep_access?: boolean } | null;
  const role = row ? await courseMemberRole(admin, courseId, user.id) : null;
  if (!row?.status || role !== "beta" || !betaAccessLive(row.status, Boolean(row.beta_keep_access))) {
    return { ok: false, error: { key: "course.admin.error.betaNotTester" } };
  }
  const { error: writeError } = await admin
    .from("course_beta_feedback")
    .upsert({ course_id: courseId, user_id: user.id, body: text, updated_at: new Date().toISOString() }, { onConflict: "course_id,user_id" });
  return writeError ? failed : { ok: true };
}
