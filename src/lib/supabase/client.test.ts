// SIG-1740: `createBrowserSupabase` must pass protocol-aware cookieOptions to
// `createBrowserClient` so browser-side session writes are Secure on https.
// The client is a singleton, so this file exercises the first creation on https;
// the http://localhost branch is covered by cookie-options.test.ts (same helper)
// and middleware.test.ts (request-protocol wiring).
import assert from "node:assert/strict";
import test, { mock } from "node:test";

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "dummy-key";

const createCalls: unknown[][] = [];
const fakeClient = { auth: {} };
mock.module("@supabase/ssr", {
  namedExports: {
    createBrowserClient: (...args: unknown[]) => {
      createCalls.push(args);
      return fakeClient;
    },
  },
});

(globalThis as { window?: unknown }).window = {
  location: { protocol: "https:" },
};

const { createBrowserSupabase } = (await import("@/src/lib/supabase/client.ts")) as {
  createBrowserSupabase: () => unknown;
};

test("SIG-1740 browser client cookie is Secure on https", () => {
  const client = createBrowserSupabase();
  assert.equal(client, fakeClient);
  assert.equal(createCalls.length, 1, "browser client created once");
  const options = (createCalls[0][2] as { cookieOptions?: unknown }).cookieOptions;
  assert.deepEqual(options, { secure: true, httpOnly: false, sameSite: "lax", path: "/" });
});
