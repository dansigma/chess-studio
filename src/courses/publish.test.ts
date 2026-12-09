// Tests for the SIG-1113 course review workflow: coach draft save and
// submit, admin approve/reject/unpublish/archive, the uniform canTransition
// gate on every status-changing write, and the visibility-rule revalidation
// (revalidate on crossing the published boundary, never on a plain save).
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import {
  createFakeSupabase,
  nextTestIp,
  setRequestHeaders,
} from "@/src/test-utils/route-test.ts";
import { resetRevalidateCalls, revalidateCalls } from "@/src/test-utils/stubs/next-cache.ts";
import type { Course } from "./types.ts";
import { DEFAULT_CATALOG_FIELDS } from "./catalog-fields.ts";
import { validateTierAndPrice } from "./author-actions.ts";
import { courseContentHash } from "./review-hash.ts";

const serverState: { server?: unknown } = {};
const serviceState: { service?: unknown } = {};
// NOTE: same single-mock pattern as app/admin/users/actions.test.ts — both
// boundaries are mocked once, manually, with per-test holders.
mock.module("@/src/lib/supabase/server.ts", {
  namedExports: {
    createServerSupabase: async () => serverState.server ?? null,
    createPublicServerSupabase: () => null,
  },
});
mock.module("@/src/lib/supabase/admin.ts", {
  namedExports: {
    createServiceSupabase: () => serviceState.service ?? null,
  },
});

const {
  saveCourseDraft,
  submitCourseForReview,
  approveCourse,
  rejectCourse,
  archiveCourse,
  publishCourse,
  unpublishCourse,
  removePublishedCourse,
} = await import("./publish.ts");

const COACH = { id: "coach-1", email: "coach@example.com", email_confirmed_at: "2026-01-01T00:00:00Z" };
const OTHER_COACH = { id: "coach-2", email: "other@example.com", email_confirmed_at: "2026-01-01T00:00:00Z" };
const ADMIN = { id: "admin-1", email: "boss@example.com", email_confirmed_at: "2026-01-01T00:00:00Z" };
const STUDENT = { id: "student-1", email: "kid@example.com", email_confirmed_at: "2026-01-01T00:00:00Z" };

const COURSE_ID = "11111111-1111-1111-8111-111111111111";

function course(overrides: Partial<Course> = {}): Course {
  return {
    id: COURSE_ID,
    slug: "london-system",
    title: "London System",
    summary: "A solid opening.",
    theme: "openings",
    color: "white",
    chapters: [{ id: "c1", title: "Basics", variations: [{ id: "v1", title: "Main", pgn: "1. d4 d5 2. Bf4" }] }],
    status: "draft",
    accessTier: "free",
    priceCents: null,
    ...DEFAULT_CATALOG_FIELDS,
    ...overrides,
  };
}

// SIG-1691: the reviewed-row content the fake course rows below carry, and
// the fingerprint the server derives from exactly those fields.
const REVIEW_ROW = {
  title: "London System",
  summary: "A solid opening.",
  cover_url: null as string | null,
  color: "white",
  chapters: [{ id: "c1", title: "Basics", variations: [{ id: "v1", title: "Main", pgn: "1. d4 d5 2. Bf4" }] }],
};
function hashOf(row: typeof REVIEW_ROW = REVIEW_ROW): string {
  return courseContentHash({
    title: row.title,
    summary: row.summary,
    coverUrl: row.cover_url,
    color: row.color,
    chapters: row.chapters,
  });
}

function wire(user: typeof COACH | null, profileRole: unknown, tables: Record<string, unknown> = {}) {
  const server = createFakeSupabase({
    tables: { profiles: { maybeSingle: profileRole === null ? null : { role: profileRole } }, ...tables },
    auth: { getUser: async () => ({ data: { user }, error: null }) },
  });
  const service = createFakeSupabase({ tables: { profiles: {}, courses: { maybeSingle: null, selectRows: [] }, ...tables } });
  serverState.server = server;
  serviceState.service = service;
  setRequestHeaders(new Headers({ "x-forwarded-for": nextTestIp() }));
  resetRevalidateCalls();
  return { server, service };
}

/** Course row (or null) returned by the per-id read before every write. */
function withCourseRow(existing: Record<string, unknown> | null, user = COACH, role: unknown = "coach", extra: Record<string, unknown> = {}) {
  const row = existing
    ? { id: COURSE_ID, created_by: user.id, status: "draft", slug: "london-system", ...existing }
    : null;
  return wire(user, role, { courses: { maybeSingle: row, selectRows: row ? [{ id: row.id }] : [] }, ...extra });
}

test("coach saves a new draft without revalidating", async () => {
  const { service } = withCourseRow(null);
  const result = await saveCourseDraft(course());
  assert.deepEqual(result.ok, true);
  const upsert = service.calls.upsert.find((call) => call.table === "courses");
  assert.ok(upsert, "expected a courses upsert");
  assert.equal((upsert!.row as { status: string }).status, "draft");
  assert.equal(revalidateCalls.length, 0);
});

test("coach saves onto rejected (resubmit flow) without clearing the note", async () => {
  const { service } = withCourseRow({ status: "rejected" });
  const result = await saveCourseDraft(course());
  assert.deepEqual(result.ok, true);
  const updated = service.calls.update.find((call) => call.table === "courses");
  assert.equal((updated!.row as { status: string }).status, "draft");
  assert.ok(!("review_note" in (updated!.row as Record<string, unknown>)), "save must clear nothing else");
  // SIG-1691: leaving review for draft clears the reviewed fingerprint.
  assert.equal((updated!.row as { review_hash: unknown }).review_hash, null);
  assert.equal(revalidateCalls.length, 0);
});

test("coach submits draft for review and cannot touch published", async () => {
  let wired = withCourseRow({ status: "draft", ...REVIEW_ROW });
  assert.deepEqual(await submitCourseForReview(COURSE_ID), { ok: true });
  // SIG-1691: submission stamps the fingerprint of the submitted content.
  assert.deepEqual(
    wired.service.calls.update.map((call) => call.row),
    [{
      status: "in_review",
      review_hash: hashOf(),
      updated_at: (wired.service.calls.update[0]!.row as { updated_at: string }).updated_at,
    }],
  );
  assert.match(hashOf(), /^[0-9a-f]{64}$/);

  wired = withCourseRow({ status: "published" });
  assert.deepEqual(await submitCourseForReview(COURSE_ID), {
    ok: false,
    error: { key: "course.admin.error.invalid_status_change" },
  });
  assert.equal(wired.service.calls.update.length, 0);
});

test("coach cannot save or submit someone else's course", async () => {
  const { service } = withCourseRow({ created_by: OTHER_COACH.id }, OTHER_COACH);
  // Signed in as COACH, row owned by OTHER_COACH.
  serverState.server = createFakeSupabase({
    tables: { profiles: { maybeSingle: { role: "coach" } } },
    auth: { getUser: async () => ({ data: { user: COACH }, error: null }) },
  });
  assert.deepEqual(await submitCourseForReview(COURSE_ID), {
    ok: false,
    error: { key: "course.admin.error.not_owner" },
  });
  assert.deepEqual(await saveCourseDraft(course()), {
    ok: false,
    error: { key: "course.admin.error.not_owner" },
  });
  assert.equal(service.calls.update.length, 0);
});

test("coach never reaches published, however they try", async () => {
  withCourseRow({ status: "in_review" });
  assert.deepEqual(await publishCourse(course({ status: "in_review" })), {
    ok: false,
    error: { key: "course.admin.error.cannotPublish" },
  });
  assert.deepEqual(await approveCourse(COURSE_ID), {
    ok: false,
    error: { key: "course.admin.error.cannotPublish" },
  });
  assert.equal(revalidateCalls.length, 0);
});

test("student and signed-out callers are denied before any write", async () => {
  const { service } = withCourseRow({ status: "draft" }, STUDENT, "student");
  for (const call of [
    () => saveCourseDraft(course()),
    () => submitCourseForReview(COURSE_ID),
    () => approveCourse(COURSE_ID),
    () => rejectCourse(COURSE_ID, "Needs work, please revise."),
  ]) {
    const result = await call();
    assert.equal(result.ok, false);
  }
  wire(null, null, { courses: { maybeSingle: null, selectRows: [] } });
  assert.deepEqual(await submitCourseForReview(COURSE_ID), {
    ok: false,
    error: { key: "course.admin.error.signinRequired" },
  });
  assert.equal(service.calls.update.length, 0);
  assert.equal(service.calls.upsert.length, 0);
});

test("coach draft save stores any tier as free with a null price (free launch)", async () => {
  for (const input of [
    course({ accessTier: "free", priceCents: 1990 }),
    course({ accessTier: "paid", priceCents: null }),
    course({ accessTier: "paid", priceCents: 1990 }),
    course({ accessTier: "premium", priceCents: null }),
  ]) {
    const { service } = withCourseRow(null);
    const saved = await saveCourseDraft(input);
    assert.equal(saved.ok, true);
    const upsert = service.calls.upsert.find((call) => call.table === "courses");
    assert.equal((upsert!.row as { access_tier: string }).access_tier, "free");
    assert.equal((upsert!.row as { price_cents: number | null }).price_cents, null);
  }
});

test("admin publish stores a paid course as free with a null price (free launch)", async () => {
  const { service } = withCourseRow(null, ADMIN, "admin");
  const result = await publishCourse(course({ accessTier: "paid", priceCents: 1990 }));
  assert.equal(result.ok, true);
  const upsert = service.calls.upsert.find((call) => call.table === "courses");
  assert.equal((upsert!.row as { access_tier: string }).access_tier, "free");
  assert.equal((upsert!.row as { price_cents: number | null }).price_cents, null);
});

test("validateTierAndPrice still enforces the tier/price invariant", () => {
  assert.deepEqual(validateTierAndPrice("free", 1990), { ok: false, error: "course.admin.error.invalidPrice" });
  assert.deepEqual(validateTierAndPrice("paid", null), { ok: false, error: "course.admin.error.invalidPrice" });
  assert.equal(validateTierAndPrice("paid", 1990).ok, true);
  assert.equal(validateTierAndPrice("premium", null).ok, true);
});

test("admin approves in_review and revalidates the public pages", async () => {
  const { service } = withCourseRow(
    { status: "in_review", ...REVIEW_ROW, review_hash: hashOf() },
    ADMIN,
    "admin",
  );
  assert.deepEqual(await approveCourse(COURSE_ID, hashOf()), { ok: true });
  const update = service.calls.update.find((call) => call.table === "courses");
  assert.ok(update);
  assert.equal((update!.row as { status: string }).status, "published");
  assert.equal((update!.row as { review_note: unknown }).review_note, null);
  // SIG-1691: approval clears the fingerprint as the course leaves review.
  assert.equal((update!.row as { review_hash: unknown }).review_hash, null);
  assert.deepEqual(
    revalidateCalls.map((call) => call.path).sort(),
    ["/", "/courses", "/courses/london-system"],
  );
});

test("admin republish is idempotent and revalidates nothing", async () => {
  withCourseRow({ status: "published" }, ADMIN, "admin");
  assert.deepEqual(await approveCourse(COURSE_ID), { ok: true });
  assert.equal(revalidateCalls.length, 0);
});

test("admin rejects with a valid note and revalidates when demoting published", async () => {
  const firstWired = withCourseRow({ status: "in_review", review_hash: hashOf() }, ADMIN, "admin");
  assert.deepEqual(await rejectCourse(COURSE_ID, "  Needs more lines.  "), { ok: true });
  const first = firstWired.service.calls.update.find((call) => call.table === "courses");
  assert.equal((first!.row as { review_note: string }).review_note, "Needs more lines.");
  // SIG-1691: rejection clears the fingerprint.
  assert.equal((first!.row as { review_hash: unknown }).review_hash, null);
  assert.equal(revalidateCalls.length, 0, "in_review was never public");

  withCourseRow({ status: "published" }, ADMIN, "admin");
  assert.deepEqual(await rejectCourse(COURSE_ID, "Outdated theory."), { ok: true });
  assert.deepEqual(
    revalidateCalls.map((call) => call.path).sort(),
    ["/", "/courses", "/courses/london-system"],
  );
});

test("admin reject requires a 3–500 character note", async () => {
  const { service } = withCourseRow({ status: "in_review" }, ADMIN, "admin");
  for (const note of ["", "  ", "ab", "x".repeat(501)]) {
    assert.deepEqual(await rejectCourse(COURSE_ID, note), {
      ok: false,
      error: { key: "course.admin.error.note_required" },
    });
  }
  assert.equal(service.calls.update.length, 0);
});

// SIG-1174: a missing course is distinct from a note failure — the queue
// maps this key to its not-found message.
test("admin reject of a missing course returns publishFailed", async () => {
  const { service } = withCourseRow(null, ADMIN, "admin");
  assert.deepEqual(await rejectCourse(COURSE_ID, "Needs work, please revise."), {
    ok: false,
    error: { key: "course.admin.error.publishFailed" },
  });
  assert.equal(service.calls.update.length, 0);
});

test("admin unpublishes published back to draft with revalidation", async () => {
  const { service } = withCourseRow({ status: "published" }, ADMIN, "admin");
  assert.deepEqual(await unpublishCourse(COURSE_ID), { ok: true });
  const update = service.calls.update.find((call) => call.table === "courses");
  assert.equal((update!.row as { status: string }).status, "draft");
  // SIG-1691: unpublishing back to draft clears the fingerprint.
  assert.equal((update!.row as { review_hash: unknown }).review_hash, null);
  assert.deepEqual(
    revalidateCalls.map((call) => call.path).sort(),
    ["/", "/courses", "/courses/london-system"],
  );
});

function mockDeleteRpc(outcome: string, slug: string | null, students = 0, purchases = 0) {
  const { service } = withCourseRow({}, ADMIN, "admin");
  const rpc = mock.fn(async (name: string, args: { p_id: string; p_title: string }) => {
    assert.equal(name, "admin_delete_unused_course");
    assert.equal(args.p_id, COURSE_ID);
    return { data: [{ outcome, slug, students, purchases }], error: null };
  });
  serviceState.service = { ...service, rpc };
  return rpc;
}

test("admin deletion passes the typed title to the atomic RPC and revalidates the course", async () => {
  const rpc = mockDeleteRpc("deleted", "london-system");
  assert.deepEqual(await removePublishedCourse(COURSE_ID, "London System"), { ok: true });
  assert.deepEqual(rpc.mock.calls[0]?.arguments, [
    "admin_delete_unused_course", { p_id: COURSE_ID, p_title: "London System" },
  ]);
  assert.deepEqual(
    revalidateCalls.map((call) => call.path).sort(),
    ["/", "/courses", "/courses/london-system"],
  );
});

test("admin removes a row without a slug and still revalidates the list", async () => {
  mockDeleteRpc("deleted", null);
  assert.deepEqual(await removePublishedCourse(COURSE_ID, "London System"), { ok: true });
  assert.deepEqual(revalidateCalls.map((call) => call.path).sort(), ["/", "/courses"]);
});

test("admin deletion returns retention counts without invalidating the course", async () => {
  mockDeleteRpc("retained", "london-system", 2, 1);
  const usage = { students: 2, purchases: 1 };
  assert.deepEqual(await removePublishedCourse(COURSE_ID, "London System"), {
    ok: false,
    error: { key: "course.admin.error.deleteRetained", vars: usage },
    usage,
  });
  assert.equal(revalidateCalls.length, 0);
});

test("admin deletion rejects a mismatched persisted title", async () => {
  mockDeleteRpc("title_mismatch", "london-system");
  assert.deepEqual(await removePublishedCourse(COURSE_ID, "Wrong title"), {
    ok: false,
    error: { key: "course.admin.error.deleteTitleMismatch" },
  });
  assert.equal(revalidateCalls.length, 0);
});

test("admin republish of edited published content revalidates, including slug changes", async () => {
  withCourseRow({ status: "published" }, ADMIN, "admin");
  const sameSlug = await publishCourse(course({ status: "published", title: "London System v2" }));
  assert.equal(sameSlug.ok, true);
  assert.deepEqual(
    revalidateCalls.map((call) => call.path).sort(),
    ["/", "/courses", "/courses/london-system"],
  );

  withCourseRow({ status: "published" }, ADMIN, "admin");
  const renamed = await publishCourse(course({ status: "published", slug: "jobava-london" }));
  assert.equal(renamed.ok, true);
  assert.deepEqual(
    revalidateCalls.map((call) => call.path).sort(),
    ["/", "/courses", "/courses/jobava-london", "/courses/london-system"],
  );
});

test("admin archives anything and always revalidates", async () => {
  const { service } = withCourseRow({ status: "in_review" }, ADMIN, "admin");
  assert.deepEqual(await archiveCourse(COURSE_ID), { ok: true });
  assert.equal((service.calls.update[0]!.row as { status: string }).status, "archived");
  // SIG-1691: archiving out of review clears the fingerprint.
  assert.equal((service.calls.update[0]!.row as { review_hash: unknown }).review_hash, null);
  assert.deepEqual(
    revalidateCalls.map((call) => call.path).sort(),
    ["/", "/courses", "/courses/london-system"],
  );
});

test("draft save and publish both write the catalog fields (SIG-1349)", async () => {
  const fields = { level: "advanced", language: "en", eloMin: 1200, eloMax: 1800, durationMinutes: 90 } as const;
  const expected = { level: "advanced", language: "en", elo_min: 1200, elo_max: 1800, duration_minutes: 90 };
  const pick = (row: Record<string, unknown>) => ({
    level: row.level,
    language: row.language,
    elo_min: row.elo_min,
    elo_max: row.elo_max,
    duration_minutes: row.duration_minutes,
  });
  const draft = withCourseRow(null);
  assert.equal((await saveCourseDraft(course(fields))).ok, true);
  const draftRow = draft.service.calls.upsert.find((call) => call.table === "courses")!.row as Record<string, unknown>;
  assert.deepEqual(pick(draftRow), expected);

  const published = withCourseRow(null, ADMIN, "admin");
  assert.equal((await publishCourse(course(fields))).ok, true);
  const pubRow = published.service.calls.upsert.find((call) => call.table === "courses")!.row as Record<string, unknown>;
  assert.deepEqual(pick(pubRow), expected);
});

test("saving rejects an inconsistent Elo pair before any write (SIG-1349)", async () => {
  const { service } = withCourseRow(null);
  assert.deepEqual(await saveCourseDraft(course({ eloMin: 1800, eloMax: 1200 })), {
    ok: false,
    error: { key: "course.admin.error.eloOrder" },
  });
  assert.deepEqual(await saveCourseDraft(course({ eloMin: 1200, eloMax: null })), {
    ok: false,
    error: { key: "course.admin.error.eloIncomplete" },
  });
  assert.equal(service.calls.upsert.length, 0);
});

test("admin draft save keeps the current status and never publishes (SIG-1369)", async () => {
  for (const status of ["draft", "in_review", "rejected", "archived"] as const) {
    const { service } = withCourseRow({ status }, ADMIN, "admin");
    const result = await saveCourseDraft(course({ status: "published" }));
    assert.equal(result.ok, true, `${status}: ${JSON.stringify(result)}`);
    const updated = service.calls.update.find((call) => call.table === "courses");
    assert.equal((updated!.row as { status: string }).status, status);
    // SIG-1691: an admin save keeping in_review must NOT touch review_hash
    // (approval then refuses until the preview is reopened); every other
    // kept status is outside review, so the fingerprint is cleared.
    if (status === "in_review") {
      assert.ok(!("review_hash" in (updated!.row as Record<string, unknown>)), status);
    } else {
      assert.equal((updated!.row as { review_hash: unknown }).review_hash, null, status);
    }
    assert.equal(result.ok && result.course.status, status);
    assert.equal(revalidateCalls.length, 0, status);
  }
});

test("admin save of a published course keeps it published, keeps published_at and revalidates", async () => {
  const { service } = withCourseRow({ status: "published" }, ADMIN, "admin");
  const result = await saveCourseDraft(course());
  assert.equal(result.ok, true);
  const row = service.calls.update.find((call) => call.table === "courses")!.row as Record<string, unknown>;
  assert.equal(row.status, "published");
  assert.ok(!("published_at" in row), "published_at must not be overwritten");
  assert.ok(revalidateCalls.length > 0);
});

test("admin save of a new course creates a draft", async () => {
  const { service } = withCourseRow(null, ADMIN, "admin");
  assert.equal((await saveCourseDraft(course({ status: "published" }))).ok, true);
  const row = service.calls.upsert.find((call) => call.table === "courses")!.row as Record<string, unknown>;
  assert.equal(row.status, "draft");
  assert.equal(row.published_at, null);
});

test("coach cannot save over a published, archived or in_review course", async () => {
  for (const status of ["published", "archived", "in_review"]) {
    const { service } = withCourseRow({ status });
    assert.deepEqual(await saveCourseDraft(course()), {
      ok: false,
      error: { key: "course.admin.error.invalid_status_change" },
    });
    assert.equal(service.calls.upsert.length, 0, status);
  }
});

test("publishing preserves variation types and study flags in chapters", async () => {
  const { service } = withCourseRow(null, ADMIN, "admin");
  const input = course();
  input.chapters[0].variations.push(
    { id: "reader", title: "Plan", pgn: "{Control the center.} *", kind: "informational" },
    { id: "essential", title: "Main line", pgn: "1. d4 d5", kind: "trainable", priority: true, quickstart: true },
  );
  const result = await publishCourse(input);
  assert.equal(result.ok, true, JSON.stringify(result));
  const row = service.calls.upsert.find((call) => call.table === "courses")?.row as { chapters: unknown };
  assert.deepEqual(row.chapters, input.chapters);
});

test("editing an existing course never recreates it after a concurrent delete", async () => {
  const { service } = withCourseRow(null, ADMIN, "admin");
  assert.deepEqual(await saveCourseDraft(course(), true), {
    ok: false,
    error: { key: "course.admin.error.loadFailed" },
  });
  assert.equal(service.calls.upsert.length, 0);
});

test("a save reports a status change that happened before the write", async () => {
  const { service } = wire(ADMIN, "admin", {
    courses: { maybeSingle: { id: COURSE_ID, status: "published", slug: "london-system" }, updatedRows: [] },
  });
  assert.deepEqual(await saveCourseDraft(course(), true), {
    ok: false,
    error: { key: "course.admin.error.invalid_status_change" },
  });
  assert.equal(service.calls.upsert.length, 0);
});

// SIG-1653: co-authors edit and submit a draft they do not own, nothing more.
test("co-author saves and submits another coach's draft and the log records it", async () => {
  const { service } = withCourseRow(
    { created_by: OTHER_COACH.id, status: "draft" },
    COACH,
    "coach",
    { course_members: { maybeSingle: { role: "coauthor" } } },
  );
  const saved = await saveCourseDraft(course());
  assert.equal(saved.ok, true);
  const update = service.calls.update.find((call) => call.table === "courses");
  assert.ok(update, "expected the course update");
  assert.equal(
    service.calls.insert.filter((call) => call.table === "course_activity").map((call) => (call.row as { action: string }).action).join(),
    "save_draft",
  );
  assert.deepEqual(await submitCourseForReview(COURSE_ID), { ok: true });
  assert.equal(
    service.calls.insert.filter((call) => call.table === "course_activity").map((call) => (call.row as { action: string }).action).join(),
    "save_draft,submit",
  );
});

test("a beta tester or stranger cannot save or submit someone else's draft", async () => {
  for (const membership of [{ role: "beta" }, null]) {
    const { service } = withCourseRow(
      { created_by: OTHER_COACH.id },
      COACH,
      "coach",
      { course_members: { maybeSingle: membership } },
    );
    assert.deepEqual(await saveCourseDraft(course()), { ok: false, error: { key: "course.admin.error.not_owner" } });
    assert.deepEqual(await submitCourseForReview(COURSE_ID), { ok: false, error: { key: "course.admin.error.not_owner" } });
    assert.equal(service.calls.update.length, 0);
  }
});

test("a co-author still cannot publish, approve, archive or unpublish", async () => {
  withCourseRow(
    { created_by: OTHER_COACH.id, status: "draft" },
    COACH,
    "coach",
    { course_members: { maybeSingle: { role: "coauthor" } } },
  );
  const denied = { ok: false, error: { key: "course.admin.error.cannotPublish" } };
  assert.deepEqual(await publishCourse(course()), denied);
  assert.deepEqual(await approveCourse(COURSE_ID), denied);
  assert.deepEqual(await archiveCourse(COURSE_ID), denied);
  assert.deepEqual(await unpublishCourse(COURSE_ID), denied);
  assert.deepEqual(await removePublishedCourse(COURSE_ID, "London System"), denied);
});

// SIG-1686: blocking quality issues refuse publish/submit/approve on the
// server (naming the line), never block a draft save, and a clean course
// still publishes.
const NO_STUDENT_CHAPTERS = [{
  id: "c1",
  title: "Basics",
  variations: [{ id: "v1", title: "Opponent only", pgn: "1. e4 {A move} *" }],
}];
const DUPLICATE_CHAPTERS = [{
  id: "c1",
  title: "Basics",
  variations: [
    { id: "v1", title: "Main", pgn: "1. d4 d5 2. Bf4" },
    { id: "v2", title: "Copy", pgn: "1. d4 d5 2. Bf4" },
  ],
}];

test("direct publish is refused for a line with no student move (SIG-1686)", async () => {
  const { service } = withCourseRow(null, ADMIN, "admin");
  assert.deepEqual(await publishCourse(course({ color: "black", chapters: NO_STUDENT_CHAPTERS })), {
    ok: false,
    error: {
      key: "course.admin.error.qualityBlockingNoStudent",
      vars: { line: "1.1 · Basics · Opponent only" },
    },
  });
  assert.equal(service.calls.upsert.length, 0);
  assert.equal(service.calls.update.length, 0);
});

test("submit for review is refused for a duplicate line (SIG-1686)", async () => {
  const { service } = withCourseRow({ status: "draft", color: "white", chapters: DUPLICATE_CHAPTERS });
  assert.deepEqual(await submitCourseForReview(COURSE_ID), {
    ok: false,
    error: {
      key: "course.admin.error.qualityBlockingDuplicate",
      vars: { line: "1.1 · Basics · Main" },
    },
  });
  assert.equal(service.calls.update.length, 0);
});

test("approve is refused for a duplicate line (SIG-1686)", async () => {
  const { service } = withCourseRow(
    { status: "in_review", color: "white", chapters: DUPLICATE_CHAPTERS },
    ADMIN,
    "admin",
  );
  assert.deepEqual(await approveCourse(COURSE_ID), {
    ok: false,
    error: {
      key: "course.admin.error.qualityBlockingDuplicate",
      vars: { line: "1.1 · Basics · Main" },
    },
  });
  assert.equal(service.calls.update.length, 0);
});

test("draft save is not refused for a blocking line (SIG-1686)", async () => {
  const { service } = withCourseRow(null);
  const result = await saveCourseDraft(course({ color: "black", chapters: NO_STUDENT_CHAPTERS }));
  assert.equal(result.ok, true, JSON.stringify(result));
  const upsert = service.calls.upsert.find((call) => call.table === "courses");
  assert.equal((upsert!.row as { status: string }).status, "draft");
});

test("a clean course still publishes (SIG-1686)", async () => {
  withCourseRow(null, ADMIN, "admin");
  assert.equal((await publishCourse(course())).ok, true);
});

// SIG-1717: published writes strip source PGN headers (FEN/SetUp kept,
// movetext untouched); draft saves keep the author's original PGNs.
const SOURCE_FEN = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1";
const SOURCE_CHAPTERS = [{
  id: "c1",
  title: "Basics",
  variations: [{
    id: "v1",
    title: "Main",
    pgn: `[Event "Chessly"]\n[Site "Chessly.com"]\n[White "A"]\n[Black "B"]\n[Annotator "C"]\n[FEN "${SOURCE_FEN}"]\n[SetUp "1"]\n\n1... c5 {Sicilian} 2. Nf3 *`,
  }],
}];
const STRIPPED_PGN = `[FEN "${SOURCE_FEN}"]\n[SetUp "1"]\n\n1... c5 {Sicilian} 2. Nf3 *`;

function writtenPgn(row: Record<string, unknown>): string {
  const chapters = row.chapters as Array<{ variations: Array<{ pgn: string }> }>;
  return chapters[0].variations[0].pgn;
}

test("publishCourse writes chapters stripped of source PGN headers (SIG-1717)", async () => {
  const { service } = withCourseRow(null, ADMIN, "admin");
  const result = await publishCourse(course({ chapters: SOURCE_CHAPTERS }));
  assert.equal(result.ok, true, JSON.stringify(result));
  const row = service.calls.upsert.find((call) => call.table === "courses")!.row as Record<string, unknown>;
  assert.equal(writtenPgn(row), STRIPPED_PGN);
});

test("a draft save keeps the author's source PGN headers (SIG-1717)", async () => {
  const { service } = withCourseRow(null);
  const result = await saveCourseDraft(course({ chapters: SOURCE_CHAPTERS }));
  assert.equal(result.ok, true, JSON.stringify(result));
  const row = service.calls.upsert.find((call) => call.table === "courses")!.row as Record<string, unknown>;
  assert.match(writtenPgn(row), /\[Site "Chessly\.com"\]/);
});

test("an admin save keeping a course published writes stripped chapters (SIG-1717)", async () => {
  const { service } = withCourseRow({ status: "published" }, ADMIN, "admin");
  const result = await saveCourseDraft(course({ chapters: SOURCE_CHAPTERS }));
  assert.equal(result.ok, true, JSON.stringify(result));
  const row = service.calls.update.find((call) => call.table === "courses")!.row as Record<string, unknown>;
  assert.equal(row.status, "published");
  assert.equal(writtenPgn(row), STRIPPED_PGN);
});

test("approve includes the stripped chapters in the review_hash CAS update (SIG-1717)", async () => {
  const reviewed = { ...REVIEW_ROW, chapters: SOURCE_CHAPTERS };
  const hash = courseContentHash({
    title: reviewed.title,
    summary: reviewed.summary,
    coverUrl: reviewed.cover_url,
    color: reviewed.color,
    chapters: reviewed.chapters,
  });
  const { service } = withCourseRow(
    { status: "in_review", ...reviewed, review_hash: hash },
    ADMIN,
    "admin",
  );
  // The hash covers the ORIGINAL content (source headers included), so a
  // matching hash here proves approval did not re-fingerprint stripped PGNs.
  assert.deepEqual(await approveCourse(COURSE_ID, hash), { ok: true });
  const row = service.calls.update.find((call) => call.table === "courses")!.row as Record<string, unknown>;
  assert.equal(row.status, "published");
  assert.equal(writtenPgn(row), STRIPPED_PGN);
});

// SIG-1692: republishing a previously published course compares the
// trainable move keys of the old and new versions. New keys clear every
// student's completed_at and the diff is logged; a removal alone clears
// nothing; a first publish compares nothing.
const OLD_CHAPTERS = [{
  id: "c1",
  title: "Basics",
  variations: [{ id: "v1", title: "Main", pgn: "1. d4 d5 2. Bf4" }],
}];
const ADDED_LINE_CHAPTERS = [{
  id: "c1",
  title: "Basics",
  variations: [
    { id: "v1", title: "Main", pgn: "1. d4 d5 2. Bf4" },
    { id: "v2", title: "Indian", pgn: "1. d4 Nf6 2. Bf4" },
  ],
}];
const REMOVED_MOVE_CHAPTERS = [{
  id: "c1",
  title: "Basics",
  variations: [{ id: "v1", title: "Main", pgn: "1. d4 d5" }],
}];

function enrollmentClears(service: { calls: { update: Array<{ table: string; row: unknown }> } }) {
  return service.calls.update.filter((call) => call.table === "course_enrollments");
}

function activityDetail(
  service: { calls: { insert: Array<{ table: string; row: unknown }> } },
  action: string,
) {
  const call = service.calls.insert.find(
    (entry) => entry.table === "course_activity" && (entry.row as { action: string }).action === action,
  );
  assert.ok(call, `expected a ${action} activity log`);
  return (call.row as { detail: Record<string, unknown> }).detail;
}

test("republish with a new line clears completed_at and logs the move diff (SIG-1692)", async () => {
  const { service } = withCourseRow(
    { status: "published", published_at: "2026-01-01T00:00:00.000Z", color: "white", chapters: OLD_CHAPTERS },
    ADMIN,
    "admin",
  );
  const result = await publishCourse(course({ status: "published", chapters: ADDED_LINE_CHAPTERS }));
  assert.equal(result.ok, true, JSON.stringify(result));
  const clears = enrollmentClears(service);
  assert.equal(clears.length, 1);
  assert.deepEqual(clears[0]!.row, { completed_at: null });
  // d4 kept, Bf4 after d5 kept, Bf4 after Nf6 added.
  assert.deepEqual(activityDetail(service, "publish"), { added: 1, removed: 0, kept: 2 });
});

test("republish with only a removal keeps completed_at and logs the diff (SIG-1692)", async () => {
  const { service } = withCourseRow(
    { status: "published", published_at: "2026-01-01T00:00:00.000Z", color: "white", chapters: OLD_CHAPTERS },
    ADMIN,
    "admin",
  );
  const result = await publishCourse(course({ status: "published", chapters: REMOVED_MOVE_CHAPTERS }));
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(enrollmentClears(service).length, 0);
  assert.deepEqual(activityDetail(service, "publish"), { added: 0, removed: 1, kept: 1 });
});

test("admin save keeping a published course published clears completions on new lines (SIG-1692)", async () => {
  const { service } = withCourseRow(
    { status: "published", published_at: "2026-01-01T00:00:00.000Z", color: "white", chapters: OLD_CHAPTERS },
    ADMIN,
    "admin",
  );
  const result = await saveCourseDraft(course({ chapters: ADDED_LINE_CHAPTERS }));
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.ok && result.course.status, "published");
  assert.equal(enrollmentClears(service).length, 1);
  assert.deepEqual(activityDetail(service, "save_draft"), { status: "published", added: 1, removed: 0, kept: 2 });
});

test("first publish neither compares nor clears completions (SIG-1692)", async () => {
  const { service } = withCourseRow(
    { status: "draft", published_at: null, color: "white", chapters: [] },
    ADMIN,
    "admin",
  );
  const result = await publishCourse(course({ chapters: ADDED_LINE_CHAPTERS }));
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(enrollmentClears(service).length, 0);
  assert.deepEqual(activityDetail(service, "publish"), {});
});

test("approve of a previously published course logs the diff; a first approve does not (SIG-1692)", async () => {
  const republished = withCourseRow(
    { status: "published", published_at: "2026-01-01T00:00:00.000Z", color: "white", chapters: OLD_CHAPTERS },
    ADMIN,
    "admin",
  );
  assert.deepEqual(await approveCourse(COURSE_ID), { ok: true });
  assert.equal(enrollmentClears(republished.service).length, 0);
  assert.deepEqual(activityDetail(republished.service, "approve"), { added: 0, removed: 0, kept: 2 });

  const firstHash = courseContentHash({ color: "white", chapters: OLD_CHAPTERS });
  const first = withCourseRow(
    { status: "in_review", published_at: null, color: "white", chapters: OLD_CHAPTERS, review_hash: firstHash },
    ADMIN,
    "admin",
  );
  // SIG-1691: the in_review approval carries the matching fingerprint.
  assert.deepEqual(await approveCourse(COURSE_ID, firstHash), { ok: true });
  assert.equal(enrollmentClears(first.service).length, 0);
  assert.deepEqual(activityDetail(first.service, "approve"), {});
});

// SIG-1691: approval publishes exactly the version the reviewer saw. A
// missing/stale hash, or content edited after submission, refuses with
// changedAfterReview and writes nothing; direct publish needs no hash.
const EDITED_ROW = {
  ...REVIEW_ROW,
  chapters: [{ id: "c1", title: "Basics", variations: [{ id: "v1", title: "Main", pgn: "1. d4 Nf6 2. Bf4" }] }],
};
const CHANGED = { ok: false, error: { key: "course.admin.error.changedAfterReview" } } as const;

test("approve without a hash is refused for an in_review course (SIG-1691)", async () => {
  const { service } = withCourseRow(
    { status: "in_review", ...REVIEW_ROW, review_hash: hashOf() },
    ADMIN,
    "admin",
  );
  for (const missing of [undefined, null, ""] as const) {
    assert.deepEqual(await approveCourse(COURSE_ID, missing), CHANGED);
  }
  assert.equal(service.calls.update.length, 0);
  assert.equal(revalidateCalls.length, 0);
});

test("approve with a hash that is not the stored one is refused (SIG-1691)", async () => {
  const { service } = withCourseRow(
    { status: "in_review", ...REVIEW_ROW, review_hash: hashOf() },
    ADMIN,
    "admin",
  );
  assert.deepEqual(await approveCourse(COURSE_ID, hashOf(EDITED_ROW)), CHANGED);
  assert.deepEqual(await approveCourse(COURSE_ID, "0".repeat(64)), CHANGED);
  assert.equal(service.calls.update.length, 0);
});

test("content edited after submission refuses approval with the stored hash (SIG-1691)", async () => {
  const { service } = withCourseRow(
    { status: "in_review", ...EDITED_ROW, review_hash: hashOf() },
    ADMIN,
    "admin",
  );
  assert.deepEqual(await approveCourse(COURSE_ID, hashOf()), CHANGED);
  assert.equal(service.calls.update.length, 0);
});

test("an in_review course with no stored hash refuses approval (SIG-1691)", async () => {
  const { service } = withCourseRow(
    { status: "in_review", ...REVIEW_ROW, review_hash: null },
    ADMIN,
    "admin",
  );
  assert.deepEqual(await approveCourse(COURSE_ID, hashOf()), CHANGED);
  assert.equal(service.calls.update.length, 0);
});

test("approval compare-and-swap matching zero rows is refused as changed (SIG-1691)", async () => {
  const { service } = wire(ADMIN, "admin", {
    courses: {
      maybeSingle: {
        id: COURSE_ID,
        created_by: ADMIN.id,
        status: "in_review",
        slug: "london-system",
        ...REVIEW_ROW,
        review_hash: hashOf(),
      },
      updatedRows: [],
    },
  });
  assert.deepEqual(await approveCourse(COURSE_ID, hashOf()), CHANGED);
  const update = service.calls.update.find((call) => call.table === "courses");
  assert.ok(update, "the CAS update was attempted");
  assert.equal((update!.row as { status: string }).status, "published");
  assert.equal((update!.row as { review_hash: unknown }).review_hash, null);
  assert.equal(revalidateCalls.length, 0);
});

test("direct publish needs no hash and clears the fingerprint (SIG-1691)", async () => {
  const { service } = withCourseRow(
    { status: "in_review", ...REVIEW_ROW, review_hash: hashOf(EDITED_ROW) },
    ADMIN,
    "admin",
  );
  const result = await publishCourse(course({ status: "in_review" }));
  assert.equal(result.ok, true, JSON.stringify(result));
  const update = service.calls.update.find((call) => call.table === "courses");
  assert.ok(update);
  assert.equal((update!.row as { status: string }).status, "published");
  assert.equal((update!.row as { review_hash: unknown }).review_hash, null);
});
