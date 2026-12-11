/**
 * Cookie-less funnel events (SIG-1736), kept free of `next/server` so it is
 * unit-testable (same pattern as src/lib/client-error.ts).
 *
 * The browser reporter (src/lib/analytics-reporter.ts) POSTs one small JSON
 * object per event to /api/events. There are deliberately no user ids, IPs,
 * emails or free text in an event: only the allow-listed event name + CTA id,
 * the pathname, the site locale, the referrer *host* and a coarse device
 * class. No cookies are set or read. The server re-validates everything and
 * rejects (400) any event/CTA outside the allow-lists below.
 *
 * Workers Analytics Engine data point written by the route (dataset
 * `xd_funnel`, binding `FUNNEL` — see cloudflare.config.ts):
 *   indexes: [event]
 *   blobs:   [event, cta | faqId | "", path, locale, referrerHost | "", device]
 *   doubles: [1]
 * where device is "mobile" | "desktop" and locale is "en" | "pt-BR" | "".
 * SIG-1785: `faq_open` reuses blob2 for the FAQ id (see FAQ_IDS below).
 * The dataset is created automatically on first write.
 */

export const ANALYTICS_EVENTS_PATH = "/api/events";
/** Largest body accepted; a real event is a few hundred bytes at most. */
export const MAX_ANALYTICS_EVENT_BYTES = 4 * 1024;

export const FUNNEL_EVENTS = [
  "landing_view",
  "cta_click",
  "faq_open",
  "signup_completed",
  "first_lesson_started",
  "first_analysis",
  "first_puzzle",
] as const;
export type FunnelEvent = (typeof FUNNEL_EVENTS)[number];

/**
 * Stable CTA ids wired on the landing page (src/site/LandingPage.tsx).
 * SIG-1772: the hero keeps only the primary Studio CTA and the secondary
 * courses link; the puzzles/feature/course-card ids were removed with the
 * old features grid and published-courses block (nothing else used them).
 * SIG-1773: the puzzles benefit link and the account-block signup CTA
 * below the hero join with their own ids.
 * SIG-1786: the Base Xadrez Digital benefit link joins after puzzles.
 * SIG-1775: the final call-to-action block repeats the primary Studio
 * action with its own id.
 * SIG-1785: full-funnel coverage — benefit review/live links, the
 * signed-in account continue CTA, and the header/footer chrome CTAs on
 * `/` (emitted only when the header/footer render in their landing form).
 */
export const CTA_IDS = [
  "hero_open_studio",
  "hero_courses",
  "benefit_review",
  "benefit_live",
  "benefit_puzzles",
  "benefit_database",
  "account_signup",
  "account_continue_studio",
  "final_open_studio",
  "header_courses",
  "header_puzzles",
  "header_studio",
  "header_signin",
  "footer_courses",
  "footer_puzzles",
  "footer_studio",
] as const;
export type CtaId = (typeof CTA_IDS)[number];

/**
 * Stable FAQ ids for `faq_open` (SIG-1785). The id rides the `cta` field /
 * `blob2` column — reused cleanly in `xd_funnel` without a schema change —
 * but is validated against this separate allow-list, never `CTA_IDS`.
 */
export const FAQ_IDS = ["faq_free", "faq_after", "faq_progress", "faq_account", "faq_who"] as const;
export type FaqId = (typeof FAQ_IDS)[number];

export type AnalyticsDevice = "mobile" | "desktop";

export type AnalyticsEventInput = {
  event: FunnelEvent;
  cta?: string;
  path?: string;
  locale?: string;
  referrerHost?: string;
  device?: string;
};

export type ParsedAnalyticsEvent = {
  event: FunnelEvent;
  cta: string;
  path: string;
  locale: string;
  referrerHost: string;
  device: AnalyticsDevice;
};

/** Workers Analytics Engine data point (`FUNNEL.writeDataPoint`). */
export type AnalyticsDataPoint = {
  indexes: [string];
  blobs: [string, string, string, string, string, string];
  doubles: [number];
};

const MAX_PATH_CHARS = 512;
const MAX_HOST_CHARS = 253;

export function isFunnelEvent(value: unknown): value is FunnelEvent {
  return typeof value === "string" && (FUNNEL_EVENTS as readonly string[]).includes(value);
}

export function isCtaId(value: unknown): value is CtaId {
  return typeof value === "string" && (CTA_IDS as readonly string[]).includes(value);
}

export function isFaqId(value: unknown): value is FaqId {
  return typeof value === "string" && (FAQ_IDS as readonly string[]).includes(value);
}

/** Maps a Content-Type header to an accepted format, or null (→ 415). `text/plain` is what sendBeacon sends for a string body. */
export function analyticsEventFormat(contentType: string | null): "json" | null {
  const mime = contentType?.split(";")[0]?.trim().toLowerCase();
  if (mime === "application/json" || mime === "text/plain") {
    return "json";
  }
  return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Strips every control character (incl. \r and \n) so a value cannot forge log lines. */
function stripControls(value: string): string {
  return value.replace(/[\x00-\x1f\x7f]/g, "");
}

/** Path: pathname only — accepts a full URL or a path, drops any query/hash. "/" when unusable. */
export function sanitizeAnalyticsPath(value: unknown): string {
  if (typeof value !== "string" || value.trim() === "") {
    return "/";
  }
  let pathname: string;
  try {
    pathname = new URL(value.trim(), "http://analytics.invalid").pathname;
  } catch {
    return "/";
  }
  const cleaned = stripControls(pathname).slice(0, MAX_PATH_CHARS);
  return cleaned.startsWith("/") && cleaned.length > 0 ? cleaned : "/";
}

/** Locale: canonical "en" | "pt-BR", or "" when missing/unrecognised (never rejected). */
export function sanitizeAnalyticsLocale(value: unknown): string {
  if (typeof value !== "string") {
    return "";
  }
  const lower = value.trim().toLowerCase();
  if (lower === "en" || lower.startsWith("en-") || lower.startsWith("en_")) {
    return "en";
  }
  if (lower === "pt-br" || lower === "pt" || lower.startsWith("pt-") || lower.startsWith("pt_")) {
    return "pt-BR";
  }
  return "";
}

/** Referrer host: hostname only (no scheme/path/query/userinfo/port), lower-case, or "". */
export function sanitizeReferrerHost(value: unknown): string {
  if (typeof value !== "string" || value.trim() === "") {
    return "";
  }
  const raw = stripControls(value.trim()).toLowerCase();
  let host = raw;
  try {
    host = new URL(raw.includes("://") ? raw : `https://${raw}`).hostname;
  } catch {
    return "";
  }
  host = host.toLowerCase().slice(0, MAX_HOST_CHARS);
  // Labels of letters/digits/hyphens separated by dots; at least one dot is
  // not required (e.g. "localhost"), but empty labels / edge hyphens are invalid.
  if (!/^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/.test(host)) {
    return "";
  }
  return host;
}

/** Device: "mobile" only when explicitly reported as such, else "desktop". */
export function sanitizeAnalyticsDevice(value: unknown): AnalyticsDevice {
  return value === "mobile" ? "mobile" : "desktop";
}

/**
 * Validates and resolves the allow-listed CTA/FAQ identifier for an event
 * (shared between client reporter and server `/api/events` parser so rules
 * cannot drift).
 */
export function resolveEventCta(
  event: FunnelEvent,
  rawCta: unknown,
): { ok: true; cta: CtaId | FaqId | "" } | { ok: false } {
  const hasCta = rawCta !== undefined && rawCta !== null && rawCta !== "";
  if (event === "faq_open") {
    return hasCta && isFaqId(rawCta) ? { ok: true, cta: rawCta } : { ok: false };
  }
  if (event === "cta_click") {
    return hasCta && isCtaId(rawCta) ? { ok: true, cta: rawCta } : { ok: false };
  }
  if (hasCta && !isCtaId(rawCta)) {
    return { ok: false };
  }
  return { ok: true, cta: "" };
}

/**
 * Parses one event body. Returns null (→ 400) for malformed JSON, a
 * non-object body, an unknown `event`, an unknown/non-string `cta`, or a
 * `cta_click`/`faq_open` without its allow-listed id. Secondary fields
 * (path/locale/referrerHost/device) are sanitized rather than rejected:
 * they are descriptive, and a stray bad value should not lose the funnel
 * step. For events other than `cta_click`/`faq_open`, a provided `cta` is
 * validated against `CTA_IDS` and dropped (stored as ""); `FAQ_IDS` are
 * only accepted on `faq_open` (SIG-1785).
 */
export function parseAnalyticsEvent(text: string): ParsedAnalyticsEvent | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(data) || !isFunnelEvent(data.event)) {
    return null;
  }
  const ctaResult = resolveEventCta(data.event, data.cta);
  if (!ctaResult.ok) {
    return null;
  }
  return {
    event: data.event,
    cta: ctaResult.cta,
    path: sanitizeAnalyticsPath(data.path),
    locale: sanitizeAnalyticsLocale(data.locale),
    referrerHost: sanitizeReferrerHost(data.referrerHost),
    device: sanitizeAnalyticsDevice(data.device),
  };
}

/** The documented data point shape (see the module header). */
export function buildAnalyticsDataPoint(parsed: ParsedAnalyticsEvent): AnalyticsDataPoint {
  return {
    indexes: [parsed.event],
    blobs: [parsed.event, parsed.cta, parsed.path, parsed.locale, parsed.referrerHost, parsed.device],
    doubles: [1],
  };
}
