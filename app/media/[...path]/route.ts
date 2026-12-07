// SIG-1695: serves uploaded course covers from the MEDIA R2 bucket under
// `course-covers/<courseId>/<sha256>.<ext>`. Keys are content hashes, so a
// served object never changes and is cached immutably for a year; anything
// outside that exact shape is a 404 and errors are no-store. Mirrors the
// book route (app/book/[...path]/route.ts).
import { env } from "cloudflare:workers";
import { COURSE_COVER_KEY_RE } from "@/src/courses/media";

type R2ObjectLike = {
  body: ReadableStream;
  httpEtag: string;
  size: number;
};

type MediaBucket = {
  get(key: string): Promise<R2ObjectLike | null>;
};

const IMMUTABLE = "public, max-age=31536000, immutable";
const NO_STORE = "no-store";

const CONTENT_TYPES: Record<string, string> = {
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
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

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ path: string[] }> },
) {
  const { path } = await params;
  const key = path.join("/");
  if (path.length !== 3 || !COURSE_COVER_KEY_RE.test(key)) {
    return errorResponse("Not found", 404);
  }
  const bucket = (env as unknown as { MEDIA?: MediaBucket }).MEDIA;
  if (!bucket) {
    return errorResponse("Media bucket not configured", 503);
  }
  let object: R2ObjectLike | null;
  try {
    object = await bucket.get(key);
  } catch {
    return errorResponse("Media unavailable", 500);
  }
  if (!object) {
    return errorResponse("Not found", 404);
  }
  const headers = new Headers();
  // Only the headers set below: stored object metadata (e.g. a
  // Content-Disposition) never reaches the response.
  // The extension was validated above; serve the type it declares, never
  // whatever metadata the object happens to carry.
  const extension = key.slice(key.lastIndexOf(".") + 1).toLowerCase();
  headers.set("Content-Type", CONTENT_TYPES[extension] ?? "application/octet-stream");
  headers.set("Cache-Control", IMMUTABLE);
  headers.set("Cross-Origin-Resource-Policy", "same-origin");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("ETag", object.httpEtag);
  headers.set("Content-Length", String(object.size));
  return new Response(object.body, { headers });
}
