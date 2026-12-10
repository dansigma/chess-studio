import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  MAX_CLIENT_ERROR_MESSAGE_CHARS,
  MAX_CLIENT_ERROR_STACK_CHARS,
  MAX_CLIENT_ERROR_UA_CHARS,
  clientErrorFormat,
  isIgnoredClientError,
  normalizeReleaseSha,
  parseClientError,
  sanitizeRoute,
} from "./client-error.ts";

const UA = "Mozilla/5.0 (Test)";

function body(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    kind: "onerror",
    route: "/studio",
    release: "abc1234",
    digest: "d1",
    message: "boom",
    stack: "Error: boom\n  at x (x.ts:1:1)",
    ...overrides,
  });
}

describe("clientErrorFormat", () => {
  it("accepts application/json and text/plain (sendBeacon string bodies), ignoring parameters and case", () => {
    assert.equal(clientErrorFormat("application/json"), "json");
    assert.equal(clientErrorFormat("Application/JSON; charset=utf-8"), "json");
    assert.equal(clientErrorFormat("text/plain"), "json");
    assert.equal(clientErrorFormat("text/plain;charset=UTF-8"), "json");
  });

  it("rejects anything else", () => {
    assert.equal(clientErrorFormat(null), null);
    assert.equal(clientErrorFormat("application/csp-report"), null);
    assert.equal(clientErrorFormat(""), null);
  });
});

describe("parseClientError", () => {
  it("parses a valid report into the log-contract shape, with UA from the header argument", () => {
    assert.deepEqual(parseClientError(body(), UA), {
      kind: "onerror",
      route: "/studio",
      release: "abc1234",
      digest: "d1",
      message: "boom",
      stack: "Error: boom\n  at x (x.ts:1:1)",
      ua: UA,
    });
  });

  it("ignores a ua field in the body (UA is server-side only)", () => {
    const report = parseClientError(body({ ua: "Forged/1.0" }), UA);
    assert.equal(report?.ua, UA);
    assert.equal(parseClientError(body({ ua: "Forged/1.0" }), null)?.ua, "-");
  });

  it("strips the query string and hash from the route (path or full URL)", () => {
    assert.equal(parseClientError(body({ route: "/studio?token=secret#x" }), UA)?.route, "/studio");
    assert.equal(
      parseClientError(body({ route: "https://xadrez.digital/courses/abc?x=1#y" }), UA)?.route,
      "/courses/abc",
    );
    assert.equal(sanitizeRoute(""), "-");
    assert.equal(sanitizeRoute(42), "-");
    assert.equal(sanitizeRoute("no-slash"), "/no-slash");
  });

  it("truncates message, stack and ua to their caps", () => {
    const report = parseClientError(
      body({ message: "x".repeat(5000), stack: "y".repeat(5000) }),
      "u".repeat(5000),
    );
    assert.equal(report?.message.length, MAX_CLIENT_ERROR_MESSAGE_CHARS);
    assert.equal(report?.stack.length, MAX_CLIENT_ERROR_STACK_CHARS);
    assert.equal(report?.ua.length, MAX_CLIENT_ERROR_UA_CHARS);
  });

  it("strips control characters: all of them from message/ua, all but \\n from stack", () => {
    const report = parseClientError(
      body({
        message: "bo\x00om\r\nfake",
        stack: "line1\r\nline2\x07\x00",
      }),
      "Agent\x1f/1.0",
    );
    assert.equal(report?.message, "boomfake");
    assert.equal(report?.stack, "line1\nline2");
    assert.equal(report?.ua, "Agent/1.0");
  });

  it("keeps Unicode in the stack", () => {
    const report = parseClientError(body({ stack: "Erro: lição\n  at é (ç.ts:1:1)" }), null);
    assert.equal(report?.stack, "Erro: lição\n  at é (ç.ts:1:1)");
  });

  it("falls back to '-' for missing message/stack/digest and 'dev' for a bad release", () => {
    const report = parseClientError(body({ message: undefined, stack: 7, digest: "", release: "nope!" }), UA);
    assert.equal(report?.message, "-");
    assert.equal(report?.stack, "-");
    assert.equal(report?.digest, "-");
    assert.equal(report?.release, "dev");
  });

  it("returns null for malformed JSON and non-object bodies", () => {
    assert.equal(parseClientError("{nope", UA), null);
    assert.equal(parseClientError("", UA), null);
    assert.equal(parseClientError("[]", UA), null);
    assert.equal(parseClientError('"onerror"', UA), null);
    assert.equal(parseClientError("null", UA), null);
  });

  it("returns null for an unknown or missing kind", () => {
    assert.equal(parseClientError(body({ kind: "server" }), UA), null);
    assert.equal(parseClientError(body({ kind: undefined }), UA), null);
    assert.equal(parseClientError(body({ kind: 42 }), UA), null);
    for (const kind of ["global-error", "boundary", "onerror", "unhandledrejection"]) {
      assert.equal(parseClientError(body({ kind }), UA)?.kind, kind);
    }
  });
});

describe("normalizeReleaseSha", () => {
  it("shortens a full SHA to 12 chars and lowercases it", () => {
    assert.equal(normalizeReleaseSha("ABCDEF1234567890ABCDEF1234567890ABCDEF12"), "abcdef123456");
    assert.equal(normalizeReleaseSha("abc1234"), "abc1234");
  });

  it("passes 'dev' through and rejects anything else", () => {
    assert.equal(normalizeReleaseSha("dev"), "dev");
    assert.equal(normalizeReleaseSha(""), "dev");
    assert.equal(normalizeReleaseSha(undefined), "dev");
    assert.equal(normalizeReleaseSha("not-a-sha"), "dev");
    assert.equal(normalizeReleaseSha("abc"), "dev");
  });
});

describe("isIgnoredClientError", () => {
  it("ignores ResizeObserver loop noise", () => {
    assert.equal(isIgnoredClientError("ResizeObserver loop completed with undelivered notifications."), true);
    assert.equal(isIgnoredClientError("ResizeObserver loop limit exceeded"), true);
  });

  it("ignores errors whose stack or filename is inside a browser extension", () => {
    assert.equal(
      isIgnoredClientError("boom", "Error: boom\n  at x (chrome-extension://abc/content.js:1:1)"),
      true,
    );
    assert.equal(isIgnoredClientError("boom", "", "moz-extension://xyz/panel.js"), true);
  });

  it("ignores Safari and Edge extension stacks too", () => {
    assert.equal(isIgnoredClientError("boom", "at x (safari-web-extension://abc/x.js:1:1)"), true);
    assert.equal(isIgnoredClientError("boom", "at x (safari-extension://abc/x.js:1:1)"), true);
    assert.equal(isIgnoredClientError("boom", "at x (ms-browser-extension://abc/x.js:1:1)"), true);
  });

  it("keeps ordinary errors", () => {
    assert.equal(isIgnoredClientError("boom", "Error: boom\n  at x (https://xadrez.digital/app.js:1:1)"), false);
    assert.equal(isIgnoredClientError("chrome-extension: boom"), false);
  });
});
