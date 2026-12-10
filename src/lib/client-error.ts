/**
 * Parsing/sanitizing for client error reports (SIG-1735), kept free of
 * `next/server` so it is unit-testable (same pattern as src/lib/csp-report.ts).
 *
 * The client reporter (src/lib/client-error-reporter.ts) POSTs one JSON object
 * per report to /api/client-error. Reports are attacker-controllable input, so
 * every field is reduced before logging: the route keeps only the pathname
 * (never the query string or hash, which can carry tokens), message/stack/ua
 * are truncated and stripped of control characters, and the release is
 * normalized to a short commit SHA or "dev". The user agent always comes from
 * the request header server-side, never from the body.
 */

export const CLIENT_ERROR_PATH = "/api/client-error";
/** Largest body accepted; a real report (300-char message + 2000-char stack) is well under this. */
export const MAX_CLIENT_ERROR_BYTES = 16 * 1024;

export const CLIENT_ERROR_KINDS = [
  "global-error",
  "boundary",
  "onerror",
  "unhandledrejection",
] as const;
export type ClientErrorKind = (typeof CLIENT_ERROR_KINDS)[number];

export const MAX_CLIENT_ERROR_MESSAGE_CHARS = 300;
export const MAX_CLIENT_ERROR_STACK_CHARS = 2000;
export const MAX_CLIENT_ERROR_UA_CHARS = 200;
const MAX_ROUTE_CHARS = 512;
const MAX_DIGEST_CHARS = 100;
const RELEASE_SHA_CHARS = 12;

export type ClientErrorReport = {
  kind: ClientErrorKind;
  route: string;
  release: string;
  digest: string;
  message: string;
  stack: string;
  ua: string;
};

/** Maps a Content-Type header to an accepted format, or null (→ 415). `text/plain` is what sendBeacon sends for a string body. */
export function clientErrorFormat(contentType: string | null): "json" | null {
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

/** Message: single-line, ≤300 chars, "-" when empty/missing. */
function sanitizeMessage(value: unknown): string {
  if (typeof value !== "string") {
    return "-";
  }
  const cleaned = stripControls(value).trim().slice(0, MAX_CLIENT_ERROR_MESSAGE_CHARS);
  return cleaned || "-";
}

/** Stack: keeps \n (frame separator) and Unicode, strips every other control char, ≤2000 chars. */
function sanitizeStack(value: unknown): string {
  if (typeof value !== "string") {
    return "-";
  }
  const cleaned = value
    .replace(/[\x00-\x09\x0b-\x1f\x7f]/g, "")
    .slice(0, MAX_CLIENT_ERROR_STACK_CHARS);
  return cleaned.trim() ? cleaned : "-";
}

/** UA from the request header: single-line, ≤200 chars, "-" when absent. */
function sanitizeUa(value: string | null | undefined): string {
  if (typeof value !== "string") {
    return "-";
  }
  const cleaned = stripControls(value).trim().slice(0, MAX_CLIENT_ERROR_UA_CHARS);
  return cleaned || "-";
}

/** Route: pathname only — accepts a full URL or a path, drops any query/hash. */
export function sanitizeRoute(value: unknown): string {
  if (typeof value !== "string" || value.trim() === "") {
    return "-";
  }
  const raw = value.trim();
  let pathname: string;
  try {
    pathname = new URL(raw, "http://client-error.invalid").pathname;
  } catch {
    return "-";
  }
  const cleaned = stripControls(pathname).slice(0, MAX_ROUTE_CHARS);
  return cleaned.startsWith("/") && cleaned.length > 0 ? cleaned : "-";
}

/** Release: short (≤12 char) hex commit SHA, else "dev". */
export function normalizeReleaseSha(value: unknown): string {
  if (typeof value !== "string") {
    return "dev";
  }
  const trimmed = value.trim().toLowerCase();
  if (trimmed === "dev") {
    return "dev";
  }
  if (/^[0-9a-f]{4,40}$/.test(trimmed)) {
    return trimmed.slice(0, RELEASE_SHA_CHARS);
  }
  return "dev";
}

/** Digest: short printable token (Next error digests are short hex), "-" when absent. */
function sanitizeDigest(value: unknown): string {
  if (typeof value !== "string") {
    return "-";
  }
  const cleaned = stripControls(value).trim().slice(0, MAX_DIGEST_CHARS);
  return cleaned || "-";
}

/**
 * True when the browser says the request came from another site. Reports are
 * only sent same-origin, and text/plain makes this a CORS "simple request"
 * (no preflight), so any page could otherwise flood the logs through a
 * visitor's browser. Requests without the header (old browsers, curl) pass.
 */
export function isCrossSiteReport(secFetchSite: string | null): boolean {
  return secFetchSite?.trim().toLowerCase() === "cross-site";
}

export function isClientErrorKind(value: unknown): value is ClientErrorKind {
  return typeof value === "string" && (CLIENT_ERROR_KINDS as readonly string[]).includes(value);
}

/**
 * Parses one report body. Returns null (→ 400) for malformed JSON, a
 * non-object body, or an unknown `kind` — the kind is part of the log
 * contract, so unknown values are rejected rather than guessed at.
 * `userAgent` is the request's User-Agent header, taken server-side.
 */
export function parseClientError(text: string, userAgent: string | null): ClientErrorReport | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(data) || !isClientErrorKind(data.kind)) {
    return null;
  }
  return {
    kind: data.kind,
    route: sanitizeRoute(data.route),
    release: normalizeReleaseSha(data.release),
    digest: sanitizeDigest(data.digest),
    message: sanitizeMessage(data.message),
    stack: sanitizeStack(data.stack),
    ua: sanitizeUa(userAgent),
  };
}

/**
 * Noise the reporter drops before sending (SIG-1735) — deliberately short:
 * - "ResizeObserver loop" complaints: browser layout noise, not app errors;
 * - stacks (or the reported filename) inside a browser-extension origin:
 *   the throwing code is not ours to fix.
 */
export function isIgnoredClientError(message: string, stack?: string, filename?: string): boolean {
  if (/resizeobserver loop/i.test(message)) {
    return true;
  }
  const haystack = `${stack ?? ""}\n${filename ?? ""}`;
  return /(?:chrome|moz|safari|safari-web|ms-browser)-extension:\/\//.test(haystack);
}
