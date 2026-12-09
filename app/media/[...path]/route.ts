// SIG-1695: serves uploaded course covers from the MEDIA R2 bucket under
// `course-covers/<courseId>/<sha256>.<ext>`. Keys are content hashes, so a
// served object never changes and is cached immutably for a year; anything
// outside that exact shape is a 404 and errors are no-store. Mirrors the
// book route (app/book/[...path]/route.ts).
//
// SIG-1730: the derived variants of a cover (`<sha256>-w480.webp`,
// `<sha256>-og.jpg`, …) live next to the original and are served here
// too. A variant that has not been generated yet (a cover uploaded
// before backfill, or from a browser that could not encode AVIF)
// falls back to the original bytes with a short cache — never a 404
// <img> — so the real variant takes over once it exists.
import { env } from "cloudflare:workers";
import {
  COURSE_COVER_MEDIA_KEY_RE,
  COURSE_COVER_OG_KEY_RE,
  COURSE_COVER_VARIANT_KEY_RE,
} from "@/src/courses/media";

type R2ObjectLike = {
  body: ReadableStream;
  httpEtag: string;
  size: number;
};

type MediaBucket = {
  get(key: string): Promise<R2ObjectLike | null>;
};

const IMMUTABLE = "public, max-age=31536000, immutable";
// A fallback response must not stick once the real variant is written.
const FALLBACK_CACHE = "public, max-age=3600";
const NO_STORE = "no-store";

const CONTENT_TYPES: Record<string, string> = {
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  avif: "image/avif",
};

function errorResponse(message: string, status: number): Response {
  return new Response(message, {
    status,
    headers: {
      "Cache-Control": NO_STORE,
      "Cross-Origin-Resource-Policy": "same-origin",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function serve(object: R2ObjectLike, extension: string, cacheControl: string): Response {
  const headers = new Headers();
  // Only the headers set below: stored object metadata (e.g. a
  // Content-Disposition) never reaches the response.
  // The extension was validated above; serve the type it declares, never
  // whatever metadata the object happens to carry.
  headers.set("Content-Type", CONTENT_TYPES[extension] ?? "application/octet-stream");
  headers.set("Cache-Control", cacheControl);
  headers.set("Cross-Origin-Resource-Policy", "same-origin");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("ETag", object.httpEtag);
  headers.set("Content-Length", String(object.size));
  return new Response(object.body, { headers });
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ path: string[] }> },
) {
  const { path } = await params;
  const key = path.join("/");
  if (path.length !== 3 || !COURSE_COVER_MEDIA_KEY_RE.test(key)) {
    return errorResponse("Not found", 404);
  }
  const bucket = (env as unknown as { MEDIA?: MediaBucket }).MEDIA;
  if (!bucket) {
    return errorResponse("Media bucket not configured", 503);
  }
  const extension = key.slice(key.lastIndexOf(".") + 1).toLowerCase();
  const isVariant =
    COURSE_COVER_VARIANT_KEY_RE.test(key) || COURSE_COVER_OG_KEY_RE.test(key);
  let object: R2ObjectLike | null;
  try {
    object = await bucket.get(key);
  } catch {
    return errorResponse("Media unavailable", 500);
  }
  if (object) {
    return serve(object, extension, IMMUTABLE);
  }
  if (!isVariant) {
    return errorResponse("Not found", 404);
  }
  // SIG-1730 fallback: serve the original under the variant URL. The
  // original's extension is not in the variant key, so probe each one.
  const base = key.slice(0, key.lastIndexOf("-"));
  for (const originalExtension of ["jpg", "png", "webp"]) {
    let original: R2ObjectLike | null;
    try {
      original = await bucket.get(`${base}.${originalExtension}`);
    } catch {
      return errorResponse("Media unavailable", 500);
    }
    if (original) {
      return serve(original, originalExtension, FALLBACK_CACHE);
    }
  }
  return errorResponse("Not found", 404);
}
