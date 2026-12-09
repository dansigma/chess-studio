import assert from "node:assert/strict";
import test, { afterEach, beforeEach } from "node:test";
import {
  createFakeSupabase,
  mockSupabaseModules,
  nextTestIp,
  setCloudflareEnv,
  type FakeSupabaseClient,
  type FakeTableConfig,
} from "@/src/test-utils/route-test.ts";

const state: { server?: unknown; service?: unknown } = {};
mockSupabaseModules(state);
const { POST } = await import("./route.ts");

let userId: string;
let server: FakeSupabaseClient;
let service: FakeSupabaseClient;

function makeUser(overrides: Record<string, unknown> = {}) {
  return {
    id: userId,
    email: "User@Test.com",
    created_at: "2026-01-01T00:00:00Z",
    email_confirmed_at: "2026-01-01T00:00:00Z",
    last_sign_in_at: "2026-12-01T00:00:00Z",
    user_metadata: { display_name: "Danilo" },
    app_metadata: { providers: ["google"] },
    identities: [{ provider: "google" }, { provider: "email" }],
    ...overrides,
  };
}

function install(user: Record<string, unknown> | null, tables: Record<string, FakeTableConfig> = {}) {
  server = createFakeSupabase({
    tables,
    auth: {
      getUser: async () => ({ data: { user }, error: null }),
    },
  });
  state.server = server;
}

beforeEach(() => {
  userId = crypto.randomUUID();
  service = createFakeSupabase({
    tables: {
      role_changes: { selectRows: [{ id: "role-1", user_id: userId }] },
      courses: { selectRows: [{ id: "course-1", created_by: userId }] },
    },
  });
  state.service = service;
  setCloudflareEnv({});
  install(makeUser());
});

afterEach(() => {
  setCloudflareEnv({});
});

function post(origin: string | null = "https://app.test", ip?: string): Request {
  return new Request("https://app.test/api/account/export", {
    method: "POST",
    headers: {
      "x-forwarded-for": ip ?? nextTestIp(),
      ...(origin ? { Origin: origin } : {}),
    },
  });
}

test("POST returns 403 for a cross-origin request without touching Supabase", async () => {
  const res = await POST(post("https://evil.test"));
  assert.equal(res.status, 403);
  assert.deepEqual(await res.json(), { ok: false, reason: "forbidden" });
  assert.deepEqual(server.calls.from, []);
});

test("POST returns 403 when Origin is missing", async () => {
  const res = await POST(post(null));
  assert.equal(res.status, 403);
  assert.deepEqual(server.calls.from, []);
});

test("POST returns 401 without an authenticated session", async () => {
  install(null);
  const res = await POST(post());
  assert.equal(res.status, 401);
  assert.deepEqual(await res.json(), { ok: false, reason: "unauthorized" });
});

test("POST downloads a JSON export of the caller's own rows", async () => {
  install(makeUser(), {
    boards: { selectRows: [{ id: "b1", user_id: userId, title: "Mine" }] },
    game_databases: { selectRows: [{ id: "db1", user_id: userId }, { id: "db2", user_id: userId }] },
    games: {
      selectRows: [
        { id: "g1", database_id: "db1", pgn: "1. e4" },
        { id: "g2", database_id: "someone-elses-db", pgn: "1. d4" },
      ],
    },
  });

  const res = await POST(post());
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-disposition") ?? "", /^attachment; filename="chess-studio-data-\d{4}-\d{2}-\d{2}\.json"$/);
  assert.equal(res.headers.get("cache-control"), "no-store");

  const payload = (await res.json()) as Record<string, unknown>;
  assert.equal(typeof payload.exported_at, "string");
  assert.deepEqual(payload.account, {
    id: userId,
    email: "User@Test.com",
    created_at: "2026-01-01T00:00:00Z",
    email_confirmed_at: "2026-01-01T00:00:00Z",
    last_sign_in_at: "2026-12-01T00:00:00Z",
    providers: ["google", "email"],
    display_name: "Danilo",
    user_metadata: { display_name: "Danilo" },
  });
  assert.deepEqual(payload.boards, [{ id: "b1", user_id: userId, title: "Mine" }]);
  // Games are scoped to the caller's own databases only.
  assert.deepEqual(payload.games, [{ id: "g1", database_id: "db1", pgn: "1. e4" }]);
  // Untouched own tables export as empty arrays, never another user's rows.
  assert.deepEqual(payload.puzzle_progress, []);
  assert.deepEqual(payload.ask_master_conversations, []);
  // Service-read audit/allowlist extras, filtered to this user.
  assert.deepEqual(payload.role_changes, [{ id: "role-1", user_id: userId }]);
  assert.deepEqual(payload.authored_courses, [{ id: "course-1", created_by: userId }]);
  assert.deepEqual(payload.coach_invites, []);
  assert.equal(payload.notes, undefined);
});

test("POST pages through tables larger than one PostgREST page", async () => {
  const boards = Array.from({ length: 1001 }, (_, i) => ({ id: `b${i}`, user_id: userId }));
  install(makeUser(), { boards: { selectRows: boards } });

  const res = await POST(post());
  assert.equal(res.status, 200);
  const payload = (await res.json()) as { boards: unknown[] };
  assert.equal(payload.boards.length, 1001);
});

test("POST degrades service-read tables to null + note when the service client is unavailable", async () => {
  state.service = null;
  const res = await POST(post());
  assert.equal(res.status, 200);
  const payload = (await res.json()) as Record<string, unknown>;
  assert.equal(payload.role_changes, null);
  assert.equal(payload.authored_courses, null);
  assert.ok(Array.isArray(payload.notes));
  assert.deepEqual(payload.boards, []);
});

test("POST returns 500 when an own-table query fails", async () => {
  install(makeUser(), { boards: { selectError: { message: "boom" } } });
  const res = await POST(post());
  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), { ok: false, reason: "error" });
});

test("POST rate-limits the 6th export from one user", async () => {
  for (let i = 0; i < 5; i += 1) {
    const res = await POST(post());
    assert.equal(res.status, 200, `export ${i + 1} should pass`);
  }
  const blocked = await POST(post());
  assert.equal(blocked.status, 429);
  assert.deepEqual(await blocked.json(), { ok: false, reason: "rate_limited" });
  assert.ok(Number(blocked.headers.get("retry-after")) > 0);
});

test("course_comments and course_study_events are read via the service client, not the user session", async () => {
  // In production authenticated has no table-level SELECT on these two, so
  // a user-session select("*") errors; the route must not even try.
  install(makeUser(), {
    course_comments: { selectError: { message: "permission denied for table course_comments" } },
    course_study_events: { selectError: { message: "permission denied for table course_study_events" } },
  });
  state.service = createFakeSupabase({
    tables: {
      course_comments: { selectRows: [{ id: "c1", user_id: userId, body: "hi" }] },
      course_study_events: { selectRows: [{ id: 7, user_id: userId }] },
    },
  });

  const res = await POST(post());
  assert.equal(res.status, 200);
  const payload = (await res.json()) as Record<string, unknown>;
  assert.deepEqual(payload.course_comments, [{ id: "c1", user_id: userId, body: "hi" }]);
  assert.deepEqual(payload.course_study_events, [{ id: 7, user_id: userId }]);
  assert.equal(server.calls.from.includes("course_comments"), false);
  assert.equal(server.calls.from.includes("course_study_events"), false);
});

test("paginated reads order by the primary key, not the constant filter column", async () => {
  // >PAGE_SIZE rows force a second range() page; ordering by the filter
  // column (constant per user) would make pages overlap or skip rows.
  install(makeUser(), {
    boards: { selectRows: Array.from({ length: 1001 }, (_, i) => ({ id: `b${i}`, user_id: userId })) },
    puzzle_seen: { selectRows: Array.from({ length: 1001 }, (_, i) => ({ user_id: userId, puzzle_id: i })) },
  });

  const res = await POST(post());
  assert.equal(res.status, 200);
  const payload = (await res.json()) as Record<string, unknown>;
  assert.equal((payload.boards as unknown[]).length, 1001);
  assert.equal((payload.puzzle_seen as unknown[]).length, 1001);

  const boardOrders = server.calls.order.filter((entry) => entry.table === "boards").map((entry) => entry.column);
  assert.ok(boardOrders.length >= 2, "boards should page at least twice");
  assert.ok(boardOrders.every((column) => column === "id"), `boards ordered by ${boardOrders.join(",")}`);

  const seenOrders = server.calls.order.filter((entry) => entry.table === "puzzle_seen").map((entry) => entry.column);
  assert.deepEqual(seenOrders.slice(0, 2), ["user_id", "puzzle_id"]);
});

test("role_changes export drops the changed_by identifier", async () => {
  state.service = createFakeSupabase({
    tables: {
      role_changes: {
        selectRows: [
          { id: "r1", user_id: userId, old_role: "student", new_role: "coach", changed_by: "admin-uuid", reason: "invited" },
        ],
      },
    },
  });

  const res = await POST(post());
  assert.equal(res.status, 200);
  const payload = (await res.json()) as Record<string, unknown>;
  assert.deepEqual(payload.role_changes, [
    { id: "r1", user_id: userId, old_role: "student", new_role: "coach", reason: "invited" },
  ]);
});

test("games are fetched in 100-database chunks", async () => {
  const databases = Array.from({ length: 250 }, (_, i) => ({ id: `db-${i}`, user_id: userId }));
  const games = Array.from({ length: 250 }, (_, i) => ({ id: `g-${i}`, database_id: `db-${i}` }));
  install(makeUser(), {
    game_databases: { selectRows: databases },
    games: { selectRows: games },
  });

  const res = await POST(post());
  assert.equal(res.status, 200);
  const payload = (await res.json()) as { games: unknown[] };
  assert.equal(payload.games.length, 250);
  assert.equal(server.calls.from.filter((table) => table === "games").length, 3);
});

test("aborts with 413 as soon as the running size estimate passes the cap", async () => {
  install(makeUser(), {
    boards: { selectRows: [{ id: "big", user_id: userId, pgn: "x".repeat(33 * 1024 * 1024) }] },
  });

  const res = await POST(post());
  assert.equal(res.status, 413);
  assert.deepEqual(await res.json(), { ok: false, reason: "too_large" });
  // boards is the fourth own table: the abort stops all later fetches.
  assert.equal(server.calls.from.includes("my_games"), false);
  assert.equal(server.calls.from.includes("games"), false);
});

test("rate-limits the 6th export from one IP across different users", async () => {
  const ip = nextTestIp();
  for (let i = 0; i < 5; i += 1) {
    userId = crypto.randomUUID();
    install(makeUser());
    const res = await POST(post("https://app.test", ip));
    assert.equal(res.status, 200, `export ${i + 1} should pass`);
  }
  userId = crypto.randomUUID();
  install(makeUser());
  const blocked = await POST(post("https://app.test", ip));
  assert.equal(blocked.status, 429);
  assert.deepEqual(await blocked.json(), { ok: false, reason: "rate_limited" });
});
