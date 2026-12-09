import assert from "node:assert/strict";
import { describe, it } from "node:test";
import robots from "./robots.ts";

// SIG-1707: robots.txt allows everything except the non-page handler
// paths, and points crawlers at the sitemap. Noindex pages (/login,
// /admin, /shared/, …) must stay crawlable so their noindex is seen.
describe("robots.txt (SIG-1707)", () => {
  it("allows all agents except the exact non-page disallow list", () => {
    const config = robots();
    const rules = Array.isArray(config.rules) ? config.rules : [config.rules];
    assert.equal(rules.length, 1);
    assert.equal(rules[0]?.userAgent, "*");
    assert.deepEqual(rules[0]?.allow, "/");
    assert.deepEqual(rules[0]?.disallow, ["/api/", "/auth/", "/engine/", "/book/"]);
  });

  it("declares the apex-host sitemap", () => {
    assert.equal(robots().sitemap, "https://xadrez.digital/sitemap.xml");
  });
});
