// SIG-1736: the funnel report script must build queries against the
// xd_funnel dataset, refuse to run without env credentials, and never
// print the API token.
import assert from "node:assert/strict";
import test from "node:test";
import { buildQueries, formatReport, main, parseDays } from "./funnel.mjs";

test("parseDays defaults to 30 and rejects out-of-range values", () => {
  assert.equal(parseDays(["node", "funnel.mjs"]), 30);
  assert.equal(parseDays(["node", "funnel.mjs", "7"]), 7);
  assert.equal(parseDays(["node", "funnel.mjs", "0"]), null);
  assert.equal(parseDays(["node", "funnel.mjs", "366"]), null);
  assert.equal(parseDays(["node", "funnel.mjs", "abc"]), null);
  assert.equal(parseDays(["node", "funnel.mjs", "1.5"]), null);
});

test("buildQueries targets xd_funnel with blob1=event and blob2=cta", () => {
  const { events, ctas } = buildQueries(14);
  assert.match(events, /FROM xd_funnel/);
  assert.match(events, /blob1 AS event/);
  assert.match(events, /INTERVAL '14' DAY/);
  assert.match(ctas, /blob2 AS cta/);
  assert.match(ctas, /blob1 = 'cta_click'/);
});

test("formatReport prints per-event and per-CTA counts", () => {
  const text = formatReport(
    30,
    [
      { event: "landing_view", events: 12 },
      { event: "cta_click", events: 3 },
    ],
    [{ cta: "hero_open_studio", clicks: 2 }],
  );
  assert.match(text, /landing_view: 12/);
  assert.match(text, /hero_open_studio: 2/);
});

test("main refuses to run without env credentials and never prints the token", async (t) => {
  const errors = [];
  t.mock.method(console, "error", (...args) => errors.push(args.join(" ")));
  let fetched = false;
  const fetchImpl = async () => {
    fetched = true;
    throw new Error("must not be called");
  };
  const secretToken = "super-secret-token-value";
  // Token present but account id missing: still a usage error, no request,
  // and the token must not appear in the output.
  const code = await main(["node", "funnel.mjs"], { CLOUDFLARE_API_TOKEN: secretToken }, fetchImpl);
  assert.equal(code, 2);
  assert.equal(fetched, false);
  assert.ok(!errors.join("\n").includes(secretToken), "token never printed");
});

test("main queries both reports and prints counts without the token", async (t) => {
  const logs = [];
  t.mock.method(console, "log", (...args) => logs.push(args.join(" ")));
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url, init });
    const isCtas = JSON.parse(init.body).query.includes("'cta_click'");
    const rows = isCtas
      ? [{ cta: "hero_courses", clicks: 5 }]
      : [{ event: "landing_view", events: 9 }];
    return new Response(JSON.stringify({ success: true, data: rows }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
  const code = await main(
    ["node", "funnel.mjs", "7"],
    { CLOUDFLARE_API_TOKEN: "tok", CLOUDFLARE_ACCOUNT_ID: "acct-123" },
    fetchImpl,
  );
  assert.equal(code, 0);
  assert.equal(seen.length, 2);
  assert.match(seen[0].url, /\/accounts\/acct-123\/analytics_engine\/sql$/);
  assert.match(logs.join("\n"), /landing_view: 9/);
  assert.match(logs.join("\n"), /hero_courses: 5/);
  assert.ok(!logs.join("\n").includes("tok"), "token never printed");
});
