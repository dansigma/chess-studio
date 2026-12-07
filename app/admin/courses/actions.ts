// SIG-1115: admin-gated review-queue reads. The page and preview routes call
// these after their own redirect guard; the actions re-check the admin role
// (fail-closed for anonymous, students, and coaches) and then read through
// the service client, because RLS only returns an admin their own drafts.
"use server";

import { getRole, isAdmin } from "@/src/lib/auth/roles";
import { createServiceSupabase } from "@/src/lib/supabase/admin";
import { createServerSupabase } from "@/src/lib/supabase/server";
import type { PreviewCourseRow } from "@/src/courses/catalog";
import { isCourseAccessTier, isCourseColor, isCourseId } from "@/src/courses/catalog";
// service-role: the queue and preview reads below go through the service
// client (createServiceSupabase) after the admin check, because RLS only
// returns an admin their own drafts.
import { validateTierAndPrice } from "@/src/courses/author-actions";
import { courseContentHash } from "@/src/courses/review-hash";
import type { CourseAccessTier } from "@/src/courses/types";

export type ReviewQueueCode = "invalid_id" | "invalid_note" | "unavailable" | "forbidden" | "changed_after_review";

export type ReviewQueueActionResult<T> = { ok: true; data: T } | { ok: false; code: ReviewQueueCode };

export type ReviewQueueRowData = {
  id: string;
  title: string;
  authorName: string | null;
  tier: CourseAccessTier;
  priceCents: number | null;
  submittedAt: string;
  // SIG-1691: stored fingerprint of the submitted version (null for rows
  // submitted before the migration). Passed to approveCourse as-is; this
  // read never recomputes or re-stamps it.
  reviewHash: string | null;
};

type ServiceAdmin = NonNullable<ReturnType<typeof createServiceSupabase>>;

async function reviewGate(): Promise<{ ok: true; admin: ServiceAdmin } | { ok: false; code: "forbidden" | "unavailable" }> {
  const supabase = await createServerSupabase();
  if (!supabase) {
    return { ok: false, code: "forbidden" };
  }
  const { data } = await supabase.auth.getUser();
  const user = data?.user;
  if (!user) {
    return { ok: false, code: "forbidden" };
  }
  if (!isAdmin(await getRole(supabase, user))) {
    return { ok: false, code: "forbidden" };
  }
  const admin = createServiceSupabase();
  if (!admin) {
    return { ok: false, code: "unavailable" };
  }
  return { ok: true, admin };
}

/** Queued `in_review` submissions, oldest update first, for the admin list. */
export async function listReviewQueueAction(): Promise<ReviewQueueActionResult<{ rows: ReviewQueueRowData[] }>> {
  const gate = await reviewGate();
  if (!gate.ok) {
    return gate;
  }
  const { data, error } = await gate.admin.from("courses").select("id, title, author_display_name, access_tier, price_cents, updated_at, review_hash").eq("status", "in_review");
  if (error || !Array.isArray(data)) {
    return { ok: false, code: "unavailable" };
  }
  const rows: ReviewQueueRowData[] = [];
  for (const raw of data) {
    if (!raw || typeof raw !== "object") {
      continue;
    }
    const row = raw as Record<string, unknown>;
    if (typeof row.id !== "string" || !isCourseId(row.id)) {
      continue;
    }
    if (typeof row.title !== "string") {
      continue;
    }
    const tier: CourseAccessTier = typeof row.access_tier === "string" && isCourseAccessTier(row.access_tier) ? row.access_tier : "free";
    const priceCents = typeof row.price_cents === "number" ? row.price_cents : row.price_cents == null ? null : null;
    // Invalid tier/price combinations never reach the queue UI (same
    // invariant as the DB `courses_paid_price_check`, checked here because
    // the queue reads raw rows instead of toCourse).
    if (validateTierAndPrice(tier, priceCents).ok === false) {
      continue;
    }
    rows.push({
      id: row.id,
      title: row.title,
      authorName: typeof row.author_display_name === "string" ? row.author_display_name : null,
      tier,
      priceCents,
      submittedAt: typeof row.updated_at === "string" ? row.updated_at : "",
      reviewHash: typeof row.review_hash === "string" && row.review_hash ? row.review_hash : null,
    });
  }
  rows.sort((a, b) => (a.submittedAt < b.submittedAt ? -1 : a.submittedAt > b.submittedAt ? 1 : 0));
  return { ok: true, data: { rows } };
}

/** Count of queued submissions, for the CourseChrome badge (admins only). */
export async function reviewQueueCountAction(): Promise<ReviewQueueActionResult<{ count: number }>> {
  const gate = await reviewGate();
  if (!gate.ok) {
    return gate;
  }
  // Count read through the service client (createServiceSupabase in
  // reviewGate above; RLS hides other authors' drafts from sessions).
  const { data, error } = await gate.admin.from("courses").select("id").eq("status", "in_review");
  if (error || !Array.isArray(data)) {
    return { ok: false, code: "unavailable" };
  }
  return { ok: true, data: { count: data.length } };
}

/**
 * Full row (including PGN chapters) for the admin preview route.
 *
 * SIG-1691 recovery path: opening the preview is the reviewer's deliberate
 * "I have seen this version" act, so for an `in_review` course whose stored
 * fingerprint no longer matches the current content (an admin edit after
 * submission, or a pre-migration row with a null hash) this read re-stamps
 * `review_hash` with the content the preview is about to show. The queue
 * list itself never re-stamps, so merely loading/reloading the queue cannot
 * silently adopt an edit; after previewing, a fresh queue load carries the
 * new hash and approval succeeds provided nothing changed in between
 * (approveCourse re-checks and compare-and-swaps). A failed re-stamp never
 * blocks the preview — approval simply keeps refusing until it lands.
 */
export async function getReviewCourseAction(
  id: string,
  options: { restamp?: boolean } = {},
): Promise<ReviewQueueActionResult<{ row: PreviewCourseRow }>> {
  if (!isCourseId(id)) {
    return { ok: false, code: "invalid_id" };
  }
  const gate = await reviewGate();
  if (!gate.ok) {
    return gate;
  }
  // Full-row read through the service client (createServiceSupabase in
  // reviewGate above) so the admin can preview another author's draft.
  const { data, error } = await gate.admin
    .from("courses")
    .select("id, slug, title, summary, color, theme, outline, chapters, cover_url, video_url, published_at, status, access_tier, price_cents, currency, author_display_name, review_note, review_hash, level, elo_min, elo_max, language, duration_minutes, elo_best_min, elo_best_max, author_title, author_rating, author_photo_url, stats, trash")
    .eq("id", id)
    .maybeSingle();
  if (error || !data || typeof data !== "object") {
    return { ok: false, code: "unavailable" };
  }
  const row = data as PreviewCourseRow;
  // Only the reviewer preview re-stamps; the course editor
  // (/courses/admin?course=) also loads through here and must not adopt edits.
  if (options.restamp && row.status === "in_review") {
    const currentHash = courseContentHash({
      title: row.title,
      summary: row.summary,
      coverUrl: row.cover_url,
      // Same fallback as approveCourse's quality read, so a re-stamp here
      // is exactly the hash approval recomputes.
      color: row.color && isCourseColor(row.color) ? row.color : "white",
      chapters: row.chapters,
    });
    if (currentHash !== (row.review_hash ?? null)) {
      // Compare-and-swap on the hash this read saw: if the row was
      // resubmitted, decided or re-stamped meanwhile, nothing is adopted.
      const stamp = gate.admin
        .from("courses")
        .update({ review_hash: currentHash })
        .eq("id", id)
        .eq("status", "in_review");
      const { data: stamped, error: updateError } = await (row.review_hash
        ? stamp.eq("review_hash", row.review_hash)
        : stamp.is("review_hash", null)
      ).select("id");
      if (updateError) {
        console.warn("[review] re-stamping review_hash on preview failed", updateError);
      } else if (stamped?.length) {
        row.review_hash = currentHash;
      }
    }
  }
  return { ok: true, data: { row } };
}
