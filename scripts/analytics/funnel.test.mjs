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
  const { events, ctas, faqs } = buildQueries(14);
  assert.match(events, /FROM xd_funnel/);
  assert.match(events, /blob1 AS event/);
  assert.match(events, /INTERVAL '14' DAY/);
  assert.match(ctas, /blob2 AS cta/);
  assert.match(ctas, /blob1 = 'cta_click'/);
  assert.match(events, /SUM\(_sample_interval\)/);
  // SIG-1785: FAQ opens reuse blob2 for the FAQ id.
  assert.match(faqs, /FROM xd_funnel/);
  assert.match(faqs, /blob2 AS faq/);
  assert.match(faqs, /blob1 = 'faq_open'/);
  assert.match(faqs, /SUM\(_sample_interval\) AS opens/);
  assert.match(faqs, /INTERVAL '14' DAY/);
  assert.throws(() => buildQueries("1; DROP"), RangeError);
  assert.throws(() => buildQueries(0), RangeError);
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
  // SIG-1785: the FAQ section always renders (default empty).
  assert.match(text, /FAQ opens:/);
  assert.match(text, /\(no FAQ opens\)/);
});

test("SIG-1785: formatReport prints per-FAQ opens", () => {
  const text = formatReport(
    30,
    [],
    [],
    [
      { faq: "faq_free", opens: 5 },
      { faq: "faq_account", opens: 2 },
    ],
  );
  assert.match(text, /FAQ opens:/);
  assert.match(text, /faq_free: 5/);
  assert.match(text, /faq_account: 2/);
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

test("main queries all reports (events, CTAs, FAQs) and prints counts without the token", async (t) => {
  const logs = [];
  t.mock.method(console, "log", (...args) => logs.push(args.join(" ")));
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url, init });
    assert.equal(init.headers["Content-Type"], "text/plain");
    assert.equal(init.headers.Authorization, "Bearer tok");
    const body = String(init.body);
    let rows;
    if (body.includes("'faq_open'")) {
      rows = [{ faq: "faq_free", opens: 4 }];
    } else if (body.includes("'cta_click'")) {
      rows = [{ cta: "hero_courses", clicks: 5 }];
    } else {
      rows = [{ event: "landing_view", events: 9 }];
    }
    return new Response(JSON.stringify({ meta: [], data: rows, rows: rows.length }), {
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
  assert.equal(seen.length, 3);
  assert.match(seen[0].url, /\/accounts\/acct-123\/analytics_engine\/sql$/);
  assert.match(String(seen[0].init.body), /^SELECT /);
  assert.ok(seen.some((s) => String(s.init.body).includes("'faq_open'")), "faqs query executed");
  assert.match(logs.join("\n"), /landing_view: 9/);
  assert.match(logs.join("\n"), /hero_courses: 5/);
  assert.match(logs.join("\n"), /faq_free: 4/);
  assert.ok(!logs.join("\n").includes("tok"), "token never printed");
});

test("main rejects with the API error detail", async () => {
  const fetchImpl = async () =>
    new Response("unknown table xd_funnel", { status: 422 });
  await assert.rejects(
    main(["node", "funnel.mjs"], { CLOUDFLARE_API_TOKEN: "tok", CLOUDFLARE_ACCOUNT_ID: "a" }, fetchImpl),
    /Analytics Engine query failed: unknown table xd_funnel/,
  );
});
