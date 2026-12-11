import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  analyticsOnceKey,
  createAnalyticsReporter,
  type AnalyticsStorage,
} from "./analytics-reporter.ts";

function fakeTransport() {
  const beacons: Array<{ url: string; body: string }> = [];
  const fetches: Array<{ url: string; init: RequestInit }> = [];
  return {
    beacons,
    fetches,
    sendBeacon: (url: string, data: string) => {
      beacons.push({ url, body: data });
      return true;
    },
    fetchFn: async (url: string, init: RequestInit) => {
      fetches.push({ url, init });
      return new Response(null, { status: 204 });
    },
  };
}

function memoryStorage(initial: Record<string, string> = {}): AnalyticsStorage & { map: Map<string, string> } {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
}

function reporterWith(t: ReturnType<typeof fakeTransport>, extra: Record<string, unknown> = {}) {
  return createAnalyticsReporter({
    sendBeacon: t.sendBeacon,
    fetchFn: t.fetchFn,
    getPath: () => "/?token=secret",
    getReferrerHost: () => "https://www.google.com/search",
    getLocale: () => "pt-br",
    getDevice: () => "mobile",
    storage: memoryStorage(),
    ...extra,
  });
}

describe("createAnalyticsReporter.track", () => {
  it("sends one sanitized event via sendBeacon to /api/events", () => {
    const t = fakeTransport();
    const reporter = reporterWith(t);
    assert.equal(reporter.track({ event: "landing_view" }), true);
    assert.equal(t.beacons.length, 1);
    assert.equal(t.beacons[0]?.url, "/api/events");
    assert.equal(t.fetches.length, 0);
    assert.deepEqual(JSON.parse(t.beacons[0]?.body ?? "{}"), {
      event: "landing_view",
      cta: "",
      path: "/",
      locale: "pt-br",
      referrerHost: "www.google.com",
      device: "mobile",
    });
  });

  it("passes an explicit CTA + locale through for cta_click", () => {
    const t = fakeTransport();
    const reporter = reporterWith(t);
    assert.equal(reporter.track({ event: "cta_click", cta: "hero_courses", locale: "en" }), true);
    const payload = JSON.parse(t.beacons[0]?.body ?? "{}") as Record<string, unknown>;
    assert.equal(payload.cta, "hero_courses");
    assert.equal(payload.locale, "en");
  });

  it("falls back to fetch with keepalive when sendBeacon is missing or refuses", () => {
    const refused = fakeTransport();
    const reporter = reporterWith(refused, { sendBeacon: () => false });
    assert.equal(reporter.track({ event: "first_puzzle" }), true);
    assert.equal(refused.fetches.length, 1);
    assert.equal(refused.fetches[0]?.url, "/api/events");
    assert.equal(refused.fetches[0]?.init.method, "POST");
    assert.equal(refused.fetches[0]?.init.keepalive, true);
  });

  it("SIG-1785: sends faq_open with a valid FAQ id and rejects invalid ones", () => {
    const t = fakeTransport();
    const reporter = reporterWith(t);
    assert.equal(reporter.track({ event: "faq_open", cta: "faq_free", path: "/" }), true);
    const payload = JSON.parse(t.beacons[0]?.body ?? "{}") as Record<string, unknown>;
    assert.equal(payload.event, "faq_open");
    assert.equal(payload.cta, "faq_free");
    assert.equal(payload.path, "/");

    const bad = (input: never) => reporter.track(input);
    assert.equal(bad({ event: "faq_open", cta: "faq_nope" } as never), false);
    assert.equal(bad({ event: "faq_open", cta: "hero_open_studio" } as never), false);
    assert.equal(bad({ event: "faq_open" } as never), false);
    assert.equal(bad({ event: "cta_click", cta: "faq_free" } as never), false);
    assert.equal(t.beacons.length, 1, "only the valid faq_open was sent");
  });

  it("SIG-1785: non-cta/faq events drop a valid CTA instead of sending it", () => {
    const t = fakeTransport();
    const reporter = reporterWith(t);
    assert.equal(reporter.track({ event: "landing_view", cta: "header_studio" }), true);
    const payload = JSON.parse(t.beacons[0]?.body ?? "{}") as Record<string, unknown>;
    assert.equal(payload.cta, "");
    const bad = (input: never) => reporter.track(input);
    assert.equal(bad({ event: "landing_view", cta: "faq_free" } as never), false);
  });

  it("sends nothing for unknown events/CTAs or a cta_click without a CTA", () => {
    const t = fakeTransport();
    const reporter = reporterWith(t);
    const bad = (input: never) => reporter.track(input);
    assert.equal(bad({ event: "page_view" } as never), false);
    assert.equal(bad({ event: "cta_click", cta: "hero_signup" } as never), false);
    assert.equal(reporter.track({ event: "cta_click" }), false);
    assert.equal(t.beacons.length, 0);
    assert.equal(t.fetches.length, 0);
  });

  it("never throws when the transport throws or rejects", () => {
    const reporter = createAnalyticsReporter({
      sendBeacon: () => {
        throw new Error("beacon boom");
      },
      fetchFn: async () => {
        throw new Error("fetch boom");
      },
      storage: memoryStorage(),
    });
    assert.equal(reporter.track({ event: "landing_view" }), true, "fetch fallback attempted, rejection swallowed");
    const noTransport = createAnalyticsReporter({ sendBeacon: null, fetchFn: null, storage: null });
    assert.equal(noTransport.track({ event: "landing_view" }), false);
  });
});

describe("createAnalyticsReporter.trackOnce", () => {
  it("fires once per browser: localStorage flag blocks later reporters", () => {
    const storage = memoryStorage();
    const t1 = fakeTransport();
    const first = reporterWith(t1, { storage });
    assert.equal(first.trackOnce({ event: "first_puzzle" }), true);
    assert.equal(storage.map.get(analyticsOnceKey("first_puzzle")), "1");
    assert.equal(first.trackOnce({ event: "first_puzzle" }), false, "same page load deduped");
    assert.equal(t1.beacons.length, 1);

    // A fresh page load (new reporter, same storage) must not fire again.
    const t2 = fakeTransport();
    const second = reporterWith(t2, { storage });
    assert.equal(second.trackOnce({ event: "first_puzzle" }), false);
    assert.equal(t2.beacons.length, 0);
    // A different first_* event still fires.
    assert.equal(second.trackOnce({ event: "first_analysis" }), true);
    assert.equal(t2.beacons.length, 1);
  });

  it("still dedupes within the load and never throws when storage throws", () => {
    const t = fakeTransport();
    const throwing: AnalyticsStorage = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    const reporter = reporterWith(t, { storage: throwing });
    assert.equal(reporter.trackOnce({ event: "first_lesson_started" }), true);
    assert.equal(reporter.trackOnce({ event: "first_lesson_started" }), false);
    assert.equal(t.beacons.length, 1);
  });

  it("honours a pre-seeded flag even when beacon would refuse", () => {
    const t = fakeTransport();
    const storage = memoryStorage({ [analyticsOnceKey("first_lesson_started")]: "1" });
    const reporter = reporterWith(t, { storage, sendBeacon: () => false });
    assert.equal(reporter.trackOnce({ event: "first_lesson_started" }), false);
    assert.equal(t.fetches.length, 0);
  });
});

it("caps events per page load at MAX_FUNNEL_EVENTS_PER_LOAD", async () => {
  const { createAnalyticsReporter, MAX_FUNNEL_EVENTS_PER_LOAD } = await import("./analytics-reporter.ts");
  let beacons = 0;
  const reporter = createAnalyticsReporter({
    sendBeacon: () => {
      beacons += 1;
      return true;
    },
    fetchFn: null,
    storage: null,
  });
  for (let i = 0; i < MAX_FUNNEL_EVENTS_PER_LOAD + 5; i += 1) {
    reporter.track({ event: "cta_click", cta: "hero_open_studio" });
  }
  assert.equal(beacons, MAX_FUNNEL_EVENTS_PER_LOAD);
});
