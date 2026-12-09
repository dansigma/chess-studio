import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { createFakeSupabase, type FakeSupabaseClient } from "../test-utils/route-test.ts";

// SIG-1727: the course routes ask the visitor's session client whether a
// slug that the public read missed is still readable (archived for an
// enrolled student, beta for a tester, …). Per-test variation goes through
// the holder, since mock.module only binds at import time.
const holder: { server: FakeSupabaseClient | null } = { server: null };

mock.module("@/src/lib/supabase/server.ts", {
  namedExports: {
    createServerSupabase: async () => holder.server,
    createPublicServerSupabase: () => null,
  },
});

const { sessionCourseAccess } = await import("./session-course.ts");

const ARCHIVED_ROW = {
  id: "11111111-1111-4111-8111-111111111111",
  slug: "archived-course",
  title: "Archived Course",
  summary: "No longer published.",
  color: "white",
  theme: "openings",
  outline: [],
  cover_url: null,
  video_url: null,
  published_at: "2026-01-01T00:00:00Z",
  status: "archived",
  access_tier: "free",
  price_cents: null,
};

test("unconfigured Supabase reads as missing (the route 404s)", async () => {
  holder.server = null;
  assert.equal(await sessionCourseAccess("archived-course"), "missing");
});

test("no row visible to the session reads as missing", async () => {
  holder.server = createFakeSupabase({ tables: { courses: { maybeSingle: null } } });
  assert.equal(await sessionCourseAccess("nao-existe"), "missing");
});

test("an archived row the session can read is readable", async () => {
  holder.server = createFakeSupabase({ tables: { courses: { maybeSingle: ARCHIVED_ROW } } });
  assert.equal(await sessionCourseAccess("archived-course"), "readable");
});

test("a row that does not map to a course reads as missing", async () => {
  holder.server = createFakeSupabase({
    tables: { courses: { maybeSingle: { ...ARCHIVED_ROW, color: "purple" } } },
  });
  assert.equal(await sessionCourseAccess("archived-course"), "missing");
});

test("a missing-schema failure reads as missing", async () => {
  holder.server = createFakeSupabase({
    tables: { courses: { selectError: { code: "PGRST205", message: "table not found" } } },
  });
  assert.equal(await sessionCourseAccess("archived-course"), "missing");
});

test("a genuine read failure is unavailable, so the browser fallback still decides", async () => {
  holder.server = createFakeSupabase({
    tables: { courses: { selectError: { code: "42501", message: "permission denied" } } },
  });
  assert.equal(await sessionCourseAccess("archived-course"), "unavailable");
});
