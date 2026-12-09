import { NextRequest, NextResponse } from "next/server";
import { parseLiveImageUrl } from "@/src/lib/live/image-proxy";
import { createLruCache } from "@/src/lib/lru";
import { clientIp, createRouteLimiter, rateLimitKey } from "@/src/lib/rate-limit";
import { tooManyRequests } from "@/src/lib/rate-limit-response";
import { UA } from "@/src/lib/players/shared";

/**
 * SIG-1726: same-origin proxy for Lichess broadcast cover images.
 *
 * Studio sends `Cross-Origin-Embedder-Policy: require-corp` (needed for the
 * threaded engines' cross-origin isolation), and `image.lichess.org` sends
 * neither ACAO nor a permissive CORP, so the browser blocks every cover
 * with `ERR_BLOCKED_BY_RESPONSE.NotSameOrigin`. Serving the bytes from this
 * same-origin route makes them embeddable under COEP without touching the
 * isolation headers (and without COEP `credentialless`, which Safari lacks).
 *
 * Not an open proxy: only https://image.lichess.org URLs are fetched
 * (see `parseLiveImageUrl`), only raster image content types are passed
 * through, bodies are size-capped, and upstream failures are never cached.
 * Federation flags need no proxy: they are already same-origin files under
 * `/flags/` (see `public/_headers`).
 */

const UPSTREAM_TIMEOUT_MS = 10_000;
const MAX_BODY_BYTES = 2_000_000;
/** Covers are signed, content-addressed URLs in practice; a day matches /flags/*. */
const CACHE_TTL_MS = 24 * 60 * 60_000;
const HTTP_CACHE = "public, max-age=86400, s-maxage=86400";
const IMAGE_CONTENT_TYPES = new Set(["image/avif", "image/gif", "image/jpeg", "image/png", "image/webp"]);

type CachedImage = { body: ArrayBuffer; contentType: string; fetchedAt: number };
type ImageResult = CachedImage | number;

const cache = createLruCache<string, CachedImage>(200);
const inFlight = new Map<string, Promise<ImageResult>>();
const limiter = createRouteLimiter({ limit: 60, windowMs: 60_000, bindingName: "RL_60_MIN" });

export function _resetLiveImageForTest(): void {
  cache.clear();
  inFlight.clear();
}

/** The upstream image bytes, or the HTTP status to report when Lichess did not answer with an image. */
async function fetchUpstream(url: URL): Promise<ImageResult> {
  try {
    const response = await fetch(url.href, {
      headers: { Accept: "image/*", "User-Agent": UA },
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
    // A redirect must not smuggle the proxy onto another host (manually
    // constructed test responses carry no url and skip this check).
    if (response.url && !parseLiveImageUrl(response.url)) {
      await response.body?.cancel().catch(() => undefined);
      return 502;
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      // Lichess' 404 means an unknown image; 429 keeps the upstream signal.
      return response.status === 404 ? 404 : response.status === 429 ? 429 : 502;
    }
    const contentType = (response.headers.get("Content-Type") ?? "").split(";")[0]!.trim().toLowerCase();
    const declaredLength = Number(response.headers.get("Content-Length"));
    if (!IMAGE_CONTENT_TYPES.has(contentType) || (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES)) {
      await response.body?.cancel().catch(() => undefined);
      return 502;
    }
    const body = await response.arrayBuffer();
    if (body.byteLength > MAX_BODY_BYTES) {
      return 502;
    }
    return { body, contentType, fetchedAt: Date.now() };
  } catch {
    return 502;
  }
}

function imageResponse(image: CachedImage): NextResponse {
  return new NextResponse(image.body, {
    headers: {
      "Content-Type": image.contentType,
      "Cache-Control": HTTP_CACHE,
      // Same-origin by construction; explicit so COEP `require-corp`
      // documents can embed it (same pattern as /book and /engine).
      "Cross-Origin-Resource-Policy": "same-origin",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function errorResponse(message: string, status: number): NextResponse {
  return NextResponse.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
}

export async function GET(request: NextRequest) {
  const rawUrl = request.nextUrl.searchParams.get("url");
  const url = rawUrl ? parseLiveImageUrl(rawUrl) : null;
  if (!url) {
    return errorResponse("url must be an https://image.lichess.org image URL", 400);
  }

  const cached = cache.get(url.href);
  if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return imageResponse(cached);
  }

  const verdict = await limiter.checkAsync(rateLimitKey("live-image", clientIp(request.headers)));
  if (!verdict.ok) {
    return tooManyRequests(verdict);
  }

  let pending = inFlight.get(url.href);
  if (!pending) {
    pending = fetchUpstream(url).finally(() => inFlight.delete(url.href));
    inFlight.set(url.href, pending);
  }
  const result = await pending;
  if (typeof result === "number") {
    // A stale copy beats an error while Lichess is unavailable.
    if (cached && result !== 404) {
      return imageResponse(cached);
    }
    return errorResponse("image unavailable", result);
  }
  cache.set(url.href, result);
  return imageResponse(result);
}
