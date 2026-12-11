/**
 * Security headers for HTML/API responses, applied from `proxy.ts` so they work under both
 * pipelines (`next start` and vinext/Workers). Static assets are served without going through
 * the proxy (see `public/_headers`).
 *
 * The CSP is enforcing. To roll back to Report-Only, change CSP_HEADER back to
 * "Content-Security-Policy-Report-Only" (one line); `frame-ancestors` is active when enforcing
 * (it is ignored in Report-Only), and X-Frame-Options: DENY is always sent as defense-in-depth.
 *
 * Violations are reported to CSP_REPORT_PATH: `report-to` (Reporting API, via the
 * `Reporting-Endpoints` header) for current browsers, `report-uri` for the rest (browsers that support
 * `report-to` ignore `report-uri`).
 */

import { CSP_REPORT_GROUP, CSP_REPORT_PATH } from "./csp-report";

export const CSP_HEADER = "Content-Security-Policy";

/** Third-party hosts the browser talks to directly (everything else goes via /api/* proxies). */
export const PIECE_IMAGE_HOSTS = ["https://cdn.jsdelivr.net"] as const;
/** SIG-1287: Live reads the public Lichess Broadcast API straight from the browser (CORS `*`, no token). */
export const LICHESS_API_HOSTS = [
  "https://lichess.org",
  // SIG-1284: Studio queries the public Lichess tablebase directly (CORS `*`, no token).
  "https://tablebase.lichess.ovh",
] as const;
export const VIDEO_EMBED_HOSTS = ["https://www.youtube-nocookie.com", "https://player.vimeo.com"] as const;
/**
 * SIG-1736: Cloudflare Web Analytics. The zone enables automatic beacon
 * injection after this ships (no snippet is shipped from this repo), but
 * without these hosts CSP would block the beacon script
 * (`static.cloudflareinsights.com/beacon.min.js`) and its RUM reports to
 * `cloudflareinsights.com/cdn-cgi/rum`. Cookieless, aggregated page views.
 */
export const CLOUDFLARE_INSIGHTS_SCRIPT_HOSTS = ["https://static.cloudflareinsights.com"] as const;
export const CLOUDFLARE_INSIGHTS_CONNECT_HOSTS = ["https://cloudflareinsights.com"] as const;

function origin(value: string | undefined): string | null {
  if (!value) {
    return null;
  }
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.origin : null;
  } catch {
    return null;
  }
}

export type CspOptions = {
  isDev?: boolean;
  supabaseUrl?: string;
};

export function buildCsp({ isDev = false, supabaseUrl }: CspOptions = {}): string {
  const supabase = origin(supabaseUrl);
  const supabaseWs = supabase ? supabase.replace(/^http/, "ws") : null;
  const list = (...parts: Array<string | null | readonly string[]>) =>
    parts.flatMap((p) => (p === null ? [] : typeof p === "string" ? [p] : [...p]));

  const directives: Array<[string, string[]]> = [
    ["default-src", ["'self'"]],
    // No nonce: a nonce needs every page rendered per request, which would drop the ISR cache on the
    // course pages. 'unsafe-inline' covers Next's inline bootstrap/flight scripts and LANG_BOOTSTRAP;
    // 'wasm-unsafe-eval' is for Stockfish WASM. Moving to a nonce or hashes is a separate decision.
    ["script-src", list("'self'", "'unsafe-inline'", "'wasm-unsafe-eval'", CLOUDFLARE_INSIGHTS_SCRIPT_HOSTS, isDev ? "'unsafe-eval'" : null)],
    // React/Tailwind inline style attributes need 'unsafe-inline'.
    ["style-src", ["'self'", "'unsafe-inline'"]],
    // Any https host: published course covers predate the publish-time host allowlist
    // (`courseCoverUrl`) and `courseImageUrl` still renders them from any https host, so a host list
    // here would break those covers once the policy is enforced. Images cannot run script.
    ["img-src", ["'self'", "blob:", "data:", "https:"]],
    ["font-src", ["'self'", "data:"]],
    // html-to-image re-fetches piece SVGs (CDN) when exporting the board.
    ["connect-src", list("'self'", PIECE_IMAGE_HOSTS, LICHESS_API_HOSTS, CLOUDFLARE_INSIGHTS_CONNECT_HOSTS, "https://api.chess.com", supabase, supabaseWs, isDev ? ["ws:", "http:"] : null)],
    // Lesson videos of kind "file" (`courseVideo`: any https .mp4/.webm) play in <video>, which
    // media-src governs (not frame-src); https: also covers redirects to another https host.
    ["media-src", ["'self'", "blob:", "https:"]],
    ["frame-src", [...VIDEO_EMBED_HOSTS]],
    ["worker-src", ["'self'", "blob:"]],
    ["object-src", ["'none'"]],
    ["base-uri", ["'self'"]],
    ["form-action", ["'self'"]],
    ["frame-ancestors", ["'none'"]],
    ["report-uri", [CSP_REPORT_PATH]],
    ["report-to", [CSP_REPORT_GROUP]],
  ];
  return directives.map(([name, values]) => `${name} ${values.join(" ")}`).join("; ");
}

/** Headers that are the same on every response. */
export function staticSecurityHeaders(isProd: boolean): Record<string, string> {
  const headers: Record<string, string> = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "X-Frame-Options": "DENY",
    "Reporting-Endpoints": `${CSP_REPORT_GROUP}="${CSP_REPORT_PATH}"`,
  };
  if (isProd) {
    // SIG-1740: preload-ready per hstspreload.org — max-age ≥ 31536000 (1 year),
    // includeSubDomains and preload. Submission to hstspreload.org is manual (out of scope).
    headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains; preload";
  }
  return headers;
}

export function applySecurityHeaders(response: Response, csp: string, isProd: boolean): void {
  for (const [key, value] of Object.entries(staticSecurityHeaders(isProd))) {
    response.headers.set(key, value);
  }
  response.headers.set(CSP_HEADER, csp);
}
