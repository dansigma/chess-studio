// SIG-1656: the overview action is admin-only and reads through the service client.
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { createFakeSupabase } from "@/src/test-utils/route-test.ts";

const serverState: { server?: unknown } = {};
const serviceState: { service?: unknown } = {};
mock.module("@/src/lib/supabase/server.ts", {
  namedExports: { createServerSupabase: async () => serverState.server ?? null, createPublicServerSupabase: () => null },
});
mock.module("@/src/lib/supabase/admin.ts", {
  namedExports: { createServiceSupabase: () => serviceState.service ?? null },
});

const { loadCoursesOverviewAction } = await import("./overview-actions.ts");

const USER = { id: "u1", email: "a@example.com", email_confirmed_at: "2026-01-01T00:00:00Z" };
const SOURCE = {
  course_id: "c1", title: "T", status: "published", access_tier: "free", price_cents: null, currency: "BRL",
  author_name: null, updated_at: "2026-12-01T00:00:00Z", students: 4, active: 2, completed: 1, progress_sum: 200,
  paid_purchases: 0, refunded_purchases: 0, purchases_total: 0, money: [], rating_average: null, rating_count: 0,
};

function wire(user: typeof USER | null, role: unknown) {
  serverState.server = createFakeSupabase({
    tables: { profiles: { maybeSingle: role === null ? null : { role } } },
    auth: { getUser: async () => ({ data: { user }, error: null }) },
  });
  const calls: unknown[] = [];
  serviceState.service = Object.assign(createFakeSupabase({ tables: {} }), {
    rpc: async (name: string, args: unknown) => {
      calls.push([name, args]);
      return { data: [SOURCE], error: null };
    },
  });
  return calls;
}

test("anonymous, student and coach are forbidden and never reach the service client", async () => {
  let calls = wire(null, null);
  assert.deepEqual(await loadCoursesOverviewAction(30), { ok: false, code: "forbidden" });
  assert.equal(calls.length, 0);
  for (const role of ["student", "coach"]) {
    calls = wire(USER, role);
    assert.deepEqual(await loadCoursesOverviewAction(30), { ok: false, code: "forbidden" });
    assert.equal(calls.length, 0);
  }
});

test("admin gets rows for a valid period; bad periods are rejected", async () => {
  const calls = wire(USER, "admin");
  assert.deepEqual(await loadCoursesOverviewAction(5), { ok: false, code: "invalid_period" });
  const result = await loadCoursesOverviewAction(null);
  assert.equal(result.ok, true);
  assert.equal(result.ok && result.rows[0].averageProgress, 50);
  assert.deepEqual(calls, [["admin_courses_overview", { p_days: null }]]);
});
