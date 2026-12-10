import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  MAX_CLIENT_ERROR_REPORTS_PER_LOAD,
  createClientErrorReporter,
  describeUnknownError,
  type ClientErrorFetch,
} from "./client-error-reporter.ts";

type SentBody = Record<string, unknown>;

function fakeTransport() {
  const beacons: Array<{ url: string; body: string }> = [];
  const fetches: Array<{ url: string; init: RequestInit }> = [];
  const sendBeacon = (url: string, data: string) => {
    beacons.push({ url, body: data });
    return true;
  };
  const fetchFn: ClientErrorFetch = async (url, init) => {
    fetches.push({ url, init });
    return new Response(null, { status: 204 });
  };
  return { beacons, fetches, sendBeacon, fetchFn };
}

describe("createClientErrorReporter", () => {
  it("sends one JSON report via sendBeacon to /api/client-error, pathname only", () => {
    const t = fakeTransport();
    const reporter = createClientErrorReporter({
      sendBeacon: t.sendBeacon,
      fetchFn: t.fetchFn,
      getRoute: () => "/studio?token=secret#frag",
      release: "ABCDEF1234567890",
    });
    assert.equal(reporter.report({ kind: "onerror", message: "boom", stack: "stack" }), true);
    assert.equal(t.beacons.length, 1);
    assert.equal(t.beacons[0]?.url, "/api/client-error");
    assert.equal(t.fetches.length, 0);
    const payload = JSON.parse(t.beacons[0]?.body ?? "{}") as SentBody;
    assert.deepEqual(payload, {
      kind: "onerror",
      route: "/studio",
      release: "abcdef123456",
      digest: "-",
      message: "boom",
      stack: "stack",
    });
  });

  it("reads message/stack/digest from an Error input", () => {
    const t = fakeTransport();
    const reporter = createClientErrorReporter({
      sendBeacon: t.sendBeacon,
      fetchFn: t.fetchFn,
      getRoute: () => "/courses",
      release: "dev",
    });
    const error = new Error("kaboom") as Error & { digest?: string };
    error.digest = "d123";
    assert.equal(reporter.report({ kind: "boundary", error }), true);
    const payload = JSON.parse(t.beacons[0]?.body ?? "{}") as SentBody;
    assert.equal(payload.message, "kaboom");
    assert.match(String(payload.stack), /kaboom/);
    assert.equal(payload.digest, "d123");
  });

  it("dedupes identical kind+message+route reports but not different routes or kinds", () => {
    const t = fakeTransport();
    let route = "/a";
    const reporter = createClientErrorReporter({
      sendBeacon: t.sendBeacon,
      fetchFn: t.fetchFn,
      getRoute: () => route,
      release: "dev",
    });
    assert.equal(reporter.report({ kind: "onerror", message: "boom" }), true);
    assert.equal(reporter.report({ kind: "onerror", message: "boom" }), false);
    route = "/b";
    assert.equal(reporter.report({ kind: "onerror", message: "boom" }), true);
    assert.equal(reporter.report({ kind: "unhandledrejection", message: "boom" }), true);
    assert.equal(t.beacons.length, 3);
  });

  it(`caps reports at ${MAX_CLIENT_ERROR_REPORTS_PER_LOAD} per page load`, () => {
    const t = fakeTransport();
    const reporter = createClientErrorReporter({
      sendBeacon: t.sendBeacon,
      fetchFn: t.fetchFn,
      getRoute: () => "/studio",
      release: "dev",
    });
    for (let i = 0; i < MAX_CLIENT_ERROR_REPORTS_PER_LOAD + 5; i += 1) {
      reporter.report({ kind: "onerror", message: `boom ${i}` });
    }
    assert.equal(t.beacons.length, MAX_CLIENT_ERROR_REPORTS_PER_LOAD);
  });

  it("falls back to fetch with keepalive when sendBeacon is missing or refuses", () => {
    const t = fakeTransport();
    const reporter = createClientErrorReporter({
      sendBeacon: () => false,
      fetchFn: t.fetchFn,
      getRoute: () => "/studio",
      release: "dev",
    });
    assert.equal(reporter.report({ kind: "onerror", message: "boom" }), true);
    assert.equal(t.fetches.length, 1);
    assert.equal(t.fetches[0]?.url, "/api/client-error");
    assert.equal(t.fetches[0]?.init.method, "POST");
    assert.equal(t.fetches[0]?.init.keepalive, true);
    assert.equal(
      (t.fetches[0]?.init.headers as Record<string, string>)["content-type"],
      "application/json",
    );
  });

  it("does not consume the dedupe slot or quota when there is no transport", () => {
    const reporter = createClientErrorReporter({
      sendBeacon: null,
      fetchFn: null,
      getRoute: () => "/studio",
      release: "dev",
      maxReports: 1,
    });
    assert.equal(reporter.report({ kind: "onerror", message: "boom" }), false);
    assert.equal(reporter.report({ kind: "onerror", message: "boom" }), false);
  });

  it("never throws when the transport throws or rejects", () => {
    const reporter = createClientErrorReporter({
      sendBeacon: () => {
        throw new Error("beacon unavailable");
      },
      fetchFn: async () => {
        throw new Error("network down");
      },
      getRoute: () => "/studio",
      release: "dev",
    });
    assert.equal(reporter.report({ kind: "onerror", message: "boom" }), true);
    assert.equal(reporter.report({ kind: "onerror", message: "boom again" }), true);
  });

  it("drops ignored noise (ResizeObserver loop, extension stacks) and empty messages", () => {
    const t = fakeTransport();
    const reporter = createClientErrorReporter({
      sendBeacon: t.sendBeacon,
      fetchFn: t.fetchFn,
      getRoute: () => "/studio",
      release: "dev",
    });
    assert.equal(
      reporter.report({ kind: "onerror", message: "ResizeObserver loop completed with undelivered notifications." }),
      false,
    );
    assert.equal(
      reporter.report({
        kind: "onerror",
        message: "boom",
        stack: "at x (chrome-extension://abc/content.js:1:1)",
      }),
      false,
    );
    assert.equal(reporter.report({ kind: "onerror", message: "" }), false);
    assert.equal(t.beacons.length, 0);
  });
});

describe("describeUnknownError", () => {
  it("describes Errors, strings, error-like objects and junk without throwing", () => {
    const fromError = describeUnknownError(new TypeError("bad type"));
    assert.equal(fromError.message, "bad type");
    assert.match(fromError.stack, /bad type/);
    assert.deepEqual(describeUnknownError("plain"), { message: "plain", stack: "" });
    assert.equal(describeUnknownError({ message: "obj", stack: "s" }).stack, "s");
    assert.equal(describeUnknownError(undefined).message, "Unknown error");
    assert.equal(describeUnknownError(42).message, "42");
  });
});

describe("installClientErrorHandlers", () => {
  it("shares one set of listeners and removes them only when the last holder releases", async () => {
    const { installClientErrorHandlers } = await import("./client-error-reporter.ts");
    const target = new EventTarget();
    const added: string[] = [];
    const removed: string[] = [];
    const fakeWindow = {
      addEventListener: (type: string, fn: EventListener) => {
        added.push(type);
        target.addEventListener(type, fn);
      },
      removeEventListener: (type: string, fn: EventListener) => {
        removed.push(type);
        target.removeEventListener(type, fn);
      },
    };
    const g = globalThis as { window?: unknown };
    const previous = g.window;
    g.window = fakeWindow;
    try {
      const reporter = { report: () => true };
      const releaseLayout = installClientErrorHandlers(reporter);
      const releaseGlobalError = installClientErrorHandlers(reporter);
      assert.deepEqual(added, ["error", "unhandledrejection"]);
      releaseLayout();
      releaseLayout();
      assert.deepEqual(removed, [], "still held by the second mount");
      releaseGlobalError();
      assert.deepEqual(removed, ["error", "unhandledrejection"]);
    } finally {
      g.window = previous;
    }
  });
});
