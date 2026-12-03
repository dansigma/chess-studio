// SIG-1653: activity log lines rendered in the site locale (the log stores the
// action and its detail, never a sentence).
import { tCourseAdmin } from "@/src/i18n/course-admin-strings";
import type { SiteLocale } from "@/src/i18n/locale";
import { isMemberRole, type CourseActivityEntry } from "./team";

const SIMPLE_ACTIONS = new Set(["save_draft", "submit", "publish", "unpublish", "approve", "reject", "archive"]);

export function describeActivity(locale: SiteLocale, entry: CourseActivityEntry): string {
  const who = entry.actorEmail ?? tCourseAdmin(locale, "course.admin.team.someone");
  if (SIMPLE_ACTIONS.has(entry.action)) {
    const key = `course.admin.team.activity.${entry.action}` as Parameters<typeof tCourseAdmin>[1];
    return tCourseAdmin(locale, key, { who });
  }
  const email = typeof entry.detail.email === "string" ? entry.detail.email : "";
  const role = isMemberRole(entry.detail.role) ? tCourseAdmin(locale, `course.admin.team.role.${entry.detail.role}`) : "";
  if (entry.action === "member_added") {
    return tCourseAdmin(locale, "course.admin.team.activity.member_added", { who, email, role });
  }
  if (entry.action === "member_removed") {
    return tCourseAdmin(locale, "course.admin.team.activity.member_removed", { who, email, role });
  }
  if (entry.action === "beta_keep_changed") {
    return tCourseAdmin(locale, entry.detail.keep ? "course.admin.team.activity.beta_keep_on" : "course.admin.team.activity.beta_keep_off", { who });
  }
  return tCourseAdmin(locale, "course.admin.team.activity.other", { who, action: entry.action });
}
