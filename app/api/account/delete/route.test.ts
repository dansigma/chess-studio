import assert from "node:assert/strict";
import test, { afterEach, beforeEach, mock } from "node:test";
import {
  createFakeSupabase,
  mockSupabaseModules,
  nextTestIp,
  setCloudflareEnv,
  type FakeSupabaseClient,
  type FakeTableConfig,
} from "@/src/test-utils/route-test.ts";

const state: { server?: unknown; service?: unknown; public?: unknown } = {};
mockSupabaseModules(state);
const { POST } = await import("./route.ts");

let userId: string;
let server: FakeSupabaseClient;
let service: FakeSupabaseClient;
const verifyPassword = mock.fn<(input: { email: string; password: string }) => Promise<unknown>>();

function emailUser(overrides: Record<string, unknown> = {}) {
  return {
    id: userId,
    email: "User@Test.com",
    last_sign_in_at: new Date().toISOString(),
    app_metadata: { providers: ["email"] },
    identities: [{ provider: "email" }],
    ...overrides,
  };
}

function oauthUser(overrides: Record<string, unknown> = {}) {
  return {
    id: userId,
    email: "User@Test.com",
    last_sign_in_at: new Date().toISOString(),
    app_metadata: { provider: "google", providers: ["google"] },
    identities: [{ provider: "google" }],
    ...overrides,
  };
}

/** Google + e-mail identities: the e-mail one may have no usable password. */
function mixedUser(overrides: Record<string, unknown> = {}) {
  return {
    id: userId,
    email: "User@Test.com",
    last_sign_in_at: new Date().toISOString(),
    app_metadata: { providers: ["email", "google"] },
    identities: [{ provider: "email" }, { provider: "google" }],
    ...overrides,
  };
}

const staleLogin = () => new Date(Date.now() - 60 * 60 * 1000).toISOString();

function install(
  user: Record<string, unknown> | null,
  opts: {
    tables?: Record<string, FakeTableConfig>;
    serviceTables?: Record<string, FakeTableConfig>;
    deleteUserError?: unknown;
  } = {},
) {
  server = createFakeSupabase({
    tables: opts.tables ?? {},
    auth: {
      getUser: async () => ({ data: { user }, error: null }),
      signOut: async () => ({ error: null }),
    },
  });
  state.server = server;
  service = createFakeSupabase({
    tables: opts.serviceTables ?? {},
    deleteUserError: opts.deleteUserError ?? null,
  });
  state.service = service;
}

beforeEach(() => {
  userId = crypto.randomUUID();
  verifyPassword.mock.resetCalls();
  verifyPassword.mock.mockImplementation(async ({ password }) =>
    password === "correct horse"
      ? { data: { user: { id: userId } }, error: null }
      : { data: { user: null }, error: { message: "Invalid login credentials" } },
  );
  state.public = { auth: { signInWithPassword: verifyPassword } };
  setCloudflareEnv({});
  install(emailUser());
});

afterEach(() => {
  setCloudflareEnv({});
});

function post(body: unknown, origin: string | null = "https://app.test", ip = nextTestIp()): Request {
  return new Request("https://app.test/api/account/delete", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-forwarded-for": ip,
      ...(origin ? { Origin: origin } : {}),
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

test("POST returns 403 for a cross-origin request and never deletes", async () => {
  const res = await POST(post({ password: "correct horse" }, "https://evil.test"));
  assert.equal(res.status, 403);
  assert.deepEqual(await res.json(), { ok: false, reason: "forbidden" });
  assert.deepEqual(service.calls.deleteUserById, []);
  assert.equal(verifyPassword.mock.callCount(), 0);
});

test("POST returns 400 for malformed JSON or non-string fields without checking the session", async () => {
  for (const body of ["not-json", { password: 42 }, { confirmEmail: null }]) {
    const res = await POST(post(body));
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.deepEqual(await res.json(), { ok: false, reason: "invalid" });
  }
  assert.equal(server.authCalls.filter((call) => call.method === "getUser").length, 0);
});

test("POST returns 401 without an authenticated session", async () => {
  install(null);
  const res = await POST(post({ password: "correct horse" }));
  assert.equal(res.status, 401);
  assert.deepEqual(await res.json(), { ok: false, reason: "unauthorized" });
  assert.deepEqual(service.calls.deleteUserById, []);
});

test("e-mail user with the wrong password gets 401 reauth_failed and keeps the account", async () => {
  const res = await POST(post({ password: "wrong" }));
  assert.equal(res.status, 401);
  assert.deepEqual(await res.json(), { ok: false, reason: "reauth_failed" });
  assert.deepEqual(verifyPassword.mock.calls[0].arguments, [{ email: "User@Test.com", password: "wrong" }]);
  assert.deepEqual(service.calls.deleteUserById, []);
  assert.deepEqual(service.calls.deleted, []);
});

test("e-mail user whose verified identity is someone else gets 401", async () => {
  verifyPassword.mock.mockImplementation(async () => ({ data: { user: { id: "someone-else" } }, error: null }));
  const res = await POST(post({ password: "correct horse" }));
  assert.equal(res.status, 401);
  assert.deepEqual(service.calls.deleteUserById, []);
});

test("e-mail user without a password gets 401 reauth_failed", async () => {
  const res = await POST(post({}));
  assert.equal(res.status, 401);
  assert.deepEqual(await res.json(), { ok: false, reason: "reauth_failed" });
  assert.equal(verifyPassword.mock.callCount(), 0);
});

test("e-mail user with the correct password deletes the account and signs out", async () => {
  const res = await POST(post({ password: "correct horse" }));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
  // E-mail-keyed cleanup runs first (own e-mail, lowercased), then deleteUser(own id).
  assert.deepEqual(service.calls.deleted, [{ table: "course_admins" }, { table: "coach_invites" }]);
  assert.deepEqual(service.calls.deleteUserById, [{ id: userId }]);
  assert.equal(server.authCalls.some((call) => call.method === "signOut"), true);
});

test("OAuth-only user with a mistyped confirmation e-mail gets 401", async () => {
  install(oauthUser());
  const res = await POST(post({ confirmEmail: "other@test.com" }));
  assert.equal(res.status, 401);
  assert.deepEqual(await res.json(), { ok: false, reason: "reauth_failed" });
  assert.deepEqual(service.calls.deleteUserById, []);
});

test("OAuth-only user with a stale login gets 403 stale_session and keeps the account", async () => {
  install(oauthUser({ last_sign_in_at: new Date(Date.now() - 60 * 60 * 1000).toISOString() }));
  const res = await POST(post({ confirmEmail: "user@test.com" }));
  assert.equal(res.status, 403);
  assert.deepEqual(await res.json(), { ok: false, reason: "stale_session" });
  assert.deepEqual(service.calls.deleteUserById, []);
});

test("OAuth-only user without last_sign_in_at gets 403 stale_session", async () => {
  install(oauthUser({ last_sign_in_at: null }));
  const res = await POST(post({ confirmEmail: "user@test.com" }));
  assert.equal(res.status, 403);
  assert.deepEqual(await res.json(), { ok: false, reason: "stale_session" });
});

test("OAuth-only user with typed e-mail and a fresh login deletes the account", async () => {
  install(oauthUser());
  const res = await POST(post({ confirmEmail: "  USER@test.com " }));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
  assert.deepEqual(service.calls.deleteUserById, [{ id: userId }]);
  assert.equal(verifyPassword.mock.callCount(), 0);
});

test("cleanup failure aborts before deleteUser", async () => {
  install(emailUser(), { serviceTables: { course_admins: { deleteError: { message: "boom" } } } });
  const res = await POST(post({ password: "correct horse" }));
  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), { ok: false, reason: "error" });
  assert.deepEqual(service.calls.deleteUserById, []);
});

test("deleteUser failure returns 500", async () => {
  install(emailUser(), { deleteUserError: { message: "boom" } });
  const res = await POST(post({ password: "correct horse" }));
  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), { ok: false, reason: "error" });
  assert.deepEqual(service.calls.deleteUserById, [{ id: userId }]);
});

test("missing service client after successful re-auth returns 503", async () => {
  state.service = null;
  const res = await POST(post({ password: "correct horse" }));
  assert.equal(res.status, 503);
  assert.deepEqual(await res.json(), { ok: false, reason: "unavailable" });
});

test("rate-limits repeated re-auth failures from one user", async () => {
  const ip = nextTestIp();
  for (let i = 0; i < 10; i += 1) {
    const res = await POST(post({ password: "wrong" }, "https://app.test", ip));
    assert.equal(res.status, 401, `attempt ${i + 1} should reach the password check`);
  }
  const blocked = await POST(post({ password: "wrong" }, "https://app.test", ip));
  assert.equal(blocked.status, 429);
  assert.deepEqual(await blocked.json(), { ok: false, reason: "rate_limited" });
});

test("mixed Google + e-mail account passes on typed e-mail + fresh login when the password is wrong", async () => {
  install(mixedUser());
  const res = await POST(post({ password: "wrong", confirmEmail: "user@test.com" }));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
  assert.deepEqual(service.calls.deleteUserById, [{ id: userId }]);
});

test("mixed Google + e-mail account passes on password alone with a stale login", async () => {
  install(mixedUser({ last_sign_in_at: staleLogin() }));
  const res = await POST(post({ password: "correct horse" }));
  assert.equal(res.status, 200);
  assert.deepEqual(service.calls.deleteUserById, [{ id: userId }]);
});

test("mixed Google + e-mail account with wrong password and stale login gets stale_session", async () => {
  install(mixedUser({ last_sign_in_at: staleLogin() }));
  const res = await POST(post({ password: "wrong", confirmEmail: "user@test.com" }));
  assert.equal(res.status, 403);
  assert.deepEqual(await res.json(), { ok: false, reason: "stale_session" });
  assert.deepEqual(service.calls.deleteUserById, []);
});

test("mixed Google + e-mail account without a password passes on typed e-mail + fresh login", async () => {
  install(mixedUser());
  const res = await POST(post({ confirmEmail: "user@test.com" }));
  assert.equal(res.status, 200);
  assert.equal(verifyPassword.mock.callCount(), 0);
  assert.deepEqual(service.calls.deleteUserById, [{ id: userId }]);
});

test("mixed account with a password but no public client configured gets 503 unavailable", async () => {
  install(mixedUser());
  state.public = null;
  const res = await POST(post({ password: "correct horse", confirmEmail: "user@test.com" }));
  assert.equal(res.status, 503);
  assert.deepEqual(await res.json(), { ok: false, reason: "unavailable" });
  assert.deepEqual(service.calls.deleteUserById, []);
});

test("account without an e-mail address gets contact_support, not a generic re-auth failure", async () => {
  install(emailUser({ email: null }));
  const res = await POST(post({ password: "correct horse" }));
  assert.equal(res.status, 403);
  assert.deepEqual(await res.json(), { ok: false, reason: "contact_support" });
  assert.equal(verifyPassword.mock.callCount(), 0);
  assert.deepEqual(service.calls.deleteUserById, []);
});

test("IP failure quota blocks further failures from one IP but not a correct re-auth", async () => {
  const ip = nextTestIp();
  let blocked = false;
  // Rotate users so only the shared-IP failure quota can trip; earlier
  // tests in this file already spent some of it, so run until the 429.
  for (let attempt = 0; attempt < 40 && !blocked; attempt += 1) {
    userId = crypto.randomUUID();
    install(emailUser());
    const res = await POST(post({ password: "wrong" }, "https://app.test", ip));
    if (res.status === 429) {
      blocked = true;
    } else {
      assert.equal(res.status, 401, `attempt ${attempt + 1} should be a plain re-auth failure`);
    }
  }
  assert.equal(blocked, true, "IP failure quota never tripped");

  // A signed-in caller with the right password from the same IP still gets
  // through: the IP quota counts failures only.
  userId = crypto.randomUUID();
  install(emailUser());
  const res = await POST(post({ password: "correct horse" }, "https://app.test", ip));
  assert.equal(res.status, 200);
  assert.deepEqual(service.calls.deleteUserById, [{ id: userId }]);
});
