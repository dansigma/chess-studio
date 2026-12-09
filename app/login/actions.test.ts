// Tests for the login server actions: reset/signup/signin flows, error
// mapping, rate limiting, `finishSignIn` handoff, and safe-`next` redirects
// (see `.artifacts/plans/issue-932.md` Phase 2).
import test from "node:test";
import assert from "node:assert/strict";
import {
  createFakeSupabase,
  mockFinishSignIn,
  mockSupabaseModules,
  nextTestIp,
  setRequestHeaders,
} from "@/src/test-utils/route-test.ts";
import { redirectUrl } from "@/src/test-utils/stubs/next-navigation.ts";

delete process.env.NEXT_PUBLIC_SITE_URL;

const serverState: { server?: unknown } = {};
mockSupabaseModules(serverState);

const signInCalls: Array<{ id: string; email: unknown; confirmed: unknown }> = [];
mockFinishSignIn(async (userId: string, email: unknown, confirmed: unknown) => {
  signInCalls.push({ id: userId, email, confirmed });
});

const { submitAuth, signOut } = await import("./actions.ts");

function form(entries: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(entries)) {
    data.append(key, value);
  }
  return data;
}

/** Headers for one request: unique IP (isolates the in-memory limiter). */
function withRequest(ip = nextTestIp()) {
  const headers = new Headers({
    origin: "http://app.test",
    "x-forwarded-for": ip,
  });
  setRequestHeaders(headers);
}

function serverWithAuth(handlers: Record<string, (...args: never[]) => Promise<unknown>>) {
  const fake = createFakeSupabase({ auth: handlers });
  serverState.server = fake;
  return fake;
}

test("unconfigured Supabase returns an error", async () => {
  serverState.server = null;
  withRequest();
  const state = await submitAuth({}, form({ mode: "signin", email: "a@b.c", password: "secret1" }));
  assert.deepEqual(state, { error: { key: "auth.error.supabaseNotConfigured" } });
});

test("missing email is rejected before any Supabase call", async () => {
  const fake = serverWithAuth({});
  withRequest();
  const state = await submitAuth({}, form({ mode: "signin", email: "", password: "secret1" }));
  assert.deepEqual(state, { error: { key: "auth.error.enterEmail" } });
  assert.deepEqual(fake.authCalls, []);
});

test("reset success returns the generic message", async () => {
  const fake = serverWithAuth({
    resetPasswordForEmail: async () => ({ error: null }),
  });
  withRequest();
  const state = await submitAuth({}, form({ mode: "reset", email: "Player@Example.com" }));
  assert.deepEqual(state, { message: { key: "auth.message.resetSent" } });
  assert.equal(fake.authCalls.length, 1);
  assert.equal(fake.authCalls[0].method, "resetPasswordForEmail");
  const [emailArg, optionsArg] = fake.authCalls[0].args as [string, { redirectTo: string }];
  assert.equal(emailArg, "player@example.com");
  assert.equal(
    optionsArg.redirectTo,
    "http://app.test/auth/confirm?next=%2Flogin%2Fupdate-password",
  );
});

test("reset upstream error maps to a generic message", async () => {
  serverWithAuth({ resetPasswordForEmail: async () => ({ error: new Error("boom") }) });
  withRequest();
  const state = await submitAuth({}, form({ mode: "reset", email: "a@b.c" }));
  assert.deepEqual(state, { error: { key: "auth.error.resetSendFailed" } });
});

test("reset rate-limits after 10 attempts from one IP", async () => {
  serverWithAuth({ resetPasswordForEmail: async () => ({ error: null }) });
  const ip = nextTestIp();
  let last = {};
  for (let i = 0; i < 11; i += 1) {
    withRequest(ip);
    last = await submitAuth({}, form({ mode: "reset", email: "a@b.c" }));
  }
  assert.deepEqual(last, TOO_MANY);
});

test("signup calls signUp with emailRedirectTo containing the safe next", async () => {
  const fake = serverWithAuth({
    signUp: async () => ({
      data: { user: { id: "new-user", email: "new@example.com", identities: [{ provider: "email" }] } },
      error: null,
    }),
  });
  withRequest();
  const state = await submitAuth(
    {},
    form({ mode: "signup", email: "new@example.com", password: "secret1234", next: "/courses" }),
  );
  assert.deepEqual(state, { message: { key: "auth.message.signupConfirm" } });
  assert.equal(fake.authCalls.length, 1);
  const [creds] = fake.authCalls[0].args as [
    { email: string; password: string; options: { emailRedirectTo: string } },
  ];
  assert.equal(creds.email, "new@example.com");
  assert.equal(
    creds.options.emailRedirectTo,
    "http://app.test/auth/confirm?next=%2Fcourses",
  );
});

test("SIG-1739: signup returns the identical result for a new user and an existing email (empty identities)", async () => {
  const expected = { message: { key: "auth.message.signupConfirm" } };

  serverWithAuth({
    signUp: async () => ({
      data: { user: { id: "new-user", email: "new@example.com", identities: [{ provider: "email" }] } },
      error: null,
    }),
  });
  withRequest();
  const newUserState = await submitAuth(
    {},
    form({ mode: "signup", email: "new@example.com", password: "secret1234", next: "/courses" }),
  );
  assert.deepEqual(newUserState, expected);

  // Existing email with confirmations on: Supabase returns a user with
  // empty `identities` and sends no confirmation email. The client-visible
  // result must not differ, or sign-up enumerates registered emails.
  serverWithAuth({
    signUp: async () => ({
      data: { user: { id: "existing-user", email: "taken@example.com", identities: [] } },
      error: null,
    }),
  });
  withRequest();
  const existingUserState = await submitAuth(
    {},
    form({ mode: "signup", email: "taken@example.com", password: "secret1234", next: "/courses" }),
  );
  assert.deepEqual(existingUserState, expected);
  assert.deepEqual(existingUserState, newUserState);

  // A null user (no session until confirmation) takes the same path.
  serverWithAuth({ signUp: async () => ({ data: { user: null }, error: null }) });
  withRequest();
  const nullUserState = await submitAuth(
    {},
    form({ mode: "signup", email: "pending@example.com", password: "secret1234", next: "/courses" }),
  );
  assert.deepEqual(nullUserState, expected);
});

test("signup upstream error maps to a generic message", async () => {
  serverWithAuth({ signUp: async () => ({ error: new Error("taken") }) });
  withRequest();
  const state = await submitAuth(
    {},
    form({ mode: "signup", email: "new@example.com", password: "secret1234" }),
  );
  assert.deepEqual(state, { error: { key: "auth.error.signupFailed" } });
});

test("short password on signup is rejected", async () => {
  const fake = serverWithAuth({});
  withRequest();
  const state = await submitAuth(
    {},
    form({ mode: "signup", email: "a@b.c", password: "short" }),
  );
  assert.deepEqual(state, { error: { key: "auth.error.passwordTooShort", vars: { min: 10 } } });
  assert.deepEqual(fake.authCalls, []);
});

test("empty password on signin is rejected", async () => {
  const fake = serverWithAuth({});
  withRequest();
  const state = await submitAuth(
    {},
    form({ mode: "signin", email: "a@b.c", password: "" }),
  );
  assert.deepEqual(state, { error: { key: "auth.error.enterPassword" } });
  assert.deepEqual(fake.authCalls, []);
});

test("short password on signin is forwarded to signInWithPassword for legacy accounts", async () => {
  const fake = serverWithAuth({
    signInWithPassword: async () => ({ data: {}, error: new Error("Invalid login credentials") }),
  });
  withRequest();
  const state = await submitAuth(
    {},
    form({ mode: "signin", email: "legacy@example.com", password: "secret" }),
  );
  assert.deepEqual(state, { error: { key: "auth.error.invalidCredentials" } });
  assert.equal(fake.authCalls.length, 1);
  const [creds] = fake.authCalls[0].args as [{ email: string; password: string }];
  assert.equal(creds.password, "secret");
});

test("invalid credentials map to a friendly message", async () => {
  serverWithAuth({
    signInWithPassword: async () => ({ data: {}, error: new Error("Invalid login credentials") }),
  });
  withRequest();
  const state = await submitAuth(
    {},
    form({ mode: "signin", email: "a@b.c", password: "secret1" }),
  );
  assert.deepEqual(state, { error: { key: "auth.error.invalidCredentials" } });
});

test("unconfirmed email maps to the confirm-email message", async () => {
  serverWithAuth({
    signInWithPassword: async () => ({ data: {}, error: new Error("Email not confirmed") }),
  });
  withRequest();
  const state = await submitAuth(
    {},
    form({ mode: "signin", email: "a@b.c", password: "secret1" }),
  );
  assert.deepEqual(state, { error: { key: "auth.error.emailNotConfirmed" } });
});

test("signin success hands (id, email, confirmed) to finishSignIn then redirects", async () => {
  signInCalls.length = 0;
  serverWithAuth({
    signInWithPassword: async () => ({
      data: {
        user: {
          id: "user-9",
          email: "player@example.com",
          email_confirmed_at: "2026-02-02T00:00:00Z",
        },
      },
      error: null,
    }),
  });
  withRequest();
  const thrown = await submitAuth(
    {},
    form({ mode: "signin", email: "player@example.com", password: "secret1", next: "/courses" }),
  ).then(
    () => null,
    (error: unknown) => error,
  );
  assert.deepEqual(signInCalls, [
    { id: "user-9", email: "player@example.com", confirmed: "2026-02-02T00:00:00Z" },
  ]);
  assert.equal(redirectUrl(thrown), "/courses");
});

test("signin success with an evil next redirects to /studio", async () => {
  serverWithAuth({
    signInWithPassword: async () => ({
      data: {
        user: { id: "user-9", email: "player@example.com", email_confirmed_at: null },
      },
      error: null,
    }),
  });
  withRequest();
  const thrown = await submitAuth(
    {},
    form({ mode: "signin", email: "player@example.com", password: "secret1", next: "//evil" }),
  ).then(
    () => null,
    (error: unknown) => error,
  );
  assert.equal(redirectUrl(thrown), "/studio");
});

const TOO_MANY = { error: { key: "auth.error.rateLimited" } };

test("signin rate-limits the 11th attempt from one IP without calling signInWithPassword", async () => {
  const fake = serverWithAuth({
    signInWithPassword: async () => ({ data: {}, error: new Error("Invalid login credentials") }),
  });
  const ip = nextTestIp();
  let last: unknown = {};
  for (let i = 0; i < 11; i += 1) {
    withRequest(ip);
    // Distinct emails so only the per-IP key trips.
    last = await submitAuth({}, form({ mode: "signin", email: `ip-${ip}-${i}@example.com`, password: "secret1" }));
  }
  assert.deepEqual(last, TOO_MANY);
  assert.equal(fake.authCalls.length, 10);
});

test("signin rate-limits the 11th attempt for one email across different IPs", async () => {
  const fake = serverWithAuth({
    signInWithPassword: async () => ({ data: {}, error: new Error("Invalid login credentials") }),
  });
  let last: unknown = {};
  for (let i = 0; i < 11; i += 1) {
    withRequest(nextTestIp());
    last = await submitAuth({}, form({ mode: "signin", email: "Victim@Example.com", password: "secret1" }));
  }
  assert.deepEqual(last, TOO_MANY);
  assert.equal(fake.authCalls.length, 10);
});

test("signOut signs out then redirects to /login", async () => {
  const fake = serverWithAuth({ signOut: async () => ({ error: null }) });
  withRequest();
  const thrown = await signOut().then(
    () => null,
    (error: unknown) => error,
  );
  assert.deepEqual(
    fake.authCalls.map((call) => call.method),
    ["signOut"],
  );
  assert.equal(redirectUrl(thrown), "/login");
});

test("SIG-1760: signOut with a coach-invite next returns to login on the sign-up tab", async () => {
  const fake = serverWithAuth({ signOut: async () => ({ error: null }) });
  withRequest();
  const thrown = await signOut("/coach-invite/tok-123").then(
    () => null,
    (error: unknown) => error,
  );
  assert.deepEqual(
    fake.authCalls.map((call) => call.method),
    ["signOut"],
  );
  assert.equal(redirectUrl(thrown), "/login?next=%2Fcoach-invite%2Ftok-123&mode=signup");
});

test("SIG-1760: signOut keeps a non-invite next without forcing sign-up mode", async () => {
  serverWithAuth({ signOut: async () => ({ error: null }) });
  withRequest();
  const thrown = await signOut("/studio").then(
    () => null,
    (error: unknown) => error,
  );
  assert.equal(redirectUrl(thrown), "/login?next=%2Fstudio");
});

test("SIG-1760: signOut drops a rejected next instead of redirecting off-site", async () => {
  serverWithAuth({ signOut: async () => ({ error: null }) });
  withRequest();
  const thrown = await signOut("//evil.example/coach-invite/tok-123").then(
    () => null,
    (error: unknown) => error,
  );
  assert.equal(redirectUrl(thrown), "/login");
});

test("production: reset without NEXT_PUBLIC_SITE_URL fails closed and does not call Supabase", async () => {
  const originalEnv = process.env.NODE_ENV;
  const originalSiteUrl = process.env.NEXT_PUBLIC_SITE_URL;
  const originalError = console.error;
  let loggedError = "";
  try {
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    delete process.env.NEXT_PUBLIC_SITE_URL;
    console.error = (...args: unknown[]) => {
      loggedError = args.map(String).join(" ");
    };
    const fake = serverWithAuth({
      resetPasswordForEmail: async () => ({ error: null }),
    });
    withRequest();
    const state = await submitAuth({}, form({ mode: "reset", email: "player@example.com" }));
    assert.deepEqual(state, { error: { key: "auth.error.resetSendFailed" } });
    assert.equal(fake.authCalls.length, 0);
    assert.match(loggedError, /NEXT_PUBLIC_SITE_URL is required in production/);
  } finally {
    (process.env as Record<string, string | undefined>).NODE_ENV = originalEnv;
    if (originalSiteUrl !== undefined) {
      process.env.NEXT_PUBLIC_SITE_URL = originalSiteUrl;
    } else {
      delete process.env.NEXT_PUBLIC_SITE_URL;
    }
    console.error = originalError;
  }
});

test("production: signup without NEXT_PUBLIC_SITE_URL fails closed and does not call Supabase", async () => {
  const originalEnv = process.env.NODE_ENV;
  const originalSiteUrl = process.env.NEXT_PUBLIC_SITE_URL;
  const originalError = console.error;
  let loggedError = "";
  try {
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    delete process.env.NEXT_PUBLIC_SITE_URL;
    console.error = (...args: unknown[]) => {
      loggedError = args.map(String).join(" ");
    };
    const fake = serverWithAuth({
      signUp: async () => ({ data: { user: null }, error: null }),
    });
    withRequest();
    const state = await submitAuth(
      {},
      form({ mode: "signup", email: "player@example.com", password: "secret1234", next: "/courses" }),
    );
    assert.deepEqual(state, { error: { key: "auth.error.signupFailed" } });
    assert.equal(fake.authCalls.length, 0);
    assert.match(loggedError, /NEXT_PUBLIC_SITE_URL is required in production/);
  } finally {
    (process.env as Record<string, string | undefined>).NODE_ENV = originalEnv;
    if (originalSiteUrl !== undefined) {
      process.env.NEXT_PUBLIC_SITE_URL = originalSiteUrl;
    } else {
      delete process.env.NEXT_PUBLIC_SITE_URL;
    }
    console.error = originalError;
  }
});

test("production: valid NEXT_PUBLIC_SITE_URL is used for reset and signup ignoring request origin", async () => {
  const originalEnv = process.env.NODE_ENV;
  const originalSiteUrl = process.env.NEXT_PUBLIC_SITE_URL;
  try {
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    process.env.NEXT_PUBLIC_SITE_URL = "https://chess.example.com/";

    let resetRedirectTo = "";
    let signupRedirectTo = "";
    serverWithAuth({
      resetPasswordForEmail: async (_email, options) => {
        resetRedirectTo = (options as { redirectTo?: string })?.redirectTo ?? "";
        return { error: null };
      },
      signUp: async (_credentials) => {
        const opts = (_credentials as { options?: { emailRedirectTo?: string } })?.options;
        signupRedirectTo = opts?.emailRedirectTo ?? "";
        return { data: { user: null }, error: null };
      },
    });

    withRequest();
    await submitAuth({}, form({ mode: "reset", email: "player@example.com" }));
    assert.equal(
      resetRedirectTo,
      "https://chess.example.com/auth/confirm?next=%2Flogin%2Fupdate-password",
    );

    withRequest();
    await submitAuth(
      {},
      form({ mode: "signup", email: "player@example.com", password: "secret1234", next: "/courses" }),
    );
    assert.equal(
      signupRedirectTo,
      "https://chess.example.com/auth/confirm?next=%2Fcourses",
    );
  } finally {
    (process.env as Record<string, string | undefined>).NODE_ENV = originalEnv;
    if (originalSiteUrl !== undefined) {
      process.env.NEXT_PUBLIC_SITE_URL = originalSiteUrl;
    } else {
      delete process.env.NEXT_PUBLIC_SITE_URL;
    }
  }
});
