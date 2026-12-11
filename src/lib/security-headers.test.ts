import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CSP_HEADER,
  applySecurityHeaders,
  buildCsp,
  staticSecurityHeaders,
} from "./security-headers";

function directive(csp: string, name: string): string[] {
  const found = csp.split("; ").find((d) => d.startsWith(`${name} `));
  assert.ok(found, `missing directive ${name}`);
  return found.split(" ").slice(1);
}

describe("security headers", () => {
  const csp = buildCsp({ supabaseUrl: "https://proj.supabase.co/rest/v1" });

  it("ships enforcing", () => {
    assert.equal(CSP_HEADER, "Content-Security-Policy");
  });

  it("allows same-origin and inline scripts plus WASM, and eval only in dev", () => {
    const script = directive(csp, "script-src");
    assert.ok(script.includes("'self'"));
    assert.ok(script.includes("'unsafe-inline'"));
    assert.ok(script.includes("'wasm-unsafe-eval'"));
    assert.ok(!script.includes("'unsafe-eval'"));
    assert.ok(directive(buildCsp({ isDev: true }), "script-src").includes("'unsafe-eval'"));
  });

  it("locks down framing, objects and base", () => {
    assert.deepEqual(directive(csp, "frame-ancestors"), ["'none'"]);
    assert.deepEqual(directive(csp, "object-src"), ["'none'"]);
    assert.deepEqual(directive(csp, "base-uri"), ["'self'"]);
  });

  it("allows the app's known external sources", () => {
    assert.ok(directive(csp, "connect-src").includes("https://proj.supabase.co"));
    assert.ok(directive(csp, "connect-src").includes("wss://proj.supabase.co"));
    // SIG-1287: Live calls the Lichess Broadcast API from the browser.
    assert.ok(directive(csp, "connect-src").includes("https://lichess.org"));
    assert.ok(directive(csp, "connect-src").includes("https://tablebase.lichess.ovh"));
    assert.ok(directive(csp, "connect-src").includes("https://api.chess.com"));
    // SIG-1736: Cloudflare Web Analytics beacon (auto-injected by the zone)
    // needs its script host in script-src and its RUM endpoint in connect-src.
    assert.ok(directive(csp, "script-src").includes("https://static.cloudflareinsights.com"));
    assert.ok(directive(csp, "connect-src").includes("https://cloudflareinsights.com"));
    // Legacy covers come from any https host (courseImageUrl), and file videos from any https URL.
    assert.ok(directive(csp, "img-src").includes("https:"));
    assert.ok(directive(csp, "media-src").includes("https:"));
    assert.ok(directive(csp, "frame-src").includes("https://www.youtube-nocookie.com"));
    assert.ok(directive(csp, "frame-src").includes("https://player.vimeo.com"));
    assert.ok(directive(csp, "worker-src").includes("blob:"));
  });

  it("reports violations to /api/csp-report via report-uri and report-to", () => {
    assert.deepEqual(directive(csp, "report-uri"), ["/api/csp-report"]);
    assert.deepEqual(directive(csp, "report-to"), ["csp-endpoint"]);
    assert.equal(staticSecurityHeaders(false)["Reporting-Endpoints"], 'csp-endpoint="/api/csp-report"');
  });

  it("applies static headers, HSTS only in production, and always X-Frame-Options", () => {
    assert.equal(staticSecurityHeaders(false)["Strict-Transport-Security"], undefined);
    const res = new Response(null);
    applySecurityHeaders(res, csp, true);
    assert.equal(res.headers.get("X-Frame-Options"), "DENY");
    assert.equal(res.headers.get("X-Content-Type-Options"), "nosniff");
    assert.equal(res.headers.get("Referrer-Policy"), "strict-origin-when-cross-origin");
    // SIG-1740: hstspreload.org requires max-age ≥ 31536000, includeSubDomains, preload.
    const hsts = res.headers.get("Strict-Transport-Security");
    assert.equal(hsts, "max-age=31536000; includeSubDomains; preload");
    const maxAge = Number(/max-age=(\d+)/.exec(hsts!)?.[1]);
    assert.ok(maxAge >= 31536000, `HSTS max-age ${maxAge} below the 1-year preload floor`);
    assert.match(hsts!, /;\s*includeSubDomains(\s*;|\s*$)/);
    assert.match(hsts!, /;\s*preload(\s*;|\s*$)/);
    assert.equal(res.headers.get(CSP_HEADER), csp);
    assert.equal(res.headers.get("Content-Security-Policy"), csp);
    assert.equal(res.headers.get("Content-Security-Policy-Report-Only"), null);
  });
});
