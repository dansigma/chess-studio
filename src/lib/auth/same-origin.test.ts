import assert from "node:assert/strict";
import { test } from "node:test";
import { isSameOriginRequest } from "./same-origin.ts";

function post(url: string, origin?: string): Request {
  return new Request(url, {
    method: "POST",
    headers: origin ? { Origin: origin } : {},
  });
}

test("accepts a matching Origin", () => {
  assert.equal(isSameOriginRequest(post("https://app.test/api/account/delete", "https://app.test")), true);
});

test("accepts an Origin with an explicit default port", () => {
  assert.equal(isSameOriginRequest(post("https://app.test/api/account/delete", "https://app.test:443")), true);
});

test("rejects a cross-site Origin", () => {
  assert.equal(isSameOriginRequest(post("https://app.test/api/account/delete", "https://evil.test")), false);
});

test("rejects a missing Origin", () => {
  assert.equal(isSameOriginRequest(post("https://app.test/api/account/delete")), false);
});

test("rejects a malformed Origin", () => {
  assert.equal(isSameOriginRequest(post("https://app.test/api/account/delete", "not a url")), false);
});
