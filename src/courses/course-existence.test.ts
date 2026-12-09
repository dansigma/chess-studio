import assert from "node:assert/strict";
import { mock, test } from "node:test";

// SIG-1727 (review): the course routes' 404 decision is a
// visitor-independent existence check through the service-role client
// (select `id` only), so the ISR response for a slug is the same for
// every visitor — no session cookies in the render path. Per-test
// variation goes through the holders, since mock.module only binds at
// import time.
const envState: { configured: boolean } = { configured: true };
const serviceState: { client: unknown; calls: number } = { client: null, calls: 0 };

mock.module("@/src/lib/supabase/env.ts", {
  namedExports: {
    isSupabaseConfigured: () => envState.configured,
    getSupabaseUrl: () => "http://stub.invalid",
    getSupabasePublicKey: () => "stub-public-key",
  },
});

mock.module("@/src/lib/supabase/admin.ts", {
  namedExports: {
    createServiceSupabase: () => {
      serviceState.calls += 1;
      return serviceState.client;
    },
  },
});

const { courseSlugLookup } = await import("./course-existence.ts");

type FakeResult = { data: unknown; error: unknown };

function fakeServiceClient(result: FakeResult | Error, seen?: { select?: string; table?: string }) {
  return {
    from: (table: string) => {
      if (seen) seen.table = table;
      return {
        select: (cols: string) => {
          if (seen) seen.select = cols;
          return {
            eq: () => ({
              maybeSingle: async (): Promise<FakeResult> => {
                if (result instanceof Error) throw result;
                return result;
              },
            }),
          };
        },
      };
    },
  };
}

test("Supabase unconfigured: missing without consulting the service client", async () => {
  envState.configured = false;
  serviceState.calls = 0;
  serviceState.client = fakeServiceClient({ data: { id: "x" }, error: null });
  assert.equal(await courseSlugLookup("london"), "missing");
  assert.equal(serviceState.calls, 0);
});

test("configured but no service key: unavailable (browser fallback decides)", async () => {
  envState.configured = true;
  serviceState.client = null;
  assert.equal(await courseSlugLookup("london"), "unavailable");
});

test("an existing slug in any state reads as exists, selecting only id", async () => {
  envState.configured = true;
  const seen: { select?: string; table?: string } = {};
  // The service client bypasses RLS, so an archived row comes back here
  // exactly like a published one — existence, never readability.
  serviceState.client = fakeServiceClient({ data: { id: "course-1" }, error: null }, seen);
  assert.equal(await courseSlugLookup("archived-course"), "exists");
  assert.equal(seen.table, "courses");
  assert.equal(seen.select, "id");
});

test("no row for the slug reads as missing", async () => {
  serviceState.client = fakeServiceClient({ data: null, error: null });
  assert.equal(await courseSlugLookup("nao-existe"), "missing");
});

test("a missing-schema failure reads as missing", async () => {
  serviceState.client = fakeServiceClient({
    data: null,
    error: { code: "PGRST205", message: "table not found" },
  });
  assert.equal(await courseSlugLookup("london"), "missing");
});

test("a genuine read failure is unavailable, so the browser fallback still decides", async () => {
  serviceState.client = fakeServiceClient({
    data: null,
    error: { code: "42501", message: "permission denied" },
  });
  assert.equal(await courseSlugLookup("london"), "unavailable");
});

test("a thrown lookup failure is unavailable", async () => {
  serviceState.client = fakeServiceClient(new Error("network down"));
  assert.equal(await courseSlugLookup("london"), "unavailable");
});
