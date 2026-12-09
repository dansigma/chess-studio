import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import {
  createFakeSupabase,
  makeGetRequest,
  mockFinishSignIn,
  mockSupabaseModules,
  nextTestIp,
} from "@/src/test-utils/route-test.ts";

const serverState: { server?: unknown } = {};
mockSupabaseModules(serverState);

const signInCalls: unknown[][] = [];
mockFinishSignIn((...args: unknown[]) => {
  signInCalls.push(args);
});

const { GET } = await import("./route.ts");

const user = {
  id: "user-1",
  email: "player@example.com",
  email_confirmed_at: "2026-01-01T00:00:00Z",
  app_metadata: { provider: "email" },
};

function serverWithVerification(result: unknown = { data: { user }, error: null }) {
  const fake = createFakeSupabase({ auth: { verifyOtp: async () => result } });
  serverState.server = fake;
  return fake;
}

function confirm(query: string) {
  return GET(makeGetRequest(`http://x/auth/confirm?${query}`, nextTestIp()));
}

beforeEach(() => {
  signInCalls.length = 0;
});

for (const query of ["token_hash=abc", "type=email", "token_hash=&type=email", "token_hash=abc&type=sms"]) {
  test(`rejects invalid confirmation parameters: ${query}`, async () => {
    const fake = serverWithVerification();
    const res = await confirm(query);
    assert.equal(res.status, 307);
    assert.equal(res.headers.get("location"), "http://x/login?error=auth");
    assert.deepEqual(fake.authCalls, []);
    assert.deepEqual(signInCalls, []);
  });
}

test("verification errors redirect to the auth error", async () => {
  serverWithVerification({ data: { user: null }, error: new Error("expired token") });
  const res = await confirm("token_hash=expired&type=email&next=/courses");
  assert.equal(res.headers.get("location"), "http://x/login?error=auth");
  assert.deepEqual(signInCalls, []);
});

test("successful confirmation finishes sign-in and redirects to next", async () => {
  const fake = serverWithVerification();
  const res = await confirm("token_hash=abc&type=email&next=/courses");
  assert.deepEqual(fake.authCalls, [{ method: "verifyOtp", args: [{ type: "email", token_hash: "abc" }] }]);
  assert.deepEqual(signInCalls, [[user.id, user.email, user.email_confirmed_at, user.app_metadata]]);
  assert.equal(res.status, 307);
  assert.equal(res.headers.get("location"), "http://x/courses");
});

test("SIG-1721: a completed sign-up confirmation lands back on the course next", async () => {
  const fake = serverWithVerification();
  const res = await confirm("token_hash=abc&type=signup&next=%2Fcourses%2Flondon-review");
  assert.deepEqual(fake.authCalls, [
    { method: "verifyOtp", args: [{ type: "signup", token_hash: "abc" }] },
  ]);
  assert.deepEqual(signInCalls, [[user.id, user.email, user.email_confirmed_at, user.app_metadata]]);
  assert.equal(res.status, 307);
  assert.equal(res.headers.get("location"), "http://x/courses/london-review");
});

test("recovery redirects to the new-password screen", async () => {
  const fake = serverWithVerification();
  const res = await confirm("token_hash=abc&type=recovery&next=%2Flogin%2Fupdate-password");
  assert.deepEqual(fake.authCalls, [{ method: "verifyOtp", args: [{ type: "recovery", token_hash: "abc" }] }]);
  assert.equal(res.headers.get("location"), "http://x/login/update-password");
});

test("unsafe next falls back to /studio", async () => {
  serverWithVerification();
  const res = await confirm("token_hash=abc&type=email&next=https://evil.example");
  assert.equal(res.headers.get("location"), "http://x/studio");
});

test("a PKCE code from the default Supabase templates is exchanged for a session", async () => {
  const fake = createFakeSupabase({
    auth: { exchangeCodeForSession: async () => ({ data: { user }, error: null }) },
  });
  serverState.server = fake;
  const res = await confirm("code=pkce-code&next=%2Flogin%2Fupdate-password");
  assert.deepEqual(fake.authCalls, [{ method: "exchangeCodeForSession", args: ["pkce-code"] }]);
  assert.deepEqual(signInCalls, [[user.id, user.email, user.email_confirmed_at, user.app_metadata]]);
  assert.equal(res.headers.get("location"), "http://x/login/update-password");
});

test("a failed PKCE code exchange redirects to the auth error", async () => {
  serverState.server = createFakeSupabase({
    auth: { exchangeCodeForSession: async () => ({ data: { user: null }, error: new Error("bad code") }) },
  });
  const res = await confirm("code=stale&next=/courses");
  assert.equal(res.headers.get("location"), "http://x/login?error=auth");
  assert.deepEqual(signInCalls, []);
});
