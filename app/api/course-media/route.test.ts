// SIG-1695: the cover-upload route — auth gate (401/403), per-course edit
// permission via the shared course-edit-access helper, size/type guards,
// rate limit, unconfigured bucket, and the happy-path R2 write.
import test from "node:test";
import assert from "node:assert/strict";
import {
  createFakeSupabase,
  mockSupabaseModules,
  nextTestIp,
  setCloudflareEnv,
} from "@/src/test-utils/route-test.ts";
import { MAX_COURSE_COVER_BYTES } from "@/src/courses/media.ts";

const state: { server?: unknown; service?: unknown } = {};
mockSupabaseModules(state);

const { POST } = await import("./route.ts");

const COURSE_ID = "11111111-1111-4111-8111-111111111111";
const PNG_HEADER = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_BYTES = new Uint8Array([...PNG_HEADER, 1, 2, 3, 4]);

function fakeMediaBucket() {
  const puts: Array<{ key: string; body: Uint8Array; contentType?: string }> = [];
  return {
    puts,
    put: async (key: string, body: Uint8Array, options?: { httpMetadata?: { contentType?: string } }) => {
      puts.push({ key, body, contentType: options?.httpMetadata?.contentType });
    },
  };
}

const allowRateLimit = { limit: async () => ({ success: true }) };

function wire(user: { id: string; email: string; email_confirmed_at: string } | null, role: unknown, courseRow: unknown) {
  state.server = createFakeSupabase({
    tables: { profiles: { maybeSingle: role === null ? null : { role } } },
    auth: { getUser: async () => ({ data: { user }, error: null }) },
  });
  state.service = createFakeSupabase({
    tables: {
      courses: { maybeSingle: courseRow },
      course_members: { maybeSingle: null },
    },
  });
}

const COACH = { id: "coach-1", email: "coach@example.com", email_confirmed_at: "2026-01-01T00:00:00Z" };
const OTHER = { id: "coach-2", email: "other@example.com", email_confirmed_at: "2026-01-01T00:00:00Z" };
const ownerRow = { id: COURSE_ID, created_by: COACH.id, status: "draft" };

function uploadRequest(file?: Blob, courseId: string = COURSE_ID) {
  const form = new FormData();
  form.set("courseId", courseId);
  if (file) {
    form.set("file", file, "cover.png");
  }
  return new Request("http://app.test/api/course-media", {
    method: "POST",
    body: form,
    headers: { "x-forwarded-for": nextTestIp() },
  });
}

const pngFile = () => new File([PNG_BYTES], "cover.png", { type: "image/png" });

test("401 when signed out", async () => {
  wire(null, null, ownerRow);
  setCloudflareEnv({ MEDIA: fakeMediaBucket(), RL_30_MIN: allowRateLimit });
  const res = await POST(uploadRequest(pngFile()));
  assert.equal(res.status, 401);
  assert.equal((await res.json()).error, "course.admin.error.signinRequired");
});

test("403 for a coach uploading to someone else's course", async () => {
  const bucket = fakeMediaBucket();
  wire(OTHER, "coach", ownerRow);
  setCloudflareEnv({ MEDIA: bucket, RL_30_MIN: allowRateLimit });
  const res = await POST(uploadRequest(pngFile()));
  assert.equal(res.status, 403);
  assert.equal((await res.json()).error, "course.admin.error.coverUploadForbidden");
  assert.equal(bucket.puts.length, 0);
});

test("403 when the course has no saved row", async () => {
  wire(COACH, "coach", null);
  setCloudflareEnv({ MEDIA: fakeMediaBucket(), RL_30_MIN: allowRateLimit });
  const res = await POST(uploadRequest(pngFile()));
  assert.equal(res.status, 403);
});

test("413 when the image exceeds 5 MB", async () => {
  const bucket = fakeMediaBucket();
  wire(COACH, "coach", ownerRow);
  setCloudflareEnv({ MEDIA: bucket, RL_30_MIN: allowRateLimit });
  const big = new Uint8Array(MAX_COURSE_COVER_BYTES + 1);
  big.set(PNG_HEADER);
  const res = await POST(uploadRequest(new File([big], "big.png", { type: "image/png" })));
  assert.equal(res.status, 413);
  assert.equal((await res.json()).error, "course.admin.error.coverUploadTooLarge");
  assert.equal(bucket.puts.length, 0);
});

test("415 for SVG bytes named .png", async () => {
  const bucket = fakeMediaBucket();
  wire(COACH, "coach", ownerRow);
  setCloudflareEnv({ MEDIA: bucket, RL_30_MIN: allowRateLimit });
  const svg = new File(["<svg xmlns='http://www.w3.org/2000/svg'></svg>"], "cover.png", { type: "image/png" });
  const res = await POST(uploadRequest(svg));
  assert.equal(res.status, 415);
  assert.equal((await res.json()).error, "course.admin.error.coverUploadType");
  assert.equal(bucket.puts.length, 0);
});

test("429 when the rate-limit binding denies", async () => {
  wire(COACH, "coach", ownerRow);
  setCloudflareEnv({ MEDIA: fakeMediaBucket(), RL_30_MIN: { limit: async () => ({ success: false }) } });
  const res = await POST(uploadRequest(pngFile()));
  assert.equal(res.status, 429);
  assert.ok(res.headers.get("Retry-After"));
});

test("503 when the MEDIA bucket is not configured", async () => {
  wire(COACH, "coach", ownerRow);
  setCloudflareEnv({ RL_30_MIN: allowRateLimit });
  const res = await POST(uploadRequest(pngFile()));
  assert.equal(res.status, 503);
  assert.equal((await res.json()).error, "course.admin.error.coverUploadUnavailable");
});

test("200 writes the content-hash key with the sniffed content type", async () => {
  const bucket = fakeMediaBucket();
  wire(COACH, "coach", ownerRow);
  setCloudflareEnv({ MEDIA: bucket, RL_30_MIN: allowRateLimit });
  const res = await POST(uploadRequest(pngFile()));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Cache-Control"), "no-store");
  const body = await res.json();
  assert.match(body.url, new RegExp(`^/media/course-covers/${COURSE_ID}/[0-9a-f]{64}\\.png$`));
  assert.equal(bucket.puts.length, 1);
  assert.equal(bucket.puts[0].key, body.url.slice("/media/".length));
  assert.equal(bucket.puts[0].contentType, "image/png");
  assert.deepEqual([...bucket.puts[0].body], [...PNG_BYTES]);
});

test("413 from the declared Content-Length before the body is parsed", async () => {
  const bucket = fakeMediaBucket();
  wire(COACH, "coach", ownerRow);
  setCloudflareEnv({ MEDIA: bucket, RL_30_MIN: allowRateLimit });
  const res = await POST(new Request("http://app.test/api/course-media", {
    method: "POST",
    body: "x",
    headers: { "content-length": String(MAX_COURSE_COVER_BYTES * 2), "x-forwarded-for": nextTestIp() },
  }));
  assert.equal(res.status, 413);
  assert.equal(bucket.puts.length, 0);
});
