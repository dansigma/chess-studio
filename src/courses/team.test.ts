import test from "node:test";
import assert from "node:assert/strict";
import { TABLES as ADMIN_TABLES, tCourseAdmin } from "../i18n/course-admin-strings.ts";
import {
  COURSE_ACTIVITY_ACTIONS,
  betaAccessLive,
  canManageTeam,
  collapseActivity,
  normalizeMemberEmail,
  type CourseActivityEntry,
} from "./team.ts";
import { describeActivity } from "./team-text.ts";

function entry(id: number, action: string, minutesAgo: number, actorId: string | null = "u1", detail: Record<string, unknown> = {}): CourseActivityEntry {
  return {
    id,
    actorId,
    actorEmail: actorId ? `${actorId}@example.com` : null,
    action,
    detail,
    createdAt: new Date(Date.UTC(2026, 11, 4, 12, 0) - minutesAgo * 60_000).toISOString(),
  };
}

test("only the owner and admins manage the team", () => {
  assert.equal(canManageTeam("admin"), true);
  assert.equal(canManageTeam("owner"), true);
  assert.equal(canManageTeam("coauthor"), false);
});

test("member e-mails are trimmed, lowercased and validated", () => {
  assert.equal(normalizeMemberEmail("  Ana@Example.COM "), "ana@example.com");
  assert.equal(normalizeMemberEmail("not-an-email"), null);
  assert.equal(normalizeMemberEmail("a b@example.com"), null);
  assert.equal(normalizeMemberEmail(42), null);
});

test("beta access ends at publication unless kept", () => {
  for (const status of ["draft", "in_review", "rejected"] as const) {
    assert.equal(betaAccessLive(status, false), true, status);
  }
  assert.equal(betaAccessLive("published", false), false);
  assert.equal(betaAccessLive("archived", false), false);
  assert.equal(betaAccessLive("published", true), true);
});

test("consecutive draft saves by one person fold into the newest row", () => {
  const log = [
    entry(5, "save_draft", 1),
    entry(4, "save_draft", 4),
    entry(3, "submit", 6),
    entry(2, "save_draft", 30),
    entry(1, "save_draft", 33, "u2"),
  ];
  assert.deepEqual(collapseActivity(log).map((item) => item.id), [5, 3, 2, 1]);
});

test("activity lines render in both locales for every action", () => {
  for (const action of COURSE_ACTIVITY_ACTIONS) {
    const item = entry(1, action, 0, "u1", { email: "t@example.com", role: "beta", keep: true });
    for (const locale of ["en", "pt-br"] as const) {
      assert.ok(describeActivity(locale, item).includes("u1@example.com"), `${locale}:${action}`);
    }
  }
  assert.match(describeActivity("en", entry(1, "member_added", 0, "u1", { email: "t@example.com", role: "coauthor" })), /added t@example.com as co-author/);
  assert.match(describeActivity("pt-br", entry(1, "save_draft", 0, null)), /^Alguém salvou o rascunho/);
  assert.match(describeActivity("en", entry(1, "mystery", 0)), /mystery/);
});

test("team strings exist in both locales", () => {
  assert.equal(tCourseAdmin("en", "course.admin.tab.team"), "Team");
  assert.equal(tCourseAdmin("pt-br", "course.admin.tab.team"), "Equipe");
  assert.equal(Object.keys(ADMIN_TABLES.en).length, Object.keys(ADMIN_TABLES["pt-br"]).length);
});
