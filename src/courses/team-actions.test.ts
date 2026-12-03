// SIG-1653: the team actions refuse everyone but the owner and admins for
// writes, and validate input before touching the database.
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { createFakeSupabase } from "@/src/test-utils/route-test.ts";

const serverState: { server?: unknown } = {};
const serviceState: { service?: unknown } = {};
mock.module("@/src/lib/supabase/server.ts", {
  namedExports: {
    createServerSupabase: async () => serverState.server ?? null,
    createPublicServerSupabase: () => null,
  },
});
mock.module("@/src/lib/supabase/admin.ts", {
  namedExports: { createServiceSupabase: () => serviceState.service ?? null },
});

const { addCourseMemberAction, removeCourseMemberAction, saveBetaFeedbackAction, setBetaKeepAccessAction } = await import("./team-actions.ts");

const COURSE_ID = "11111111-1111-4111-8111-111111111111";
const USER = { id: "22222222-2222-4222-8222-222222222222", email: "coach@example.com", email_confirmed_at: "2026-01-01T00:00:00Z" };

function wire(role: string, owner: string | null, membership: { role: string } | null, course: Record<string, unknown> = {}) {
  serverState.server = createFakeSupabase({
    tables: { profiles: { maybeSingle: { role } } },
    auth: { getUser: async () => ({ data: { user: USER }, error: null }) },
  });
  const service = createFakeSupabase({
    tables: {
      courses: { maybeSingle: { id: COURSE_ID, created_by: owner, ...course } },
      course_members: { maybeSingle: membership },
    },
  });
  serviceState.service = service;
  return service;
}

const forbidden = { ok: false, error: { key: "course.admin.error.teamForbidden" } };

test("a co-author cannot manage the team", async () => {
  const service = wire("coach", "someone-else", { role: "coauthor" });
  assert.deepEqual(await addCourseMemberAction(COURSE_ID, "t@example.com", "beta"), forbidden);
  assert.deepEqual(await removeCourseMemberAction(COURSE_ID, "33333333-3333-4333-8333-333333333333"), forbidden);
  assert.deepEqual(await setBetaKeepAccessAction(COURSE_ID, true), forbidden);
  assert.equal(service.calls.update.length + service.calls.upsert.length + service.calls.deleted.length, 0);
});

test("a coach who is not on the team is refused, and so is a student", async () => {
  wire("coach", "someone-else", null);
  assert.deepEqual(await setBetaKeepAccessAction(COURSE_ID, true), forbidden);
  wire("student", USER.id, null);
  assert.deepEqual(await setBetaKeepAccessAction(COURSE_ID, true), forbidden);
});

test("the owner toggles the keep flag and the change is logged", async () => {
  const service = wire("coach", USER.id, null);
  assert.deepEqual(await setBetaKeepAccessAction(COURSE_ID, true), { ok: true });
  assert.deepEqual(service.calls.update[0], { table: "courses", row: { beta_keep_access: true } });
  assert.equal((service.calls.insert[0]!.row as { action: string }).action, "beta_keep_changed");
});

test("invalid e-mails are rejected before any lookup", async () => {
  const service = wire("coach", USER.id, null);
  assert.deepEqual(await addCourseMemberAction(COURSE_ID, "nope", "beta"), {
    ok: false,
    error: { key: "course.admin.error.teamInvalidEmail" },
  });
  assert.equal(service.calls.from.length, 0);
});

test("beta feedback needs text and an active beta membership", async () => {
  wire("student", "someone-else", { role: "beta" }, { status: "draft" });
  assert.deepEqual(await saveBetaFeedbackAction(COURSE_ID, "   "), { ok: false, error: { key: "course.admin.error.betaFeedbackInvalid" } });
  let service = wire("student", "someone-else", { role: "beta" }, { status: "draft" });
  assert.deepEqual(await saveBetaFeedbackAction(COURSE_ID, "Line 3 is unclear"), { ok: true });
  assert.equal(service.calls.upsert[0]!.table, "course_beta_feedback");
  // Published without the keep flag: access has ended.
  service = wire("student", "someone-else", { role: "beta" }, { status: "published", beta_keep_access: false });
  assert.deepEqual(await saveBetaFeedbackAction(COURSE_ID, "Late"), { ok: false, error: { key: "course.admin.error.betaNotTester" } });
  // Not a tester at all.
  service = wire("student", "someone-else", null, { status: "draft" });
  assert.deepEqual(await saveBetaFeedbackAction(COURSE_ID, "Hi"), { ok: false, error: { key: "course.admin.error.betaNotTester" } });
  assert.equal(service.calls.upsert.length, 0);
});
