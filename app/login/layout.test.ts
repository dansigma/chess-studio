import assert from "node:assert/strict";
import { createElement } from "react";
import test from "node:test";

// SIG-1711: /login and /login/update-password are client components that
// cannot export metadata; the segment layout carries the noindex for both.
const { default: LoginLayout, metadata } = await import("./layout.tsx");

test("login layout metadata is noindex, nofollow", () => {
  assert.deepEqual(metadata.robots, { index: false, follow: false });
});

test("login layout renders children unchanged", () => {
  const child = createElement("main", null, "sign in");
  assert.equal(LoginLayout({ children: child }), child);
});
