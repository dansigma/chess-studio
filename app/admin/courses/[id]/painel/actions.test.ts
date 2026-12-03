// SIG-1655: the dashboard action is admin-only and reads through the service client.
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

const { loadCourseDashboardAction } = await import("./actions.ts");

const ID = "11111111-1111-4111-8111-111111111111";
const USER = { id: "u1", email: "a@example.com", email_confirmed_at: "2026-01-01T00:00:00Z" };

function wire(user: typeof USER | null, role: unknown) {
  serverState.server = createFakeSupabase({
    tables: { profiles: { maybeSingle: role === null ? null : { role } } },
    auth: { getUser: async () => ({ data: { user }, error: null }) },
  });
  const base = createFakeSupabase({ tables: { courses: { maybeSingle: { id: ID, title: "Dash", outline: [] } } } });
  const service = Object.assign(base, { rpc: async () => ({ data: [], error: null }) });
  serviceState.service = service;
  return service;
}

test("anonymous, student and coach are forbidden", async () => {
  wire(null, null);
  assert.deepEqual(await loadCourseDashboardAction(ID), { ok: false, code: "forbidden" });
  for (const role of ["student", "coach"]) {
    wire(USER, role);
    assert.deepEqual(await loadCourseDashboardAction(ID), { ok: false, code: "forbidden" });
  }
});

test("admin gets the dashboard, bad ids are rejected", async () => {
  wire(USER, "admin");
  assert.deepEqual(await loadCourseDashboardAction("nope"), { ok: false, code: "invalid_id" });
  const result = await loadCourseDashboardAction(ID);
  assert.equal(result.ok, true);
  assert.equal(result.ok && result.data.title, "Dash");
});
