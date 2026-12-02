import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test, { mock } from "node:test";
import {
  createFakeSupabase,
  mockFetch,
  mockFinishSignIn,
  mockSupabaseModules,
} from "@/src/test-utils/route-test.ts";

const serverState: { server?: unknown } = {};
mockSupabaseModules(serverState);

const finish = mock.fn<(...args: unknown[]) => void>();
mockFinishSignIn(finish);

const cookieStore = {
  get: mock.fn<(name: string) => { value: string } | undefined>(),
  set: mock.fn<(name: string, value: string, options: object) => void>(),
};
mock.module("next/headers", { namedExports: { cookies: async () => cookieStore } });

const { GET: start } = await import("./start/route.ts");
const { GET: callback } = await import("./callback/route.ts");

const origin = "https://xadrez.digital";
const cookieName = "google_oauth";
const callbackUrl = `${origin}/auth/google/callback`;
const attempt = { state: "expected-state", rawNonce: "raw-nonce", next: "/courses?tab=mine" };
const cookieOptions = { httpOnly: true, secure: true, sameSite: "lax", path: "/auth/google" };

const testEnv = {
  NEXT_PUBLIC_SITE_URL: origin,
  GOOGLE_OAUTH_CLIENT_ID: "client-id",
  GOOGLE_OAUTH_CLIENT_SECRET: "client-secret",
};
const originalEnv = Object.keys(testEnv).map((name) => [name, process.env[name]] as const);

test.beforeEach(() => {
  Object.assign(process.env, testEnv);
  serverState.server = undefined;
  finish.mock.resetCalls();
  cookieStore.get.mock.resetCalls();
  cookieStore.get.mock.mockImplementation(() => ({ value: JSON.stringify(attempt) }));
  cookieStore.set.mock.resetCalls();
});

test.afterEach(() => {
  for (const [name, value] of originalEnv) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

test("start sets a short-lived cookie and sends Google the site callback and hashed nonce", async () => {
  const response = await start(new Request(`${origin}/auth/google/start?next=https://evil.example`));
  assert.equal(response.status, 302);
  assert.equal(response.headers.get("cache-control"), "no-store");

  assert.equal(cookieStore.set.mock.callCount(), 1);
  const [name, value, options] = cookieStore.set.mock.calls[0].arguments;
  assert.equal(name, cookieName);
  assert.deepEqual(options, { ...cookieOptions, maxAge: 600 });
  const { state, rawNonce, next } = JSON.parse(value);
  assert.match(state, /^[A-Za-z0-9_-]{43}$/);
  assert.match(rawNonce, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(state, rawNonce);
  assert.equal(next, "/studio");

  const google = new URL(response.headers.get("location")!);
  assert.equal(google.origin + google.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
  assert.deepEqual(Object.fromEntries(google.searchParams), {
    client_id: "client-id",
    redirect_uri: callbackUrl,
    response_type: "code",
    scope: "openid email profile",
    state,
    nonce: createHash("sha256").update(rawNonce).digest("hex"),
    prompt: "select_account",
  });
});

test("start on another host moves to the callback host before setting the cookie", async () => {
  const response = await start(new Request("https://www.xadrez.digital/auth/google/start?next=/courses"));
  assert.equal(response.headers.get("location"), `${origin}/auth/google/start?next=%2Fcourses`);
  assert.equal(cookieStore.set.mock.callCount(), 0);
});

test("start uses a non-Secure cookie on HTTP localhost", async () => {
  delete process.env.NEXT_PUBLIC_SITE_URL;
  const response = await start(new Request("http://localhost:3001/auth/google/start"));
  const google = new URL(response.headers.get("location")!);
  assert.equal(google.searchParams.get("redirect_uri"), "http://localhost:3001/auth/google/callback");
  assert.deepEqual(cookieStore.set.mock.calls[0].arguments[2], {
    ...cookieOptions, secure: false, maxAge: 600,
  });
});

test("start falls back to Supabase PKCE when either credential is missing", async () => {
  delete process.env.GOOGLE_OAUTH_CLIENT_SECRET;
  const supabaseUrl = "https://example.supabase.co/auth/v1/authorize";
  const fake = createFakeSupabase({
    auth: { signInWithOAuth: async () => ({ data: { url: supabaseUrl }, error: null }) },
  });
  serverState.server = fake;

  const response = await start(new Request(`${origin}/auth/google/start?next=/courses`));
  assert.equal(response.status, 302);
  assert.equal(response.headers.get("location"), supabaseUrl);
  assert.equal(cookieStore.set.mock.callCount(), 0);
  assert.deepEqual(fake.authCalls, [{
    method: "signInWithOAuth",
    args: [{
      provider: "google",
      options: { redirectTo: `${origin}/auth/callback?next=%2Fcourses`, skipBrowserRedirect: true },
    }],
  }]);
});

function assertCookieCleared() {
  assert.deepEqual(cookieStore.set.mock.calls.map((call) => call.arguments), [
    [cookieName, "", { ...cookieOptions, maxAge: 0 }],
  ]);
}

const validQuery = "code=test-code&state=expected-state";
for (const [label, query] of [
  ["mismatched state", "code=test-code&state=wrong"],
  ["missing state", "code=test-code"],
  ["Google cancellation", `${validQuery}&error=access_denied`],
  ["missing cookie", validQuery],
]) {
  test(`callback clears the cookie and rejects ${label}`, async (t) => {
    if (label === "missing cookie") cookieStore.get.mock.mockImplementation(() => undefined);
    const fetch = t.mock.method(globalThis, "fetch", async () => Response.json({}));
    const response = await callback(new Request(`${callbackUrl}?${query}`));
    assert.equal(response.headers.get("location"), `${origin}/login?error=auth`);
    assertCookieCleared();
    assert.equal(fetch.mock.callCount(), 0);
    assert.equal(finish.mock.callCount(), 0);
  });
}

test("callback rejects a failed token exchange after clearing the cookie", async (t) => {
  mockFetch(t, () => {
    assertCookieCleared();
    return new Response(null, { status: 400 });
  });
  const response = await callback(new Request(`${callbackUrl}?${validQuery}`));
  assert.equal(response.headers.get("location"), `${origin}/login?error=auth`);
  assert.equal(finish.mock.callCount(), 0);
});

test("callback rejects a Supabase sign-in error", async (t) => {
  mockFetch(t, () => Response.json({ id_token: "id-token" }));
  serverState.server = createFakeSupabase({
    auth: { signInWithIdToken: async () => ({ data: { user: null }, error: new Error() }) },
  });
  const response = await callback(new Request(`${callbackUrl}?${validQuery}`));
  assert.equal(response.headers.get("location"), `${origin}/login?error=auth`);
  assertCookieCleared();
  assert.equal(finish.mock.callCount(), 0);
});

test("callback exchanges the code, passes Supabase the raw nonce and finishes sign-in", async (t) => {
  const user = { id: "existing-user", email: "player@example.com", app_metadata: { provider: "google" } };
  const fake = createFakeSupabase({
    auth: { signInWithIdToken: async () => ({ data: { user }, error: null }) },
  });
  serverState.server = fake;
  mockFetch(t, (url, init) => {
    assertCookieCleared();
    assert.equal(url, "https://oauth2.googleapis.com/token");
    assert.equal(init?.method, "POST");
    assert.ok(init?.body instanceof URLSearchParams);
    assert.deepEqual(Object.fromEntries(init.body), {
      code: "test-code",
      client_id: "client-id",
      client_secret: "client-secret",
      redirect_uri: callbackUrl,
      grant_type: "authorization_code",
    });
    return Response.json({ id_token: "id-token" });
  });

  const response = await callback(new Request(`${callbackUrl}?${validQuery}&next=/studio`));
  assert.equal(response.status, 302);
  assert.equal(response.headers.get("location"), `${origin}${attempt.next}`);
  assert.deepEqual(fake.authCalls, [{
    method: "signInWithIdToken",
    args: [{ provider: "google", token: "id-token", nonce: attempt.rawNonce }],
  }]);
  assert.deepEqual(finish.mock.calls.map((call) => call.arguments), [
    [user.id, user.email, null, user.app_metadata],
  ]);
});
