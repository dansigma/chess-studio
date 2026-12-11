import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CTA_IDS,
  FAQ_IDS,
  buildAnalyticsDataPoint,
  isCtaId,
  isFaqId,
  parseAnalyticsEvent,
  sanitizeAnalyticsLocale,
  sanitizeAnalyticsPath,
  sanitizeReferrerHost,
} from "./analytics-events.ts";

const body = (value: unknown) => JSON.stringify(value);

describe("parseAnalyticsEvent", () => {
  it("accepts a landing_view and sanitizes path/locale/referrer/device", () => {
    const parsed = parseAnalyticsEvent(
      body({
        event: "landing_view",
        path: "/?utm_source=x#frag",
        locale: "pt-br",
        referrerHost: "https://www.google.com/search?q=chess",
        device: "mobile",
      }),
    );
    assert.deepEqual(parsed, {
      event: "landing_view",
      cta: "",
      path: "/",
      locale: "pt-BR",
      referrerHost: "www.google.com",
      device: "mobile",
    });
  });

  it("accepts a cta_click with an allow-listed CTA id", () => {
    const parsed = parseAnalyticsEvent(body({ event: "cta_click", cta: "hero_open_studio", path: "/" }));
    assert.equal(parsed?.event, "cta_click");
    assert.equal(parsed?.cta, "hero_open_studio");
    assert.equal(parsed?.device, "desktop", "missing device defaults to desktop");
  });

  it("accepts the SIG-1773 landing benefit CTA ids and the SIG-1775 final CTA id", () => {
    for (const cta of ["benefit_puzzles", "benefit_database", "account_signup", "final_open_studio"]) {
      const parsed = parseAnalyticsEvent(body({ event: "cta_click", cta, path: "/" }));
      assert.equal(parsed?.cta, cta);
    }
  });

  it("SIG-1785: accepts every new full-funnel CTA id", () => {
    const newIds = [
      "benefit_review",
      "benefit_live",
      "account_continue_studio",
      "header_courses",
      "header_puzzles",
      "header_studio",
      "header_signin",
      "footer_courses",
      "footer_puzzles",
      "footer_studio",
    ] as const;
    for (const cta of newIds) {
      assert.ok(isCtaId(cta), cta);
      assert.ok((CTA_IDS as readonly string[]).includes(cta), cta);
      const parsed = parseAnalyticsEvent(body({ event: "cta_click", cta, path: "/" }));
      assert.equal(parsed?.cta, cta);
    }
    // Pre-existing ids stay allow-listed.
    for (const cta of ["hero_open_studio", "hero_courses", "benefit_puzzles", "account_signup", "final_open_studio"]) {
      assert.ok(isCtaId(cta), cta);
    }
  });

  it("SIG-1786: accepts benefit_database after benefit_puzzles in reading order", () => {
    assert.ok(isCtaId("benefit_database"));
    assert.ok((CTA_IDS as readonly string[]).includes("benefit_database"));
    assert.ok(CTA_IDS.indexOf("benefit_database") > CTA_IDS.indexOf("benefit_puzzles"));
    const parsed = parseAnalyticsEvent(body({ event: "cta_click", cta: "benefit_database", path: "/" }));
    assert.equal(parsed?.event, "cta_click");
    assert.equal(parsed?.cta, "benefit_database");
  });

  it("SIG-1785: accepts faq_open with an allow-listed FAQ id stored in cta/blob2", () => {
    assert.deepEqual([...FAQ_IDS], ["faq_free", "faq_after", "faq_progress", "faq_account", "faq_who"]);
    for (const faq of FAQ_IDS) {
      assert.ok(isFaqId(faq), faq);
      const parsed = parseAnalyticsEvent(body({ event: "faq_open", cta: faq, path: "/" }));
      assert.equal(parsed?.event, "faq_open");
      assert.equal(parsed?.cta, faq);
    }
    assert.equal(isFaqId("hero_open_studio"), false);
    assert.equal(isFaqId("faq_nope"), false);
    assert.equal(isFaqId(42), false);
    assert.equal(isFaqId(undefined), false);
  });

  it("SIG-1785: rejects faq_open without an FAQ id and cross-list ids", () => {
    assert.equal(parseAnalyticsEvent(body({ event: "faq_open" })), null);
    assert.equal(parseAnalyticsEvent(body({ event: "faq_open", cta: "" })), null);
    assert.equal(parseAnalyticsEvent(body({ event: "faq_open", cta: "hero_open_studio" })), null);
    assert.equal(parseAnalyticsEvent(body({ event: "faq_open", cta: "faq_nope" })), null);
    assert.equal(parseAnalyticsEvent(body({ event: "faq_open", cta: 42 })), null);
    // A FAQ id is not a CTA id and vice versa.
    assert.equal(parseAnalyticsEvent(body({ event: "cta_click", cta: "faq_free" })), null);
    assert.equal(isCtaId("faq_free"), false);
  });

  it("SIG-1785: non-cta/faq events reject unknown CTAs but drop valid CTAs and FAQ ids must reject", () => {
    assert.equal(parseAnalyticsEvent(body({ event: "landing_view", cta: "faq_free" })), null);
    assert.equal(parseAnalyticsEvent(body({ event: "signup_completed", cta: "header_studio" }))?.cta, "");
    assert.equal(parseAnalyticsEvent(body({ event: "first_lesson_started", cta: "footer_studio" }))?.cta, "");
    assert.equal(parseAnalyticsEvent(body({ event: "first_analysis", cta: "benefit_review" }))?.cta, "");
    assert.equal(parseAnalyticsEvent(body({ event: "first_puzzle", cta: "benefit_live" }))?.cta, "");
  });

  it("rejects unknown events, unknown CTAs, cta_click without CTA, and malformed bodies", () => {
    assert.equal(parseAnalyticsEvent(body({ event: "page_view" })), null);
    assert.equal(parseAnalyticsEvent(body({ event: "cta_click", cta: "hero_signup" })), null);
    assert.equal(parseAnalyticsEvent(body({ event: "cta_click" })), null);
    assert.equal(parseAnalyticsEvent(body({ event: "cta_click", cta: "" })), null);
    assert.equal(parseAnalyticsEvent(body({ event: "landing_view", cta: 42 })), null);
    assert.equal(parseAnalyticsEvent("{nope"), null);
    assert.equal(parseAnalyticsEvent(body(null)), null);
    assert.equal(parseAnalyticsEvent(body(["landing_view"])), null);
  });

  it("rejects an unknown CTA even on a non-cta event, but drops a valid one", () => {
    assert.equal(parseAnalyticsEvent(body({ event: "landing_view", cta: "nope" })), null);
    const parsed = parseAnalyticsEvent(body({ event: "first_puzzle", cta: "hero_courses" }));
    assert.equal(parsed?.cta, "", "CTA column is only meaningful for cta_click");
  });

  it("ignores extra fields: no email, user id or free text survives parsing", () => {
    const parsed = parseAnalyticsEvent(
      body({ event: "landing_view", email: "a@b.c", userId: "u1", message: "hello", path: "/studio" }),
    );
    assert.deepEqual(Object.keys(parsed ?? {}).sort(), [
      "cta",
      "device",
      "event",
      "locale",
      "path",
      "referrerHost",
    ]);
    assert.equal(parsed?.path, "/studio");
  });

  it("defaults unusable secondary fields instead of rejecting the event", () => {
    const parsed = parseAnalyticsEvent(
      body({ event: "first_analysis", path: 7, locale: "xx", referrerHost: "not a host!!", device: "tablet" }),
    );
    assert.deepEqual(parsed, {
      event: "first_analysis",
      cta: "",
      path: "/",
      locale: "",
      referrerHost: "",
      device: "desktop",
    });
  });
});

describe("buildAnalyticsDataPoint", () => {
  it("SIG-1785: faq_open reuses blob2 for the FAQ id", () => {
    const parsed = parseAnalyticsEvent(body({ event: "faq_open", cta: "faq_free", path: "/" }));
    assert.ok(parsed);
    assert.deepEqual(buildAnalyticsDataPoint(parsed), {
      indexes: ["faq_open"],
      blobs: ["faq_open", "faq_free", "/", "", "", "desktop"],
      doubles: [1],
    });
  });
  it("writes the documented shape: indexes [event], blobs [event, cta, path, locale, referrerHost, device], doubles [1]", () => {
    const parsed = parseAnalyticsEvent(
      body({
        event: "cta_click",
        cta: "hero_courses",
        path: "/courses?x=1",
        locale: "en",
        referrerHost: "news.example.org",
        device: "mobile",
      }),
    );
    assert.ok(parsed);
    assert.deepEqual(buildAnalyticsDataPoint(parsed), {
      indexes: ["cta_click"],
      blobs: ["cta_click", "hero_courses", "/courses", "en", "news.example.org", "mobile"],
      doubles: [1],
    });
  });
});

describe("sanitizers", () => {
  it("path: pathname only, query/hash dropped, '/' fallback", () => {
    assert.equal(sanitizeAnalyticsPath("/puzzles/daily?token=secret"), "/puzzles/daily");
    assert.equal(sanitizeAnalyticsPath("https://xadrez.digital/studio#y"), "/studio");
    assert.equal(sanitizeAnalyticsPath(""), "/");
    assert.equal(sanitizeAnalyticsPath(42), "/");
    assert.equal(sanitizeAnalyticsPath("no-slash"), "/no-slash");
  });

  it("locale: canonical en / pt-BR or empty", () => {
    assert.equal(sanitizeAnalyticsLocale("en"), "en");
    assert.equal(sanitizeAnalyticsLocale("en-US"), "en");
    assert.equal(sanitizeAnalyticsLocale("pt-br"), "pt-BR");
    assert.equal(sanitizeAnalyticsLocale("PT-BR"), "pt-BR");
    assert.equal(sanitizeAnalyticsLocale("fr"), "");
    assert.equal(sanitizeAnalyticsLocale(undefined), "");
  });

  it("referrer host: hostname only, lower-case, invalid → empty", () => {
    assert.equal(sanitizeReferrerHost("https://User@WWW.Example.COM:8443/a?b=c"), "www.example.com");
    assert.equal(sanitizeReferrerHost("duckduckgo.com"), "duckduckgo.com");
    assert.equal(sanitizeReferrerHost(""), "");
    assert.equal(sanitizeReferrerHost("https://"), "");
    assert.equal(sanitizeReferrerHost("-bad-.example"), "");
    assert.equal(sanitizeReferrerHost(123), "");
  });
});
