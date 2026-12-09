// SIG-1695: course-cover upload. A route handler (not a server action)
// because of the body-size limit. Accepts multipart `courseId` + `file`,
// writes the bytes to the MEDIA R2 bucket under a content-hash key, and
// returns the site-relative path the draft stores as `cover_url`.
// Errors carry i18n keys, never text — the locale lives on the client.
import { createHash } from "node:crypto";
import { env } from "cloudflare:workers";
import { isCourseId } from "@/src/courses/catalog";
import { resolveCourseAuthor, resolveCourseDraftEdit, type CourseEditRow } from "@/src/courses/course-edit-access";
import { isAvifBytes, MAX_COURSE_COVER_BYTES, sniffCourseCover } from "@/src/courses/media";
import { createRouteLimiter, rateLimitKey } from "@/src/lib/rate-limit";

type MediaBucket = {
  put(
    key: string,
    body: Uint8Array,
    options?: { httpMetadata?: { contentType?: string } },
  ): Promise<unknown>;
};

const limiter = createRouteLimiter({ limit: 30, windowMs: 60_000, bindingName: "RL_30_MIN" });
const NO_STORE = "no-store";

function errorResponse(key: string, status: number, extraHeaders: Record<string, string> = {}): Response {
  return Response.json(
    { error: key },
    { status, headers: { "Cache-Control": NO_STORE, ...extraHeaders } },
  );
}

export async function POST(request: Request) {
  const gate = await resolveCourseAuthor();
  if (!gate.ok) {
    return errorResponse(
      gate.status === 403 ? "course.admin.error.coverUploadForbidden" : gate.error.key,
      gate.status,
    );
  }
  const verdict = await limiter.checkAsync(rateLimitKey("course-media", gate.userId));
  if (!verdict.ok) {
    return errorResponse("course.admin.error.coverUploadFailed", 429, {
      "Retry-After": String(verdict.retryAfterSeconds),
    });
  }

  // Refuse oversized bodies before the multipart parser buffers them; the
  // per-file check below stays authoritative (multipart overhead allowance).
  // SIG-1730: the body may also carry the generated variants (WebP/AVIF at
  // two widths + the og image), budgeted at another MAX_COURSE_COVER_BYTES
  // in total and capped per file below.
  const declaredLength = Number(request.headers.get("content-length") ?? "");
  if (Number.isFinite(declaredLength) && declaredLength > MAX_COURSE_COVER_BYTES * 2 + 128 * 1024) {
    return errorResponse("course.admin.error.coverUploadTooLarge", 413);
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return errorResponse("course.admin.error.coverUploadFailed", 400);
  }
  const rawCourseId = form.get("courseId");
  if (typeof rawCourseId !== "string" || !isCourseId(rawCourseId)) {
    return errorResponse("course.admin.error.invalidId", 400);
  }
  // Keys and stored paths are lowercase-only (see COURSE_COVER_KEY_RE).
  const courseId = rawCourseId.toLowerCase();
  const file = form.get("file");
  if (!file || typeof file !== "object" || !("arrayBuffer" in file)) {
    return errorResponse("course.admin.error.coverUploadFailed", 400);
  }
  const blob = file as Blob;
  if (typeof blob.size === "number" && blob.size > MAX_COURSE_COVER_BYTES) {
    return errorResponse("course.admin.error.coverUploadTooLarge", 413);
  }

  // Same per-course edit rules as saveCourseDraft (course-edit-access.ts).
  // A course with no saved row cannot receive an upload: the draft must be
  // saved first, exactly like the team tab.
  const { data: row, error: rowError } = await gate.admin
    .from("courses")
    .select("id, created_by, status")
    .eq("id", courseId)
    .maybeSingle();
  if (rowError) {
    return errorResponse("course.admin.error.coverUploadFailed", 500);
  }
  if (!row) {
    return errorResponse("course.admin.error.coverUploadForbidden", 403);
  }
  const edit = await resolveCourseDraftEdit({
    admin: gate.admin,
    userId: gate.userId,
    role: gate.role,
    superAdmin: gate.superAdmin,
    row: row as CourseEditRow,
  });
  if (!edit.ok) {
    return errorResponse("course.admin.error.coverUploadForbidden", 403);
  }

  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (bytes.byteLength > MAX_COURSE_COVER_BYTES) {
    return errorResponse("course.admin.error.coverUploadTooLarge", 413);
  }
  const kind = sniffCourseCover(bytes);
  if (!kind) {
    return errorResponse("course.admin.error.coverUploadType", 415);
  }

  const bucket = (env as unknown as { MEDIA?: MediaBucket }).MEDIA;
  if (!bucket) {
    return errorResponse("course.admin.error.coverUploadUnavailable", 503);
  }
  const sha = createHash("sha256").update(bytes).digest("hex");
  const key = `course-covers/${courseId}/${sha}.${kind.extension}`;
  try {
    await bucket.put(key, bytes, { httpMetadata: { contentType: kind.contentType } });
  } catch {
    return errorResponse("course.admin.error.coverUploadFailed", 500);
  }

  // SIG-1730: store the browser-generated variants under keys derived
  // from the original's hash (media.ts). Variants are best-effort: a
  // missing, mistyped or failed one never fails the upload — the
  // media route falls back to the original bytes for that URL.
  const variantFields = [
    { field: "w480webp", suffix: "w480.webp", contentType: "image/webp" },
    { field: "w960webp", suffix: "w960.webp", contentType: "image/webp" },
    { field: "w480avif", suffix: "w480.avif", contentType: "image/avif" },
    { field: "w960avif", suffix: "w960.avif", contentType: "image/avif" },
    { field: "og", suffix: "og.jpg", contentType: "image/jpeg" },
  ] as const;
  let variantsBytes = 0;
  for (const { field, suffix, contentType } of variantFields) {
    const part = form.get(field);
    if (!part || typeof part !== "object" || !("arrayBuffer" in part)) {
      continue;
    }
    const variantBlob = part as Blob;
    if (typeof variantBlob.size === "number" && variantBlob.size > MAX_COURSE_COVER_BYTES) {
      continue;
    }
    let variantBytes: Uint8Array;
    try {
      variantBytes = new Uint8Array(await variantBlob.arrayBuffer());
    } catch {
      continue;
    }
    if (variantBytes.byteLength > MAX_COURSE_COVER_BYTES) {
      continue;
    }
    variantsBytes += variantBytes.byteLength;
    if (variantsBytes > MAX_COURSE_COVER_BYTES) {
      continue;
    }
    const matches =
      contentType === "image/avif"
        ? isAvifBytes(variantBytes)
        : sniffCourseCover(variantBytes)?.contentType === contentType;
    if (!matches) {
      continue;
    }
    try {
      await bucket.put(`course-covers/${courseId}/${sha}-${suffix}`, variantBytes, {
        httpMetadata: { contentType },
      });
    } catch {
      console.error(`[course-media] variant ${suffix} write failed for course ${courseId}`);
    }
  }

  return Response.json(
    { url: `/media/${key}` },
    { headers: { "Cache-Control": NO_STORE } },
  );
}
