/**
 * Browser-side funnel reporter (SIG-1736): sends one small JSON event per
 * call to the same-origin /api/events endpoint via `navigator.sendBeacon`,
 * falling back to `fetch(..., { keepalive: true })`. Same-origin means no
 * CSP `connect-src` change and no third-party service. No cookies are read
 * or set; the only persistence is the `first_*` localStorage flags below.
 *
 * Guarantees: never throws (every failure is swallowed — analytics must
 * never break the page it measures), sends nothing for events/CTAs outside
 * the allow-lists in analytics-events.ts, and `trackOnce` fires at most once
 * per browser per event (localStorage flag, with an in-memory fallback for
 * when storage is unavailable/blocked).
 */
import {
  ANALYTICS_EVENTS_PATH,
  isCtaId,
  isFaqId,
  isFunnelEvent,
  sanitizeAnalyticsDevice,
  sanitizeAnalyticsPath,
  sanitizeReferrerHost,
  type AnalyticsEventInput,
  type FunnelEvent,
} from "./analytics-events.ts";

export type AnalyticsSendBeacon = (url: string, data: string) => boolean;
export type AnalyticsFetch = (url: string, init: RequestInit) => Promise<unknown>;
export type AnalyticsStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

export interface AnalyticsReporterDeps {
  sendBeacon?: AnalyticsSendBeacon | null;
  fetchFn?: AnalyticsFetch | null;
  /** `null` forces the in-memory-only once-tracking; undefined uses window.localStorage. */
  storage?: AnalyticsStorage | null;
  getPath?: () => string;
  getReferrerHost?: () => string;
  getLocale?: () => string;
  getDevice?: () => string;
}

export interface AnalyticsReporter {
  /** Returns true when an event was handed to a transport. Never throws. */
  track(input: AnalyticsEventInput): boolean;
  /** Like track, but only the first time per browser for this event. Never throws. */
  trackOnce(input: AnalyticsEventInput): boolean;
}

/**
 * A same-origin relative URL only resolves on http(s) pages. On about:blank
 * / file: / opaque-origin documents (and in non-DOM test windows) both
 * transports are skipped rather than attempted — some environments (e.g.
 * happy-dom's sendBeacon) surface the failure as an unhandled rejection
 * inside the navigator, outside our try/catch.
 */
function hasWebLocation(): boolean {
  try {
    const protocol = typeof window !== "undefined" ? window.location?.protocol : "";
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

function defaultSendBeacon(): AnalyticsSendBeacon | null {
  try {
    if (hasWebLocation() && typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
      return (url, data) => navigator.sendBeacon(url, data);
    }
  } catch {
    // Accessing navigator must never break the page.
  }
  return null;
}

function defaultFetch(): AnalyticsFetch | null {
  return hasWebLocation() && typeof fetch === "function" ? (url, init) => fetch(url, init) : null;
}

function defaultStorage(): AnalyticsStorage | null {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Storage access can throw (blocked cookies/storage, privacy mode).
  }
  return null;
}

function defaultPath(): string {
  try {
    return typeof window !== "undefined" ? window.location.pathname : "/";
  } catch {
    return "/";
  }
}

function defaultReferrerHost(): string {
  try {
    return typeof document !== "undefined" ? (document.referrer ?? "") : "";
  } catch {
    return "";
  }
}

function defaultLocale(): string {
  try {
    if (typeof document !== "undefined" && document.documentElement?.lang) {
      return document.documentElement.lang;
    }
  } catch {
    // Fall through to "" (the server sanitizes/defaults it).
  }
  return "";
}

function defaultDevice(): string {
  try {
    const ua = typeof navigator !== "undefined" ? (navigator.userAgent ?? "") : "";
    return /Mobi|Android|iPhone|iPad|iPod/i.test(ua) ? "mobile" : "desktop";
  } catch {
    return "desktop";
  }
}

/** Upper bound on events one page load may send. */
export const MAX_FUNNEL_EVENTS_PER_LOAD = 30;

export function analyticsOnceKey(event: FunnelEvent): string {
  return `xd-analytics-once:${event}`;
}

export function createAnalyticsReporter(deps: AnalyticsReporterDeps = {}): AnalyticsReporter {
  // In-memory once-tracking: covers the page-load double-fire when storage
  // is unavailable, and is a second guard alongside the localStorage flag.
  const seenOnce = new Set<string>();
  // Per-load cap: repeated clicks can't burst past the /api/events quota.
  let sentThisLoad = 0;

  function resolveStorage(): AnalyticsStorage | null {
    return deps.storage !== undefined ? deps.storage : defaultStorage();
  }

  function send(input: AnalyticsEventInput): boolean {
    try {
      if (!isFunnelEvent(input.event)) {
        return false;
      }
      const hasCta = input.cta !== undefined && input.cta !== null && input.cta !== "";
      if (input.event === "faq_open") {
        if (!hasCta || !isFaqId(input.cta)) {
          return false;
        }
      } else if (hasCta && !isCtaId(input.cta)) {
        return false;
      }
      if (input.event === "cta_click" && !hasCta) {
        return false;
      }
      const sendBeacon = deps.sendBeacon !== undefined ? deps.sendBeacon : defaultSendBeacon();
      const fetchFn = deps.fetchFn !== undefined ? deps.fetchFn : defaultFetch();
      if (!sendBeacon && !fetchFn) {
        return false;
      }
      if (sentThisLoad >= MAX_FUNNEL_EVENTS_PER_LOAD) {
        return false;
      }
      sentThisLoad += 1;
      const body = JSON.stringify({
        event: input.event,
        cta: input.event === "cta_click" || input.event === "faq_open" ? (input.cta ?? "") : "",
        path: sanitizeAnalyticsPath(input.path ?? (deps.getPath ? deps.getPath() : defaultPath())),
        locale: input.locale ?? (deps.getLocale ? deps.getLocale() : defaultLocale()),
        referrerHost: sanitizeReferrerHost(
          input.referrerHost ?? (deps.getReferrerHost ? deps.getReferrerHost() : defaultReferrerHost()),
        ),
        device: sanitizeAnalyticsDevice(input.device ?? (deps.getDevice ? deps.getDevice() : defaultDevice())),
      });
      let sent = false;
      if (sendBeacon) {
        try {
          sent = sendBeacon(ANALYTICS_EVENTS_PATH, body) === true;
        } catch {
          sent = false;
        }
      }
      if (!sent && fetchFn) {
        try {
          const pending = fetchFn(ANALYTICS_EVENTS_PATH, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body,
            keepalive: true,
          });
          if (pending && typeof (pending as Promise<unknown>).catch === "function") {
            (pending as Promise<unknown>).catch(() => {});
          }
          sent = true;
        } catch {
          // Swallowed: analytics must never throw into the page.
        }
      }
      return sent;
    } catch {
      return false;
    }
  }

  return {
    track(input) {
      try {
        return send(input);
      } catch {
        return false;
      }
    },
    trackOnce(input) {
      try {
        if (!isFunnelEvent(input.event)) {
          return false;
        }
        if (seenOnce.has(input.event)) {
          return false;
        }
        const key = analyticsOnceKey(input.event);
        const storage = resolveStorage();
        let already = false;
        try {
          already = storage?.getItem(key) != null;
        } catch {
          already = false;
        }
        if (already) {
          seenOnce.add(input.event);
          return false;
        }
        // Mark before sending: a failed/blocked send must not retry on the
        // next interaction, and concurrent calls in this load are deduped.
        seenOnce.add(input.event);
        try {
          storage?.setItem(key, "1");
        } catch {
          // Storage blocked: the in-memory set above still dedupes this load.
        }
        return send(input);
      } catch {
        return false;
      }
    },
  };
}

/** Page-load singleton (once-tracking memory lives for the whole session). */
const defaultReporter = createAnalyticsReporter();

export function trackFunnelEvent(input: AnalyticsEventInput): boolean {
  try {
    return defaultReporter.track(input);
  } catch {
    return false;
  }
}

/** `first_*` events: at most once per browser (localStorage flag). */
export function trackFunnelEventOnce(input: AnalyticsEventInput): boolean {
  try {
    return defaultReporter.trackOnce(input);
  } catch {
    return false;
  }
}
