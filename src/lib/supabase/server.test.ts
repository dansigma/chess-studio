// SIG-1740: `createServerSupabase` must pass Secure-aware cookieOptions to
// `createServerClient` (the write path behind app/login/actions.ts and the
// app/auth/* callbacks). `next/headers` is already stubbed by test-resolve.mjs.
import assert from "node:assert/strict";
import test, { mock } from "node:test";

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "dummy-key";

const createCalls: unknown[][] = [];
mock.module("@supabase/ssr", {
  namedExports: {
    createServerClient: (...args: unknown[]) => {
      createCalls.push(args);
      return { auth: {} };
    },
  },
});

const { createServerSupabase } = (await import("@/src/lib/supabase/server.ts")) as {
  createServerSupabase: () => Promise<unknown>;
};

async function cookieOptionsFor(nodeEnv: string): Promise<unknown> {
  const env = process.env as Record<string, string | undefined>;
  const original = env.NODE_ENV;
  env.NODE_ENV = nodeEnv;
  try {
    createCalls.length = 0;
    await createServerSupabase();
    assert.equal(createCalls.length, 1, "server client created");
    return (createCalls[0][2] as { cookieOptions?: unknown }).cookieOptions;
  } finally {
    if (original === undefined) {
      delete env.NODE_ENV;
    } else {
      env.NODE_ENV = original;
    }
  }
}

test("SIG-1740 server client cookie is Secure in production", async () => {
  assert.deepEqual(await cookieOptionsFor("production"), {
    secure: true,
    httpOnly: false,
    sameSite: "lax",
    path: "/",
  });
});

test("SIG-1740 server client cookie is not Secure in development (http://localhost)", async () => {
  assert.deepEqual(await cookieOptionsFor("development"), {
    secure: false,
    httpOnly: false,
    sameSite: "lax",
    path: "/",
  });
});
