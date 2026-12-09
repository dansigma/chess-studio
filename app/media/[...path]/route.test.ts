// SIG-1695: the uploaded-cover serving route — only the exact
// course-covers/<uuid>/<sha256>.<ext> shape is read from the bucket,
// served immutable with nosniff; everything else is a no-store 404.
import test from "node:test";
import assert from "node:assert/strict";
import { fakeEngineBucket, setCloudflareEnv } from "@/src/test-utils/route-test.ts";

const { GET } = await import("./route.ts");

const COURSE_ID = "11111111-1111-4111-8111-111111111111";
const FILE = `${"a".repeat(64)}.png`;
const KEY = `course-covers/${COURSE_ID}/${FILE}`;

function params(path: string[]) {
  return { params: Promise.resolve({ path }) };
}

const URL_OF = (path: string[]) => new Request(`http://app.test/media/${path.join("/")}`);

test("503 when the bucket is not configured", async () => {
  setCloudflareEnv({});
  const res = await GET(URL_OF(["course-covers", COURSE_ID, FILE]), params(["course-covers", COURSE_ID, FILE]));
  assert.equal(res.status, 503);
  assert.equal(res.headers.get("Cache-Control"), "no-store");
});

test("404 for anything outside the uploaded-cover key shape", async () => {
  setCloudflareEnv({ MEDIA: fakeEngineBucket({ [KEY]: { body: "x" } }) });
  const bad: string[][] = [
    ["course-covers", "not-a-uuid", FILE],
    ["course-covers", COURSE_ID, `${"a".repeat(64)}.svg`],
    ["course-covers", COURSE_ID, `${"a".repeat(63)}.png`],
    ["course-covers", COURSE_ID],
    ["course-covers", COURSE_ID, FILE, "extra"],
    ["engine", COURSE_ID, FILE],
    ["..", COURSE_ID, FILE],
    ["course-covers", "..", FILE],
  ];
  for (const path of bad) {
    const res = await GET(URL_OF(path), params(path));
    assert.equal(res.status, 404, path.join("/"));
    assert.equal(res.headers.get("Cache-Control"), "no-store");
  }
});

test("404 for a missing object, no-store", async () => {
  setCloudflareEnv({ MEDIA: fakeEngineBucket({}) });
  const res = await GET(URL_OF(["course-covers", COURSE_ID, FILE]), params(["course-covers", COURSE_ID, FILE]));
  assert.equal(res.status, 404);
  assert.equal(res.headers.get("Cache-Control"), "no-store");
});

test("500 with no-store when the bucket read fails", async () => {
  setCloudflareEnv({ MEDIA: { get: async () => { throw new Error("r2 down"); } } });
  const res = await GET(URL_OF(["course-covers", COURSE_ID, FILE]), params(["course-covers", COURSE_ID, FILE]));
  assert.equal(res.status, 500);
  assert.equal(res.headers.get("Cache-Control"), "no-store");
});

// SIG-1730: derived variants and the og image serve like originals.
test("SIG-1730: serves a responsive variant and the og image immutable", async () => {
  const SHA = "a".repeat(64);
  const webpKey = `course-covers/${COURSE_ID}/${SHA}-w480.webp`;
  const avifKey = `course-covers/${COURSE_ID}/${SHA}-w960.avif`;
  const ogKey = `course-covers/${COURSE_ID}/${SHA}-og.jpg`;
  setCloudflareEnv({
    MEDIA: fakeEngineBucket({
      [webpKey]: { body: "webp-bytes" },
      [avifKey]: { body: "avif-bytes" },
      [ogKey]: { body: "og-bytes" },
    }),
  });
  const cases: Array<[string[], string, string]> = [
    [["course-covers", COURSE_ID, `${SHA}-w480.webp`], "image/webp", "webp-bytes"],
    [["course-covers", COURSE_ID, `${SHA}-w960.avif`], "image/avif", "avif-bytes"],
    [["course-covers", COURSE_ID, `${SHA}-og.jpg`], "image/jpeg", "og-bytes"],
  ];
  for (const [path, contentType, body] of cases) {
    const res = await GET(URL_OF(path), params(path));
    assert.equal(res.status, 200, path.join("/"));
    assert.equal(await res.text(), body);
    assert.equal(res.headers.get("Content-Type"), contentType);
    assert.equal(res.headers.get("Cache-Control"), "public, max-age=31536000, immutable");
  }
});

test("SIG-1730: a missing variant falls back to the original bytes (short cache, never 404)", async () => {
  const SHA = "c".repeat(64);
  setCloudflareEnv({
    MEDIA: fakeEngineBucket({
      [`course-covers/${COURSE_ID}/${SHA}.png`]: { body: "original-png" },
    }),
  });
  const res = await GET(
    URL_OF(["course-covers", COURSE_ID, `${SHA}-w480.webp`]),
    params(["course-covers", COURSE_ID, `${SHA}-w480.webp`]),
  );
  assert.equal(res.status, 200);
  assert.equal(await res.text(), "original-png");
  assert.equal(res.headers.get("Content-Type"), "image/png");
  assert.equal(res.headers.get("Cache-Control"), "public, max-age=3600");

  const ogRes = await GET(
    URL_OF(["course-covers", COURSE_ID, `${SHA}-og.jpg`]),
    params(["course-covers", COURSE_ID, `${SHA}-og.jpg`]),
  );
  assert.equal(ogRes.status, 200);
  assert.equal(ogRes.headers.get("Cache-Control"), "public, max-age=3600");
});

test("SIG-1730: a variant with no original anywhere is still a no-store 404", async () => {
  const SHA = "d".repeat(64);
  setCloudflareEnv({ MEDIA: fakeEngineBucket({}) });
  const res = await GET(
    URL_OF(["course-covers", COURSE_ID, `${SHA}-w960.avif`]),
    params(["course-covers", COURSE_ID, `${SHA}-w960.avif`]),
  );
  assert.equal(res.status, 404);
  assert.equal(res.headers.get("Cache-Control"), "no-store");
});

test("serves the cover immutable with nosniff and the extension's content type", async () => {
  setCloudflareEnv({
    MEDIA: fakeEngineBucket({
      // Stored metadata claims text/html; the validated extension wins.
      [KEY]: { body: "png-bytes", etag: '"cover-etag"', contentType: "text/html" },
    }),
  });
  const res = await GET(URL_OF(["course-covers", COURSE_ID, FILE]), params(["course-covers", COURSE_ID, FILE]));
  assert.equal(res.status, 200);
  assert.equal(await res.text(), "png-bytes");
  assert.equal(res.headers.get("Content-Type"), "image/png");
  assert.equal(res.headers.get("Cache-Control"), "public, max-age=31536000, immutable");
  assert.equal(res.headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(res.headers.get("Cross-Origin-Resource-Policy"), "same-origin");
  assert.equal(res.headers.get("ETag"), '"cover-etag"');
  assert.equal(res.headers.get("Content-Length"), "9");
});
