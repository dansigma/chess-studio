// SIG-1691: content fingerprint for a course submitted for review.
// Server-only (node:crypto): publish.ts and the admin review actions import
// it; client components must never import this module. The hash covers the
// normalised chapters plus title, summary (description), cover URL and
// colour — everything a reviewer sees and a student trains from. The
// canonical object is built explicitly, field by field, so key order (and
// absent-vs-empty optional fields) in the source object cannot change the
// result: same content, same hash.
import { createHash } from "node:crypto";
import { parseChapters } from "./catalog";
import { normalizeChapters } from "./draft";

/** Course-like content in either app (`coverUrl`) or DB-row (`cover_url`) shape. */
export type CourseContentLike = {
  title?: string | null;
  summary?: string | null;
  coverUrl?: string | null;
  cover_url?: string | null;
  color?: string | null;
  chapters?: unknown;
};

function canonicalChapters(value: unknown): unknown {
  const parsed = parseChapters(value);
  // Stored rows were normalised on save; re-normalising here canonicalises
  // titles/PGN spacing and drops placeholder lines the same way on every
  // read. A legacy row that no longer normalises keeps its parsed shape so
  // the hash stays computable (and still changes when the content does).
  const normalized = normalizeChapters(parsed);
  const chapters = "error" in normalized ? parsed : normalized.chapters;
  return chapters.map((chapter) => ({
    description: chapter.description ?? "",
    id: chapter.id,
    kind: chapter.kind ?? "",
    title: chapter.title,
    variations: chapter.variations.map((variation) => ({
      id: variation.id,
      kind: variation.kind ?? "",
      pgn: variation.pgn,
      priority: variation.priority === true,
      quickstart: variation.quickstart === true,
      title: variation.title,
      videoUrl: variation.videoUrl ?? "",
    })),
    videoUrl: chapter.videoUrl ?? "",
  }));
}

/**
 * SHA-256 (hex) over a canonical JSON of the reviewed content. Deterministic:
 * identical content always yields the same fingerprint, whatever the key
 * order of the input objects.
 */
export function courseContentHash(course: CourseContentLike): string {
  const canonical = {
    chapters: canonicalChapters(course.chapters),
    color: (course.color ?? "").trim().toLowerCase(),
    coverUrl: (course.coverUrl ?? course.cover_url ?? "").trim(),
    summary: (course.summary ?? "").trim(),
    title: (course.title ?? "").trim(),
  };
  return createHash("sha256").update(JSON.stringify(canonical), "utf8").digest("hex");
}
