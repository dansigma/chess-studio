import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildCsp } from "./security-headers.ts";
import {
  CLOUDFLARE_WEB_ANALYTICS_SRC,
  CLOUDFLARE_WEB_ANALYTICS_TOKEN,
  webAnalyticsBeaconConfig,
  webAnalyticsEnabled,
} from "./web-analytics.ts";

describe("Cloudflare Web Analytics beacon (SIG-1736)", () => {
  it("loads only in production", () => {
    assert.equal(webAnalyticsEnabled("production"), true);
    assert.equal(webAnalyticsEnabled("development"), false);
    assert.equal(webAnalyticsEnabled("test"), false);
    assert.equal(webAnalyticsEnabled(undefined), false);
  });

  it("passes the site token as the beacon config", () => {
    assert.deepEqual(JSON.parse(webAnalyticsBeaconConfig()), { token: CLOUDFLARE_WEB_ANALYTICS_TOKEN });
  });

  it("is allowed by the production CSP", () => {
    const csp = buildCsp({ isDev: false });
    const scriptSrc = csp.split(";").find((d) => d.trim().startsWith("script-src")) ?? "";
    const connectSrc = csp.split(";").find((d) => d.trim().startsWith("connect-src")) ?? "";
    assert.ok(scriptSrc.includes(new URL(CLOUDFLARE_WEB_ANALYTICS_SRC).origin));
    assert.ok(connectSrc.includes("https://cloudflareinsights.com"));
  });
});

describe("beacon token", () => {
  it("is the site_token, not the site_tag", () => {
    assert.equal(CLOUDFLARE_WEB_ANALYTICS_TOKEN, "582c0e7317964d829db85afaa368c766");
  });
});
