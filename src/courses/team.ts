// SIG-1653: pure helpers for course co-authors, beta testers and the activity
// log. No I/O, no Next runtime: the server actions (team-actions.ts,
// publish.ts) and the editor tab share these types, and team.test.ts pins them.
import type { CourseStatus } from "./types";

export const COURSE_MEMBER_ROLES = ["coauthor", "beta"] as const;
export type CourseMemberRole = (typeof COURSE_MEMBER_ROLES)[number];

/** How the viewer relates to a course in the editor. */
export type CourseViewerRole = "admin" | "owner" | "coauthor";

export const COURSE_ACTIVITY_ACTIONS = [
  "save_draft",
  "submit",
  "publish",
  "unpublish",
  "approve",
  "reject",
  "archive",
  "member_added",
  "member_removed",
  "beta_keep_changed",
] as const;
export type CourseActivityAction = (typeof COURSE_ACTIVITY_ACTIONS)[number];

export type CourseTeamMember = {
  userId: string;
  email: string;
  role: CourseMemberRole;
  createdAt: string;
};

export type CourseActivityEntry = {
  id: number;
  actorId: string | null;
  actorEmail: string | null;
  action: string;
  detail: Record<string, unknown>;
  createdAt: string;
};

export type CourseBetaFeedbackEntry = {
  userId: string;
  email: string;
  body: string;
  updatedAt: string;
};

export type CourseTeam = {
  viewer: CourseViewerRole;
  /** Only owner/admin manage the team; co-authors get a read-only view. */
  canManage: boolean;
  /** Empty for co-authors (they only see their own membership). */
  members: CourseTeamMember[];
  keepBetaAccess: boolean;
  feedback: CourseBetaFeedbackEntry[];
  activity: CourseActivityEntry[];
};

export const MAX_BETA_FEEDBACK_CHARS = 4000;

/** Co-authors edit drafts only: no publish, archive, delete or team changes. */
export function canManageTeam(viewer: CourseViewerRole): boolean {
  return viewer === "admin" || viewer === "owner";
}

/** Trimmed, lowercased e-mail, or null when it is not a plausible address. */
export function normalizeMemberEmail(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const email = input.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254 ? email : null;
}

export function isMemberRole(value: unknown): value is CourseMemberRole {
  return value === "coauthor" || value === "beta";
}

/** Statuses in which a beta tester reads the course without the keep flag. */
export function betaAccessLive(status: CourseStatus, keepAfterPublish: boolean): boolean {
  return status === "draft" || status === "in_review" || status === "rejected" || keepAfterPublish;
}

const COLLAPSE_WINDOW_MS = 10 * 60 * 1000;

/**
 * Every draft save is logged; the list folds consecutive saves by the same
 * person within ten minutes into one row (the newest), so the log stays
 * readable. Input and output are newest first.
 */
export function collapseActivity(entries: CourseActivityEntry[]): CourseActivityEntry[] {
  const out: CourseActivityEntry[] = [];
  for (const entry of entries) {
    const last = out[out.length - 1];
    if (
      last &&
      entry.action === "save_draft" &&
      last.action === "save_draft" &&
      last.actorId === entry.actorId &&
      Date.parse(last.createdAt) - Date.parse(entry.createdAt) <= COLLAPSE_WINDOW_MS
    ) {
      continue;
    }
    out.push(entry);
  }
  return out;
}
