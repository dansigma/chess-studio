import assert from "node:assert/strict";
import test from "node:test";
import { askMasterLimits } from "@/src/lib/ask-master/quota";
import { mockSupabaseModules, type FakeSupabaseState } from "@/src/test-utils/route-test.ts";

const state: FakeSupabaseState = {};
mockSupabaseModules(state);
const { GET } = await import("./route.ts");

type ProfileLookup =
  | { role: string }
  | { error: string }
  | "throw";

/**
 * Server fake answering both tables the route reads: `profiles` (role
 * resolution, SIG-1725) and `ask_master_usage` (today's count).
 */
function usageServer(user: Record<string, unknown>, profile: ProfileLookup, questions: number) {
  const filters: [string, string][] = [];
  const usageQuery = {
    select(column: string) {
      assert.equal(column, "questions");
      return usageQuery;
    },
    eq(column: string, value: string) {
      filters.push([column, value]);
      return usageQuery;
    },
    async maybeSingle() {
      return { data: { questions } };
    },
  };
  state.server = {
    auth: { getUser: async () => ({ data: { user } }) },
    from(table: string) {
      if (table === "profiles") {
        if (profile === "throw") throw new Error("profiles unavailable");
        return {
          select: (column: string) => {
            assert.equal(column, "role");
            return {
              eq: () => ({
                async maybeSingle() {
                  return "error" in profile
                    ? { data: null, error: { message: profile.error } }
                    : { data: { role: profile.role }, error: null };
                },
              }),
            };
          },
        };
      }
      assert.equal(table, "ask_master_usage");
      return usageQuery;
    },
  };
  return filters;
}

/** Run `run` with the given limit env vars, restoring `process.env` after. */
async function withLimits(env: Record<string, string>, run: () => Promise<void>): Promise<void> {
  const original = { ...process.env };
  Object.assign(process.env, env);
  try {
    await run();
  } finally {
    process.env = original;
  }
}

test("quota requires a verified user", async () => {
  state.server = { auth: { getUser: async () => ({ data: { user: null } }) } };
  const response = await GET();
  assert.equal(response.status, 401);
  assert.equal(response.headers.get("Cache-Control"), "private, no-store");
});

test("quota queries the signed-in user's usage and returns remaining questions", async () => {
  const user = { id: "user-123" };
  const filters = usageServer(user, { role: "student" }, askMasterLimits().userLimit - 1);
  const response = await GET();
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { questionsLeft: 1 });
  assert.deepEqual(filters, [["user_id", user.id], ["day", new Date().toISOString().slice(0, 10)]]);
});

test("quota applies the admin daily limit for admins (SIG-1725)", async () => {
  await withLimits({ ASK_MASTER_USER_DAILY_LIMIT: "5", ASK_MASTER_ADMIN_USER_DAILY_LIMIT: "20" }, async () => {
    // 15 used today: 5 left of the admin limit (the regular limit would be 0).
    usageServer({ id: "admin-1" }, { role: "admin" }, 15);
    const response = await GET();
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { questionsLeft: 5 });
  });
});

test("quota fails closed to the regular daily limit when role resolution fails (SIG-1725)", async () => {
  await withLimits({ ASK_MASTER_USER_DAILY_LIMIT: "5", ASK_MASTER_ADMIN_USER_DAILY_LIMIT: "20" }, async () => {
    for (const profile of ["throw", { error: "database error" }, { role: "student" }] as const) {
      // 4 used today: 1 left of the regular limit, never the admin limit.
      usageServer({ id: "user-9" }, profile, 4);
      const response = await GET();
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { questionsLeft: 1 });
    }
  });
});
