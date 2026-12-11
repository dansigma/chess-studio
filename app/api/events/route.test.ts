// Tests for the funnel-events endpoint (SIG-1736): allow-list validation,
// the documented Analytics Engine data point, 204 + no-op without the
// FUNNEL binding, and rate limiting. Responses never echo input.
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "@/src/test-utils/stubs/next-server.ts";
import { nextTestIp, setCloudflareEnv } from "@/src/test-utils/route-test.ts";
import { MAX_ANALYTICS_EVENT_BYTES, type AnalyticsDataPoint } from "@/src/lib/analytics-events.ts";

const { POST } = await import("./route.ts");

const URL_ = "http://app.test/api/events";

function fakeFunnel() {
  const points: AnalyticsDataPoint[] = [];
  return {
    points,
    binding: {
      writeDataPoint(point: AnalyticsDataPoint) {
        points.push(point);
      },
    },
  };
}

function withFunnel(t: TestContext) {
  const fake = fakeFunnel();
  setCloudflareEnv({ FUNNEL: fake.binding });
  t.after(() => setCloudflareEnv({}));
  return fake;
}

function post(body: string, contentType: string | null, ip = nextTestIp()): NextRequest {
  const headers: Record<string, string> = { "x-forwarded-for": ip };
  if (contentType) {
    headers["content-type"] = contentType;
  }
  return new NextRequest(URL_, { method: "POST", headers, body });
}

const validBody = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({
    event: "cta_click",
    cta: "hero_open_studio",
    path: "/?utm=secret",
    locale: "en",
    referrerHost: "www.google.com",
    device: "mobile",
    ...overrides,
  });

test("accepts a valid event, writes the documented data point and returns an empty 204", async (t) => {
  const fake = withFunnel(t);
  const res = await POST(post(validBody(), "application/json"));
  assert.equal(res.status, 204);
  assert.equal(await res.text(), "");
  assert.deepEqual(fake.points, [
    {
      indexes: ["cta_click"],
      blobs: ["cta_click", "hero_open_studio", "/", "en", "www.google.com", "mobile"],
      doubles: [1],
    },
  ]);
});

test("accepts text/plain (sendBeacon with a string body)", async (t) => {
  const fake = withFunnel(t);
  const res = await POST(post(validBody({ event: "landing_view", cta: undefined }), "text/plain"));
  assert.equal(res.status, 204);
  assert.equal(fake.points.length, 1);
  assert.deepEqual(fake.points[0]?.blobs, ["landing_view", "", "/", "en", "www.google.com", "mobile"]);
});

test("is a 204 no-op when the FUNNEL binding is missing (local dev/tests)", async (t) => {
  setCloudflareEnv({});
  t.after(() => setCloudflareEnv({}));
  const res = await POST(post(validBody(), "application/json"));
  assert.equal(res.status, 204);
});

test("still returns 204 when the binding write throws", async (t) => {
  setCloudflareEnv({
    FUNNEL: {
      writeDataPoint() {
        throw new Error("ae down");
      },
    },
  });
  t.after(() => setCloudflareEnv({}));
  const res = await POST(post(validBody(), "application/json"));
  assert.equal(res.status, 204);
});

test("rejects unknown events and CTAs with 400 and writes nothing", async (t) => {
  const fake = withFunnel(t);
  assert.equal((await POST(post(validBody({ event: "page_view" }), "application/json"))).status, 400);
  assert.equal((await POST(post(validBody({ cta: "hero_signup" }), "application/json"))).status, 400);
  assert.equal((await POST(post(validBody({ cta: undefined }), "application/json"))).status, 400);
  assert.equal((await POST(post("{nope", "application/json"))).status, 400);
  assert.deepEqual(fake.points, []);
});

test("rejects cross-site reports with 403 and writes nothing", async (t) => {
  const fake = withFunnel(t);
  const req = new NextRequest(URL_, {
    method: "POST",
    headers: {
      "x-forwarded-for": nextTestIp(),
      "content-type": "application/json",
      "sec-fetch-site": "cross-site",
    },
    body: validBody(),
  });
  assert.equal((await POST(req)).status, 403);
  assert.deepEqual(fake.points, []);
});

test("rejects other content types with 415 and oversized bodies with 413", async (t) => {
  withFunnel(t);
  assert.equal((await POST(post(validBody(), "application/csp-report"))).status, 415);
  assert.equal((await POST(post("x".repeat(MAX_ANALYTICS_EVENT_BYTES + 1), "application/json"))).status, 413);
});

test("rate-limits after 60 events from one IP", async (t) => {
  withFunnel(t);
  const ip = nextTestIp();
  let last = 0;
  for (let i = 0; i < 61; i += 1) {
    const res = await POST(post(validBody({ event: "landing_view", cta: undefined }), "application/json", ip));
    await res.text();
    last = res.status;
  }
  assert.equal(last, 429);
});
