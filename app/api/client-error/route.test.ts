// Tests for the client-error endpoint (SIG-1735): content types, size cap,
// parsing/sanitizing, the Workers Logs contract (exactly one console.error
// with a single plain object), and rate limiting. Responses never echo input.
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "@/src/test-utils/stubs/next-server.ts";
import { nextTestIp } from "@/src/test-utils/route-test.ts";
import { MAX_CLIENT_ERROR_BYTES } from "@/src/lib/client-error.ts";

const { POST } = await import("./route.ts");

const URL_ = "http://app.test/api/client-error";
const UA = "Mozilla/5.0 (Test)";

function post(
  body: string,
  contentType: string | null,
  ip = nextTestIp(),
  userAgent: string | null = UA,
): NextRequest {
  const headers: Record<string, string> = { "x-forwarded-for": ip };
  if (contentType) {
    headers["content-type"] = contentType;
  }
  if (userAgent) {
    headers["user-agent"] = userAgent;
  }
  return new NextRequest(URL_, { method: "POST", headers, body });
}

type LogCall = unknown[];

function captureError(t: TestContext): LogCall[] {
  const calls: LogCall[] = [];
  t.mock.method(console, "error", (...args: unknown[]) => {
    calls.push(args);
  });
  return calls;
}

function validBody(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    kind: "boundary",
    route: "/courses?token=secret#x",
    release: "ABCDEF1234567890",
    digest: "d123",
    message: "boom",
    stack: "Error: boom\n  at x (x.ts:1:1)",
    ...overrides,
  });
}

test("accepts a JSON report, logs exactly one contract object and returns an empty 204", async (t) => {
  const calls = captureError(t);
  const res = await POST(post(validBody(), "application/json"));
  assert.equal(res.status, 204);
  assert.equal(await res.text(), "");
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.length, 1, "exactly one argument");
  assert.deepEqual(calls[0]?.[0], {
    event: "client-error",
    kind: "boundary",
    route: "/courses",
    release: "abcdef123456",
    digest: "d123",
    message: "boom",
    stack: "Error: boom\n  at x (x.ts:1:1)",
    ua: UA,
  });
});

test("rejects cross-site reports with 403 and logs nothing; same-origin passes", async (t) => {
  const calls = captureError(t);
  const withSite = (site: string) =>
    new NextRequest(URL_, {
      method: "POST",
      headers: {
        "x-forwarded-for": nextTestIp(),
        "content-type": "text/plain",
        "sec-fetch-site": site,
      },
      body: validBody(),
    });
  assert.equal((await POST(withSite("cross-site"))).status, 403);
  assert.equal(calls.length, 0);
  assert.equal((await POST(withSite("same-origin"))).status, 204);
  assert.equal(calls.length, 1);
});

test("accepts text/plain (sendBeacon with a string body)", async (t) => {
  const calls = captureError(t);
  const res = await POST(post(validBody({ kind: "onerror" }), "text/plain"));
  assert.equal(res.status, 204);
  assert.equal(calls.length, 1);
  assert.equal((calls[0]?.[0] as { kind: string }).kind, "onerror");
});

test("takes the UA from the request header, never from the body", async (t) => {
  const calls = captureError(t);
  const res = await POST(post(validBody({ ua: "Forged/9.9" }), "application/json"));
  assert.equal(res.status, 204);
  assert.equal((calls[0]?.[0] as { ua: string }).ua, UA);
});

test("rejects other content types with an empty 415", async (t) => {
  const calls = captureError(t);
  const res = await POST(post(validBody(), "application/csp-report"));
  assert.equal(res.status, 415);
  assert.equal(await res.text(), "");
  assert.deepEqual(calls, []);
});

test("rejects malformed JSON and unknown kinds with an empty 400", async (t) => {
  const calls = captureError(t);
  const badJson = await POST(post("{nope", "application/json"));
  assert.equal(badJson.status, 400);
  assert.equal(await badJson.text(), "");
  const badKind = await POST(post(validBody({ kind: "server" }), "application/json"));
  assert.equal(badKind.status, 400);
  assert.equal(await badKind.text(), "");
  assert.deepEqual(calls, []);
});

test("rejects bodies over the 16 KB cap with 413", async (t) => {
  const calls = captureError(t);
  const res = await POST(post("x".repeat(MAX_CLIENT_ERROR_BYTES + 1), "application/json"));
  assert.equal(res.status, 413);
  assert.deepEqual(calls, []);
});

test("rate-limits after 60 reports from one IP", async (t) => {
  captureError(t);
  const ip = nextTestIp();
  let last = 0;
  for (let i = 0; i < 61; i += 1) {
    const res = await POST(post(validBody(), "application/json", ip));
    await res.text();
    last = res.status;
  }
  assert.equal(last, 429);
});
