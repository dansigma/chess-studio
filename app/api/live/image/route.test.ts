// SIG-1726: the broadcast-cover proxy fetches only image.lichess.org
// raster images, passes the bytes through same-origin with caching and
// CORP headers, caches/dedupes per URL, and never acts as an open proxy.
import test from "node:test";
import assert from "node:assert/strict";
import { makeGetRequest, mockFetch } from "@/src/test-utils/route-test.ts";
import { GET, _resetLiveImageForTest } from "./route.ts";

const COVER =
  "https://image.lichess.org/display?fmt=webp&h=400&op=thumbnail&path=wWyTgO4wWJRR.webp&w=800&sig=5cce9d6c";
const WEBP_BYTES: Uint8Array<ArrayBuffer> = new Uint8Array(
  [0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50],
);
const url = (value: string) => `http://localhost/api/live/image?url=${encodeURIComponent(value)}`;

function imageResponse(body: Uint8Array<ArrayBuffer> = WEBP_BYTES, contentType = "image/webp", status = 200): Response {
  return new Response(body, { status, headers: { "Content-Type": contentType } });
}

test("rejects missing, malformed and foreign-host urls without calling upstream", async (t) => {
  _resetLiveImageForTest();
  const calls: string[] = [];
  mockFetch(t, (requested) => {
    calls.push(requested);
    return imageResponse();
  });
  for (const target of [
    "http://localhost/api/live/image",
    url("not a url"),
    url("https://evil.example/cover.webp"),
    url("https://image.lichess.org.evil.example/cover.webp"),
    url("http://image.lichess.org/display?path=x.webp"),
    url("https://user:pw@image.lichess.org/display?path=x.webp"),
  ]) {
    const res = await GET(makeGetRequest(target));
    assert.equal(res.status, 400, target);
    assert.equal(res.headers.get("Cache-Control"), "no-store");
    assert.deepEqual(await res.json(), { error: "url must be an https://image.lichess.org image URL" });
  }
  assert.deepEqual(calls, []);
});

test("proxies a Lichess cover with caching/CORP headers and serves repeats from cache", async (t) => {
  _resetLiveImageForTest();
  const calls: string[] = [];
  mockFetch(t, (requested, init) => {
    calls.push(requested);
    assert.deepEqual(new Headers(init?.headers).get("Accept"), "image/*");
    assert.match(new Headers(init?.headers).get("User-Agent") ?? "", /XadrezDigital/);
    return imageResponse();
  });
  const first = await GET(makeGetRequest(url(COVER)));
  assert.equal(first.status, 200);
  assert.equal(first.headers.get("Content-Type"), "image/webp");
  assert.match(first.headers.get("Cache-Control") ?? "", /public, max-age=86400, s-maxage=86400/);
  assert.equal(first.headers.get("Cross-Origin-Resource-Policy"), "same-origin");
  assert.equal(first.headers.get("X-Content-Type-Options"), "nosniff");
  assert.deepEqual(new Uint8Array(await first.arrayBuffer()), WEBP_BYTES);

  const second = await GET(makeGetRequest(url(COVER)));
  assert.equal(second.status, 200);
  assert.deepEqual(new Uint8Array(await second.arrayBuffer()), WEBP_BYTES);
  assert.deepEqual(calls, [COVER]);
});

test("concurrent requests for one cover share a single upstream call", async (t) => {
  _resetLiveImageForTest();
  let calls = 0;
  mockFetch(t, async () => {
    calls += 1;
    await new Promise((resolve) => setTimeout(resolve, 5));
    return imageResponse();
  });
  const target = url("https://image.lichess.org/display?path=shared.webp&sig=abc");
  const responses = await Promise.all([GET(makeGetRequest(target)), GET(makeGetRequest(target))]);
  assert.deepEqual(responses.map((r) => r.status), [200, 200]);
  assert.equal(calls, 1);
});

test("rejects non-image and oversized upstream bodies as 502", async (t) => {
  _resetLiveImageForTest();
  const bodies: Record<string, Response> = {
    "html.webp": imageResponse(new TextEncoder().encode("<html>challenge</html>"), "text/html; charset=UTF-8"),
    "svg.webp": imageResponse(new TextEncoder().encode("<svg/>"), "image/svg+xml"),
    "big.webp": new Response(WEBP_BYTES, {
      headers: { "Content-Type": "image/webp", "Content-Length": "3000000" },
    }),
  };
  mockFetch(t, (requested) => bodies[requested.split("path=")[1]?.split("&")[0] ?? ""] ?? null);
  for (const name of Object.keys(bodies)) {
    const res = await GET(makeGetRequest(url(`https://image.lichess.org/display?path=${name}&sig=x`)));
    assert.equal(res.status, 502, name);
  }
});

test("maps upstream failures: 404 stays 404, 429 stays 429, others are 502", async (t) => {
  _resetLiveImageForTest();
  const upstream: Record<string, number> = { "missing.webp": 404, "busy.webp": 429, "broken.webp": 500 };
  const expectedByName: Record<string, number> = { "missing.webp": 404, "busy.webp": 429, "broken.webp": 502 };
  mockFetch(
    t,
    (requested) =>
      new Response("nope", { status: upstream[requested.split("path=")[1]?.split("&")[0] ?? ""] ?? 200 }),
  );
  for (const [name, expected] of Object.entries(expectedByName)) {
    const res = await GET(makeGetRequest(url(`https://image.lichess.org/display?path=${name}&sig=x`)));
    assert.equal(res.status, expected, name);
  }
});

test("rate-limits uncached covers per client IP (429 after 60/minute)", async (t) => {
  _resetLiveImageForTest();
  mockFetch(t, () => imageResponse());
  const ip = "203.0.113.1726";
  let lastStatus = 0;
  for (let i = 0; i < 61; i += 1) {
    const res = await GET(
      makeGetRequest(url(`https://image.lichess.org/display?path=cover-${i}.webp&sig=x`), ip),
    );
    lastStatus = res.status;
    if (i < 60) {
      assert.equal(res.status, 200, `request ${i + 1}`);
    }
  }
  assert.equal(lastStatus, 429);
});
