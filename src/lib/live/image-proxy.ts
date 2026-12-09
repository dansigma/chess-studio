// SIG-1726: broadcast cover images live on https://image.lichess.org, which
// sends neither `Access-Control-Allow-Origin` nor a permissive
// `Cross-Origin-Resource-Policy` (verified with `curl -sI` against a real
// broadcast image URL: a Cloudflare challenge/no ACAO, and the browser
// blocks the images under COEP `require-corp` with
// `ERR_BLOCKED_BY_RESPONSE.NotSameOrigin`). Studio stays cross-origin
// isolated for the threaded engines, so covers are served through the
// same-origin proxy in `app/api/live/image/route.ts` instead of directly.
//
// This module is the single allowlist + URL builder shared by that route
// and the client render site, so the two cannot drift apart.

export const LIVE_IMAGE_PROXY_PATH = "/api/live/image";

/** The only upstream host the image proxy will ever fetch from. */
const LIVE_IMAGE_HOST = "image.lichess.org";

/**
 * The parsed URL when `value` is an https image.lichess.org URL with no
 * credentials and no non-default port, else `null`. Anything else (http,
 * other hosts, look-alike hosts such as `image.lichess.org.evil.example`,
 * userinfo, explicit ports, garbage) is rejected: this is what keeps the
 * proxy from becoming an open proxy.
 */
export function parseLiveImageUrl(value: string): URL | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.hostname !== LIVE_IMAGE_HOST) {
    return null;
  }
  if (url.username || url.password) {
    return null;
  }
  if (url.port && url.port !== "443") {
    return null;
  }
  return url;
}

/**
 * Same-origin proxy URL for a Lichess broadcast cover, or `null` when the
 * value is not an allowed image URL (callers render the placeholder then,
 * never a cross-origin `<img>` that COEP would block). Idempotent: an
 * already-proxied path is returned unchanged.
 */
export function liveImageProxyUrl(value: string | null | undefined): string | null {
  if (!value) {
    return null;
  }
  if (value === LIVE_IMAGE_PROXY_PATH || value.startsWith(`${LIVE_IMAGE_PROXY_PATH}?`)) {
    return value;
  }
  const url = parseLiveImageUrl(value);
  return url ? `${LIVE_IMAGE_PROXY_PATH}?url=${encodeURIComponent(url.href)}` : null;
}
