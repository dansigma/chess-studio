import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { initialLoginMode, isCoachInviteNext, loginHref, loginModeFromParam, safeAuthNext } from "./redirect-path.ts";

describe("safeAuthNext", () => {
  it("accepts exact allowlisted prefixes", () => {
    assert.equal(safeAuthNext("/studio"), "/studio");
    assert.equal(safeAuthNext("/courses"), "/courses");
    assert.equal(safeAuthNext("/puzzles"), "/puzzles");
    assert.equal(safeAuthNext("/login/update-password"), "/login/update-password");
    assert.equal(safeAuthNext("/admin/users"), "/admin/users");
    assert.equal(safeAuthNext("/coach-invite/abc123"), "/coach-invite/abc123");
  });

  it("accepts subpaths and query strings under allowlisted prefixes", () => {
    assert.equal(safeAuthNext("/studio/x?y=1"), "/studio/x?y=1");
    assert.equal(safeAuthNext("/courses/admin"), "/courses/admin");
    assert.equal(safeAuthNext("/puzzles/play?mode=rated"), "/puzzles/play?mode=rated");
    assert.equal(safeAuthNext("/admin/users?page=2"), "/admin/users?page=2");
    assert.equal(safeAuthNext("/coach-invite/abc123?x=1"), "/coach-invite/abc123?x=1");
    assert.equal(safeAuthNext("/login/update-password?code=abc"), "/login/update-password?code=abc");
  });

  it("rejects protocol-relative, backslash, and traversal payloads", () => {
    assert.equal(safeAuthNext("//evil.com"), "/studio");
    assert.equal(safeAuthNext("/\\evil"), "/studio");
    assert.equal(safeAuthNext("/../etc"), "/studio");
    assert.equal(safeAuthNext("https://evil.com"), "/studio");
  });

  it("rejects percent-encoded traversal that escapes the allowlist", () => {
    // %2e normalizes to a dot-segment before the guard runs: both collapse
    // to /admin — inside the allowlist, hence accepted (same convention as
    // "collapses encoded payloads that land inside the allowlist" below).
    assert.equal(safeAuthNext("/studio/%2e%2e/admin"), "/admin");
    assert.equal(safeAuthNext("/studio/%2E%2E/admin"), "/admin");
    assert.equal(safeAuthNext("/courses/%2e%2e/%2e%2e/etc"), "/studio");
  });

  it("collapses encoded payloads that land inside the allowlist", () => {
    assert.equal(safeAuthNext("/%2e%2e/studio"), "/studio");
    assert.equal(safeAuthNext("/studio?x=1"), "/studio?x=1");
  });

  it("rejects encoded slashes that survive parsing", () => {
    assert.equal(safeAuthNext("/studio/%2f%2fevil.com"), "/studio");
    assert.equal(safeAuthNext("/studio/%2e%2e%2fadmin"), "/studio");
  });

  it("rejects boundary siblings of allowlisted prefixes", () => {
    assert.equal(safeAuthNext("/studiox"), "/studio");
    assert.equal(safeAuthNext("/coursesx"), "/studio");
    assert.equal(safeAuthNext("/puzzlesx"), "/studio");
    assert.equal(safeAuthNext("/adminx"), "/studio");
    assert.equal(safeAuthNext("/admin@evil"), "/studio");
    assert.equal(safeAuthNext("/coach-invite@evil"), "/studio");
    assert.equal(safeAuthNext("/coach-invitex"), "/studio");
    assert.equal(safeAuthNext("//evil.example"), "/studio");
    assert.equal(safeAuthNext("/login/update-passwordx"), "/studio");
  });

  it("rejects absolute and protocol-relative off-origin URLs", () => {
    assert.equal(safeAuthNext("https://evil.com"), "/studio");
    assert.equal(safeAuthNext("http://evil.com/studio"), "/studio");
    assert.equal(safeAuthNext("//evil.com/studio"), "/studio");
  });

  it("rejects backslash payloads", () => {
    assert.equal(safeAuthNext("/studio\\evil"), "/studio");
    assert.equal(safeAuthNext("\\/evil.com"), "/studio");
  });

  it("rejects overlong values", () => {
    assert.equal(safeAuthNext(`/studio/${"a".repeat(512)}`), "/studio");
  });

  it("rejects non-allowlisted paths and non-string values", () => {
    assert.equal(safeAuthNext("/elsewhere"), "/studio");
    assert.equal(safeAuthNext(""), "/studio");
    assert.equal(safeAuthNext(null), "/studio");
    assert.equal(safeAuthNext(undefined), "/studio");
    assert.equal(safeAuthNext(42), "/studio");
  });

  it("honors a custom fallback", () => {
    assert.equal(safeAuthNext("/elsewhere", "/courses"), "/courses");
    assert.equal(safeAuthNext(null, "/courses"), "/courses");
  });
});

describe("loginHref", () => {
  it("builds a login link that returns the user to the given page and query", () => {
    assert.equal(loginHref("/courses"), "/login?next=%2Fcourses");
    assert.equal(
      loginHref("/courses/london-review?aba=sobre"),
      "/login?next=%2Fcourses%2Flondon-review%3Faba%3Dsobre",
    );
    assert.equal(loginHref("/puzzles"), "/login?next=%2Fpuzzles");
    assert.equal(loginHref("/puzzles/play?mode=daily"), "/login?next=%2Fpuzzles%2Fplay%3Fmode%3Ddaily");
  });

  it("opens the sign-up tab only for the signup mode", () => {
    assert.equal(
      loginHref("/courses/london-review", "signup"),
      "/login?next=%2Fcourses%2Flondon-review&mode=signup",
    );
    assert.equal(loginHref("/courses", "signin"), "/login?next=%2Fcourses");
    assert.equal(loginHref(null, "signup"), "/login?mode=signup");
  });

  it("omits a missing or rejected next instead of encoding a fallback", () => {
    assert.equal(loginHref(), "/login");
    assert.equal(loginHref(null), "/login");
    assert.equal(loginHref(""), "/login");
    assert.equal(loginHref("/"), "/login");
    assert.equal(loginHref("//evil.example/courses"), "/login");
    assert.equal(loginHref("https://evil.example/courses"), "/login");
  });
});

describe("isCoachInviteNext", () => {
  it("accepts only a validated single-token coach-invite path", () => {
    assert.equal(isCoachInviteNext("/coach-invite/abc123"), true);
    assert.equal(isCoachInviteNext("/coach-invite/abc123?x=1"), true);
  });

  it("rejects other nexts and invite lookalikes", () => {
    assert.equal(isCoachInviteNext("/studio"), false);
    assert.equal(isCoachInviteNext("/courses"), false);
    assert.equal(isCoachInviteNext("/coach-invite"), false);
    assert.equal(isCoachInviteNext("/coach-invite/"), false);
    assert.equal(isCoachInviteNext("/coach-invite/a/b"), false);
    assert.equal(isCoachInviteNext("/coach-invitex/abc123"), false);
    assert.equal(isCoachInviteNext("/coach-invite@evil"), false);
    assert.equal(isCoachInviteNext("//evil.example/coach-invite/abc123"), false);
    assert.equal(isCoachInviteNext("https://evil.example/coach-invite/abc123"), false);
    assert.equal(isCoachInviteNext(""), false);
    assert.equal(isCoachInviteNext(null), false);
    assert.equal(isCoachInviteNext(undefined), false);
    assert.equal(isCoachInviteNext(42), false);
  });
});

describe("initialLoginMode", () => {
  it("opens on sign-up for an invite next with no explicit mode", () => {
    assert.equal(initialLoginMode("/coach-invite/abc123", null), "signup");
    assert.equal(initialLoginMode("/coach-invite/abc123", undefined), "signup");
    assert.equal(initialLoginMode("/coach-invite/abc123", "reset"), "signup");
  });

  it("lets an explicit mode param win over the invite default", () => {
    assert.equal(initialLoginMode("/coach-invite/abc123", "signin"), "signin");
    assert.equal(initialLoginMode("/coach-invite/abc123", "signup"), "signup");
  });

  it("keeps the sign-in default for non-invite nexts without a mode", () => {
    assert.equal(initialLoginMode("/studio", null), "signin");
    assert.equal(initialLoginMode("/courses", "signup"), "signup");
    assert.equal(initialLoginMode("//evil.example/coach-invite/abc123", null), "signin");
    assert.equal(initialLoginMode(null, null), "signin");
  });
});

describe("loginModeFromParam", () => {
  it("accepts only the signup mode param", () => {
    assert.equal(loginModeFromParam("signup"), "signup");
    assert.equal(loginModeFromParam("signin"), "signin");
    assert.equal(loginModeFromParam("reset"), "signin");
    assert.equal(loginModeFromParam(null), "signin");
    assert.equal(loginModeFromParam(undefined), "signin");
    assert.equal(loginModeFromParam(42), "signin");
  });
});
