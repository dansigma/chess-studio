import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  authCookieOptions,
  shouldUseSecureAuthCookie,
  supabaseAuthCookieOptions,
} from "./cookie-options.ts";

describe("SIG-1740 secure auth cookie", () => {
  it("is Secure on https regardless of build", () => {
    assert.equal(shouldUseSecureAuthCookie({ protocol: "https:", isProd: false }), true);
    assert.equal(shouldUseSecureAuthCookie({ protocol: "https:", isProd: true }), true);
  });

  it("is always Secure in production, even when the reported protocol is http", () => {
    assert.equal(shouldUseSecureAuthCookie({ protocol: "http:", isProd: true }), true);
    assert.equal(shouldUseSecureAuthCookie({ protocol: null, isProd: true }), true);
  });

  it("is not Secure on http outside production (keeps http://localhost dev working)", () => {
    assert.equal(shouldUseSecureAuthCookie({ protocol: "http:", isProd: false }), false);
  });

  it("falls back to production when no protocol is known (server client)", () => {
    assert.equal(shouldUseSecureAuthCookie({ isProd: true }), true);
    assert.equal(shouldUseSecureAuthCookie({ isProd: false }), false);
    assert.equal(shouldUseSecureAuthCookie({ protocol: null, isProd: true }), true);
  });

  it("falls back to NODE_ENV when neither protocol nor isProd is given", () => {
    const env = process.env as Record<string, string | undefined>;
    const original = env.NODE_ENV;
    try {
      env.NODE_ENV = "production";
      assert.equal(shouldUseSecureAuthCookie(), true);
      assert.equal(shouldUseSecureAuthCookie({ protocol: "http:" }), true);
      env.NODE_ENV = "development";
      assert.equal(shouldUseSecureAuthCookie({ protocol: "https:" }), true);
      assert.equal(shouldUseSecureAuthCookie(), false);
    } finally {
      if (original === undefined) {
        delete env.NODE_ENV;
      } else {
        env.NODE_ENV = original;
      }
    }
  });

  it("restates SameSite=Lax, path=/ and HttpOnly off (browser client reads the cookie)", () => {
    assert.deepEqual(supabaseAuthCookieOptions(true), {
      secure: true,
      httpOnly: false,
      sameSite: "lax",
      path: "/",
    });
    assert.deepEqual(supabaseAuthCookieOptions(false), {
      secure: false,
      httpOnly: false,
      sameSite: "lax",
      path: "/",
    });
    assert.deepEqual(authCookieOptions({ protocol: "https:", isProd: false }), {
      secure: true,
      httpOnly: false,
      sameSite: "lax",
      path: "/",
    });
    assert.deepEqual(authCookieOptions({ protocol: "http:", isProd: false }), {
      secure: false,
      httpOnly: false,
      sameSite: "lax",
      path: "/",
    });
    assert.deepEqual(authCookieOptions({ protocol: "http:", isProd: true }), {
      secure: true,
      httpOnly: false,
      sameSite: "lax",
      path: "/",
    });
  });

  it("carries no maxAge (the 400-day library default is left untouched, SIG-1740)", () => {
    assert.equal("maxAge" in supabaseAuthCookieOptions(true), false);
    assert.equal("maxAge" in authCookieOptions({ isProd: true }), false);
  });
});
