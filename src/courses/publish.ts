"use server";

import { revalidatePath } from "next/cache";
import { userCanPublishCourses } from "@/src/lib/auth/course-permissions";
import { canAuthorCourses, getRole, isAdmin, type Role } from "@/src/lib/auth/roles";
import type { Database, Json } from "@/src/lib/supabase/database.types";
import { createServiceSupabase } from "@/src/lib/supabase/admin";
import { createServerSupabase } from "@/src/lib/supabase/server";
import type { CourseAdminErrorKey, CourseAdminMessage } from "@/src/i18n/course-admin-strings";
import { COURSE_SELECT_FIELDS, toCourse, courseOwnershipError, isCourseColor, isCourseId, parseChapters, slugify } from "./catalog";
import { sanitizeCourseHtml } from "./description";
import { normalizeChapters } from "./draft";
import { parseTrash, purgeTrash } from "./trash";
import { courseCoverUrl } from "./media";
import { canTransition, type TransitionReason } from "./status";
import { COURSES_FREE_LAUNCH } from "./free-launch";
import { validateCourseDraft } from "./validate-draft";
import { isCourseCoauthor, logCourseActivity } from "./team-access";
import { blockingQualityIssues } from "./quality";
import { courseContentHash } from "./review-hash";
import { courseMoveKeys } from "./move-progress";
import type { Course, CourseAccessTier, CourseChapter, CourseColor, CourseStatus } from "./types";

function serviceClient() {
  return createServiceSupabase();
}

function databaseError(error: { code?: string; message: string }): CourseAdminErrorKey {
  if (error.code === "PGRST205" || /schema cache|does not exist/i.test(error.message)) {
    return "course.admin.error.tableMissing";
  }
  if (error.code === "23505") {
    return "course.admin.error.addressInUse";
  }
  return "course.admin.error.publishFailed";
}

/** Maps a canTransition denial to the failure literal the client renders. */
function transitionError(reason: TransitionReason): CourseAdminMessage {
  return { key: `course.admin.error.${reason}` };
}

type ServiceAdmin = NonNullable<ReturnType<typeof serviceClient>>;

type PublisherGate =
  | { ok: true; userId: string; role: Role; superAdmin: boolean; admin: ServiceAdmin }
  | { ok: false; error: CourseAdminMessage };

/** Row shape read before a status-changing write (ownership + transition + slug). */
type CourseStatusRow = {
  id: string;
  created_by: string | null;
  status?: string | null;
  slug?: string | null;
  // SIG-1692: previous-version snapshot for the republish comparison.
  published_at?: string | null;
  chapters?: Json | null;
  color?: string | null;
  // SIG-1691: reviewed-content fingerprint + the fields it covers.
  title?: string | null;
  summary?: string | null;
  cover_url?: string | null;
  review_hash?: string | null;
};

function rowStatus(row: CourseStatusRow | null | undefined): CourseStatus {
  const status = row?.status;
  return status === "draft" || status === "in_review" || status === "published" || status === "rejected" || status === "archived"
    ? status
    : "draft";
}

function rowOwner(row: CourseStatusRow | null | undefined, userId: string, superAdmin: boolean): boolean {
  if (superAdmin) return true;
  if (!row) return true;
  return row.created_by === userId;
}

/**
 * Revalidates the public surface after a write. Called exactly when a course
 * becomes or stops being public (status flip across the published boundary),
 * on every write that lands on `published` (content edits and slug changes
 * keep serving stale pages until the 60 s ISR window otherwise), and
 * unconditionally on archive/delete (acceptance: approve, unpublish,
 * archive or delete revalidate; a plain draft save does not).
 */
function revalidateCourse(slug: string, oldSlug?: string): void {
  revalidatePath("/courses");
  revalidatePath(`/courses/${slug}`, "layout");
  if (oldSlug && oldSlug !== slug) {
    revalidatePath(`/courses/${oldSlug}`, "layout");
  }
}

/** True when exactly one side of the transition is publicly visible. */
function visibilityChanged(from: CourseStatus, to: CourseStatus): boolean {
  return (from === "published") !== (to === "published");
}

// SIG-1692: republish comparison. A course counts as previously published
// when its row was already published or carries a published_at stamp (the
// sync trigger keeps published_at non-null exactly while published, so the
// two agree in the database; accepting either keeps the check true for rows
// read mid-transition). First publishes never reach the comparison.
function previouslyPublished(row: CourseStatusRow | null | undefined): boolean {
  return Boolean(row) && (rowStatus(row) === "published" || Boolean(row?.published_at));
}

function previousColor(row: CourseStatusRow | null | undefined, fallback: CourseColor): CourseColor {
  return row?.color && isCourseColor(row.color) ? row.color : fallback;
}

type MoveKeyDiff = { added: number; removed: number; kept: number };

/**
 * SIG-1692: trainable move-key diff between the previous and new course
 * versions. Failure-safe by contract: any parse failure returns null so
 * the caller skips both the completion clearing and the extra log detail
 * instead of failing the publish.
 */
function moveKeyDiff(
  oldChaptersValue: unknown,
  oldColor: CourseColor,
  newChapters: readonly CourseChapter[],
  newColor: CourseColor,
): MoveKeyDiff | null {
  try {
    const oldKeys = courseMoveKeys(parseChapters(oldChaptersValue), oldColor);
    const newKeys = courseMoveKeys(newChapters, newColor);
    let added = 0;
    let kept = 0;
    for (const key of newKeys) {
      if (oldKeys.has(key)) {
        kept += 1;
      } else {
        added += 1;
      }
    }
    return { added, removed: oldKeys.size - kept, kept };
  } catch {
    return null;
  }
}

/**
 * SIG-1692: students marked completed against the old lines stop counting
 * as completed when the new version adds trainable moves (their own page
 * recomputes over the current course; the admin reads completed_at). A
 * removal alone never clears. Best-effort: the publish already landed, so
 * a failed clearing write must not fail the action.
 */
async function clearCompletionsIfMovesAdded(admin: ServiceAdmin, courseId: string, diff: MoveKeyDiff | null): Promise<void> {
  if (!diff || diff.added === 0) {
    return;
  }
  try {
    // PostgREST reports failures as { error } rather than throwing.
    const { error } = await admin.from("course_enrollments").update({ completed_at: null }).eq("course_id", courseId);
    if (error) console.warn("[publish] clearing course completions failed", error);
  } catch (error) {
    console.warn("[publish] clearing course completions failed", error);
  }
}

async function requirePublisher(): Promise<PublisherGate> {
  const supabase = await createServerSupabase();
  if (!supabase) {
    return { ok: false, error: { key: "course.admin.error.supabaseNotConfigured" } };
  }
  const { data } = await supabase.auth.getUser();
  const user = data.user;
  if (!user?.email) {
    return { ok: false, error: { key: "course.admin.error.signinRequired" } };
  }
  const role = await getRole(supabase, user);
  if (!isAdmin(role)) {
    return { ok: false, error: { key: "course.admin.error.cannotPublish" } };
  }
  const admin = serviceClient();
  if (!admin) {
    return { ok: false, error: { key: "course.admin.error.serverUnavailable" } };
  }
  return { ok: true, userId: user.id, role: "admin", superAdmin: isAdmin(role), admin };
}

/**
 * SIG-1113: coach-or-admin gate for draft work. Coaches pass here and are
 * then constrained per-course by canTransition; publish stays admin-only.
 */
async function requireAuthor(): Promise<PublisherGate> {
  const supabase = await createServerSupabase();
  if (!supabase) {
    return { ok: false, error: { key: "course.admin.error.supabaseNotConfigured" } };
  }
  const { data } = await supabase.auth.getUser();
  const user = data.user;
  if (!user?.email) {
    return { ok: false, error: { key: "course.admin.error.signinRequired" } };
  }
  const role = await getRole(supabase, user);
  if (!canAuthorCourses(role)) {
    return { ok: false, error: { key: "course.admin.error.cannotPublish" } };
  }
  const admin = serviceClient();
  if (!admin) {
    return { ok: false, error: { key: "course.admin.error.serverUnavailable" } };
  }
  return { ok: true, userId: user.id, role: role ?? "coach", superAdmin: isAdmin(role), admin };
}

export async function currentUserCanPublish(): Promise<boolean> {
  const supabase = await createServerSupabase();
  if (!supabase) {
    return false;
  }
  const { data } = await supabase.auth.getUser();
  if (!data.user) {
    return false;
  }
  return userCanPublishCourses(supabase, data.user);
}

export async function currentUserIsAdmin(): Promise<boolean> {
  const supabase = await createServerSupabase();
  if (!supabase) {
    return false;
  }
  const { data } = await supabase.auth.getUser();
  if (!data.user) {
    return false;
  }
  return isAdmin(await getRole(supabase, data.user));
}

export async function currentUserCanAuthor(): Promise<boolean> {
  const supabase = await createServerSupabase();
  if (!supabase) {
    return false;
  }
  const { data } = await supabase.auth.getUser();
  if (!data.user) {
    return false;
  }
  return canAuthorCourses(await getRole(supabase, data.user));
}

/** SIG-1114: role for the coach authoring screen (null = signed-out/unknown). */
export async function currentUserRole(): Promise<Role | null> {
  const supabase = await createServerSupabase();
  if (!supabase) {
    return null;
  }
  const { data } = await supabase.auth.getUser();
  if (!data.user) {
    return null;
  }
  return getRole(supabase, data.user);
}

function checkedCourse(input: Course): { course: Course; chapters: CourseChapter[]; positionKeys: string[] } | { error: CourseAdminMessage } {
  // SIG-1363: every rule lives in validateCourseDraft (shared with the editor).
  const validation = validateCourseDraft(input);
  if (!validation.ok) {
    return { error: validation.error };
  }
  const title = input.title.trim();
  // SIG-1353: free launch, always stored as free whatever the form sends. The
  // tier/price invariant itself is enforced by validateCourseDraft.
  let tier: CourseAccessTier = input.accessTier === "paid" || input.accessTier === "premium" ? input.accessTier : "free";
  let rawPrice = typeof input.priceCents === "number" ? input.priceCents : null;
  if (COURSES_FREE_LAUNCH) {
    tier = "free";
    rawPrice = null;
  }
  const authorName = input.authorName?.trim() ?? "";
  const summary = sanitizeCourseHtml(input.summary);
  const coverUrl = courseCoverUrl(input.coverUrl?.trim() ?? "");
  const videoInput = input.videoUrl?.trim() ?? "";
  const slug = (slugify(input.slug.trim()) || slugify(title)).slice(0, 60);
  const positionKeys = new Set<string>();
  const normalized = normalizeChapters(parseChapters(input.chapters), positionKeys);
  if ("error" in normalized) {
    return normalized;
  }
  const chapters = normalized.chapters;
  return {
    course: {
      ...input,
      title,
      slug,
      summary,
      coverUrl: coverUrl ?? undefined,
      videoUrl: videoInput || undefined,
      chapters,
      // SIG-1652: items older than 30 days are purged on every save.
      ...(input.trash ? { trash: purgeTrash(parseTrash(input.trash), new Date()) } : {}),
      builtin: false,
      accessTier: tier,
      priceCents: rawPrice,
      authorName: authorName || undefined,
    },
    chapters,
    positionKeys: [...positionKeys],
  };
}

/**
 * SIG-1686: the first blocking quality issue (no student move / duplicate
 * line) as a server error naming the line, or null when publishable. The
 * screen disables its confirm on the same check; the server re-checks so a
 * direct call cannot slip a blocker through.
 */
function blockingQualityError(
  chapters: readonly CourseChapter[],
  color: CourseColor,
): CourseAdminMessage | null {
  const [first] = blockingQualityIssues(chapters, color);
  if (!first) return null;
  return first.warnings.includes("noStudent")
    ? { key: "course.admin.error.qualityBlockingNoStudent", vars: { line: first.label } }
    : { key: "course.admin.error.qualityBlockingDuplicate", vars: { line: first.label } };
}

/**
 * SIG-1686: chapters + color of a saved course, for the submit/approve gate.
 * Read through the gate's service client (createServiceSupabase in the
 * require* gates above): `chapters` is revoked for session clients
 * (SIG-1120), so only the service role may select it here.
 */
async function readCourseQuality(
  gate: Extract<PublisherGate, { ok: true }>,
  id: string,
): Promise<{ chapters: CourseChapter[]; color: CourseColor } | { error: CourseAdminMessage }> {
  const { data, error } = await gate.admin
    .from("courses")
    .select("chapters, color")
    .eq("id", id)
    .maybeSingle();
  if (error) {
    return { error: { key: databaseError(error) } };
  }
  const row = (data ?? null) as { chapters?: Json | null; color?: string | null } | null;
  return {
    chapters: parseChapters(row?.chapters ?? []),
    color: row?.color && isCourseColor(row.color) ? row.color : "white",
  };
}

/** Reads the row a status-changing write needs (ownership + transition + slug). */
async function readCourseRow(
  admin: ServiceAdmin,
  id: string,
): Promise<{ row: CourseStatusRow | null } | { error: CourseAdminMessage }> {
  const { data, error } = await admin
    .from("courses")
    .select("id, created_by, status, slug, published_at, chapters, color, title, summary, cover_url, review_hash")
    .eq("id", id)
    .maybeSingle();
  if (error) {
    return { error: { key: databaseError(error) } };
  }
  return { row: (data ?? null) as CourseStatusRow | null };
}

async function writeCourse(
  gate: Extract<PublisherGate, { ok: true }>,
  id: string,
  fields: Omit<Database["public"]["Tables"]["courses"]["Insert"], "id" | "created_by">,
  existing: CourseStatusRow | null,
  // SIG-1653: a co-author (membership verified by the caller) writes a course
  // they do not own, so the created_by filter is skipped for them.
  viaCoauthor = false,
): Promise<CourseAdminMessage | null> {
  if (!existing) {
    const { error } = await gate.admin.from("courses").upsert({ ...fields, id, created_by: gate.userId });
    return error ? { key: databaseError(error) } : null;
  }

  // A concurrent archive, status change, or delete must not be undone by
  // a save or publish that read the course before that operation.
  let update = gate.admin.from("courses").update(fields).eq("id", id).eq("status", rowStatus(existing));
  if (!gate.superAdmin && !viaCoauthor) {
    update = update.eq("created_by", gate.userId);
  }
  const { data, error } = await update.select("id");
  if (error) return { key: databaseError(error) };
  return data.length ? null : { key: "course.admin.error.invalid_status_change" };
}

export async function publishCourse(input: Course, mustExist = false): Promise<{ ok: true; course: Course } | { ok: false; error: CourseAdminMessage }> {
  const gate = await requirePublisher();
  if (!gate.ok) {
    return gate;
  }
  const checked = checkedCourse(input);
  if ("error" in checked) {
    return { ok: false, error: checked.error };
  }
  // Point query by slug: the DB unique constraint on slug is the final race
  // arbiter (23505), this read is a fast pre-check, not a full-table scan.
  // The eq filter guarantees every row carries the queried slug, so a row
  // with a different id is a collision; our own id means re-publishing.
  const { data: slugRows, error: slugError } = await gate.admin
    .from("courses")
    .select("id")
    .eq("slug", checked.course.slug);
  if (slugError) {
    return { ok: false, error: { key: databaseError(slugError) } };
  }
  if ((slugRows ?? []).some((row) => row.id !== checked.course.id)) {
    return { ok: false, error: { key: "course.admin.error.addressInUse" } };
  }
  const read = await readCourseRow(gate.admin, checked.course.id);
  if ("error" in read) {
    return { ok: false, error: read.error };
  }
  const existingRow = read.row;
  if (mustExist && !existingRow) {
    return { ok: false, error: { key: "course.admin.error.loadFailed" } };
  }
  const ownership = courseOwnershipError(existingRow, gate.userId, gate.superAdmin);
  if (ownership) {
    return { ok: false, error: ownership };
  }
  // SIG-1113: uniform matrix check — unreachable through the admin-only gate
  // for other roles, but every path to published is gated the same way.
  const from = rowStatus(existingRow);
  const transition = canTransition({
    role: gate.role,
    isOwner: rowOwner(existingRow, gate.userId, gate.superAdmin),
    from,
    to: "published",
  });
  if (!transition.ok) {
    return { ok: false, error: transitionError(transition.reason) };
  }
  // SIG-1686: direct publish is refused on a blocking quality issue.
  const blocking = blockingQualityError(checked.chapters, checked.course.color);
  if (blocking) {
    return { ok: false, error: blocking };
  }
  // SIG-1692: snapshot the previous version before the write overwrites it.
  const republishDiff = previouslyPublished(existingRow)
    ? moveKeyDiff(
        existingRow?.chapters ?? [],
        previousColor(existingRow, checked.course.color),
        checked.chapters,
        checked.course.color,
      )
    : null;
  // chapters are normalizeChapters-validated above; CourseChapter is a
  // Json-compatible shape, so this needs no cast to reach the column type.
  const chaptersJson: Json = checked.chapters;
  // SIG-861: publishing means visible to anon — stamp published_at.
  // SIG-1050: status is the source of truth; write both (the trigger is a
  // backstop for out-of-band writes).
  const publishedAt = new Date().toISOString();
  const error = await writeCourse(gate, checked.course.id, {
    slug: checked.course.slug,
    title: checked.course.title,
    summary: checked.course.summary,
    cover_url: checked.course.coverUrl ?? null,
    video_url: checked.course.videoUrl ?? null,
    color: checked.course.color,
    theme: checked.course.theme,
    chapters: chaptersJson,
    ...(checked.course.trash ? { trash: checked.course.trash as unknown as Json } : {}),
    position_keys: checked.positionKeys,
    updated_at: publishedAt,
    published_at: publishedAt,
    // SIG-1691: direct publish leaves review without a reviewed version.
    review_hash: null,
    status: "published",
    access_tier: checked.course.accessTier,
    price_cents: checked.course.priceCents,
    author_display_name: checked.course.authorName?.trim() || null,
    level: checked.course.level,
    elo_min: checked.course.eloMin ?? null,
    elo_max: checked.course.eloMax ?? null,
    elo_best_min: checked.course.eloBestMin ?? null,
    elo_best_max: checked.course.eloBestMax ?? null,
    author_title: checked.course.authorTitle?.trim() || null,
    author_rating: checked.course.authorRating ?? null,
    author_photo_url: checked.course.authorPhotoUrl?.trim() || null,
    language: checked.course.language,
    duration_minutes: checked.course.durationMinutes ?? null,
  }, existingRow);
  if (error) {
    return { ok: false, error };
  }
  await clearCompletionsIfMovesAdded(gate.admin, checked.course.id, republishDiff);
  await logCourseActivity(gate.admin, checked.course.id, gate.userId, "publish", republishDiff ?? {});
  // Published means public: any content write (including same-slug edits
  // and slug changes, old + new slug) invalidates the public surface.
  revalidateCourse(checked.course.slug, existingRow?.slug ?? undefined);
  return { ok: true, course: { ...checked.course, status: "published" as const, publishedAt } };
}

export async function unpublishCourse(id: string): Promise<{ ok: true } | { ok: false; error: CourseAdminMessage }> {
  if (!isCourseId(id)) {
    return { ok: false, error: { key: "course.admin.error.invalidId" } };
  }
  const gate = await requirePublisher();
  if (!gate.ok) {
    return gate;
  }
  const read = await readCourseRow(gate.admin, id);
  if ("error" in read) {
    return { ok: false, error: read.error };
  }
  const ownership = courseOwnershipError(read.row, gate.userId, gate.superAdmin);
  if (ownership) {
    return { ok: false, error: ownership };
  }
  const from = rowStatus(read.row);
  const transition = canTransition({
    role: gate.role,
    isOwner: rowOwner(read.row, gate.userId, gate.superAdmin),
    from,
    to: "draft",
  });
  if (!transition.ok) {
    return { ok: false, error: transitionError(transition.reason) };
  }
  const { error } = await gate.admin
    .from("courses")
    .update({ status: "draft", published_at: null, review_hash: null, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) {
    return { ok: false, error: { key: databaseError(error) } };
  }
  await logCourseActivity(gate.admin, id, gate.userId, "unpublish");
  if (visibilityChanged(from, "draft") && read.row?.slug) {
    revalidateCourse(read.row.slug);
  }
  return { ok: true };
}

export async function listAdminCourses() {
  const gate = await requirePublisher();
  if (!gate.ok) {
    return gate;
  }
  const courses: Array<{ course: Course; updatedAt: string; students: number; purchases: number }> = [];
  const pageSize = 100;
  for (let offset = 0; ; offset += pageSize) {
    const { data: rows, error } = await gate.admin.from("courses")
      .select(`${COURSE_SELECT_FIELDS}, updated_at`)
      .order("updated_at", { ascending: false })
      .order("id")
      .range(offset, offset + pageSize - 1);
    if (error) {
      return { ok: false as const, error: { key: databaseError(error) } };
    }
    if (rows.length === 0) break;
    const usage = await gate.admin.rpc("admin_course_usage", { p_ids: rows.map((row) => row.id) });
    if (usage.error) {
      return { ok: false as const, error: { key: databaseError(usage.error) } };
    }
    const byId = new Map(usage.data.map((row) => [row.course_id, row]));
    for (const row of rows) {
      const course = toCourse(row);
      const counts = byId.get(row.id);
      if (course && counts) {
        courses.push({ course, updatedAt: row.updated_at, students: counts.students, purchases: counts.purchases });
      }
    }
    if (rows.length < pageSize) break;
  }
  return { ok: true as const, courses };
}

export async function removePublishedCourse(
  id: string,
  title: string,
): Promise<{ ok: true } | { ok: false; error: CourseAdminMessage; usage?: { students: number; purchases: number } }> {
  if (!isCourseId(id)) {
    return { ok: false, error: { key: "course.admin.error.invalidId" } };
  }
  const gate = await requirePublisher();
  if (!gate.ok) {
    return gate;
  }
  const { data, error } = await gate.admin.rpc("admin_delete_unused_course", { p_id: id, p_title: title });
  if (error) {
    return { ok: false, error: { key: databaseError(error) } };
  }
  const result = data[0];
  switch (result?.outcome) {
    case "retained": {
      const usage = { students: result.students, purchases: result.purchases };
      return { ok: false, error: { key: "course.admin.error.deleteRetained", vars: usage }, usage };
    }
    case "title_mismatch":
      return { ok: false, error: { key: "course.admin.error.deleteTitleMismatch" } };
    case "deleted":
      if (result.slug) {
        revalidateCourse(result.slug);
      } else {
        revalidatePath("/courses");
      }
      return { ok: true };
    case "missing":
      return { ok: false, error: { key: "course.admin.error.courseMissing" } };
    default:
      return { ok: false, error: { key: "course.admin.error.loadFailed" } };
  }
}

/**
 * SIG-1113: coach-or-admin draft save. Upserts the validated content with
 * status `draft`; a save on a `rejected` course returns it to `draft`.
 * The review note is never written here, so a rejected course keeps its
 * note for the resubmission context ("clears nothing else").
 */
export async function saveCourseDraft(input: Course, mustExist = false): Promise<{ ok: true; course: Course } | { ok: false; error: CourseAdminMessage }> {
  const gate = await requireAuthor();
  if (!gate.ok) {
    return gate;
  }
  const checked = checkedCourse(input);
  if ("error" in checked) {
    return { ok: false, error: checked.error };
  }
  const { data: slugRows, error: slugError } = await gate.admin
    .from("courses")
    .select("id")
    .eq("slug", checked.course.slug);
  if (slugError) {
    return { ok: false, error: { key: databaseError(slugError) } };
  }
  if ((slugRows ?? []).some((row) => row.id !== checked.course.id)) {
    return { ok: false, error: { key: "course.admin.error.addressInUse" } };
  }
  const read = await readCourseRow(gate.admin, checked.course.id);
  if ("error" in read) {
    return { ok: false, error: read.error };
  }
  const existingRow = read.row;
  if (mustExist && !existingRow) {
    return { ok: false, error: { key: "course.admin.error.loadFailed" } };
  }
  // SIG-1653: a co-author edits the draft like its owner.
  const viaCoauthor = Boolean(
    existingRow && !gate.superAdmin && existingRow.created_by !== gate.userId &&
      (await isCourseCoauthor(gate.admin, existingRow.id, gate.userId)),
  );
  if (!gate.superAdmin && existingRow && existingRow.created_by !== gate.userId && !viaCoauthor) {
    return { ok: false, error: { key: "course.admin.error.not_owner" } };
  }
  const from = rowStatus(existingRow);
  // SIG-1369: an admin save keeps the current status (draft stays draft,
  // published stays published, archived stays archived). Coaches and new
  // courses always land on `draft`, and canTransition still rejects a coach
  // save on anything but draft/rejected.
  const target: CourseStatus = gate.role === "admin" && existingRow ? from : "draft";
  // A new course is born as a draft; an existing one must allow the target.
  if (existingRow) {
    const transition = canTransition({
      role: gate.role,
      isOwner: viaCoauthor || rowOwner(existingRow, gate.userId, gate.superAdmin),
      from,
      to: target,
      // Keeping `rejected` writes no new note; the existing one stays.
      hasNote: target === "rejected",
    });
    if (!transition.ok) {
      return { ok: false, error: transitionError(transition.reason) };
    }
  }
  // SIG-1686: a draft save is never blocked, but a save that keeps a course
  // published puts new content live, so it is gated like a publish.
  if (target === "published") {
    const blocking = blockingQualityError(checked.chapters, checked.course.color);
    if (blocking) {
      return { ok: false, error: blocking };
    }
  }
  // SIG-1692: an admin save that keeps a published course live is a
  // republish — snapshot the previous version before the write.
  const republishDiff = target === "published" && previouslyPublished(existingRow)
    ? moveKeyDiff(
        existingRow?.chapters ?? [],
        previousColor(existingRow, checked.course.color),
        checked.chapters,
        checked.course.color,
      )
    : null;
  const chaptersJson: Json = checked.chapters;
  // checkedCourse already enforced the tier/price invariant, so pass the
  // normalized values straight through (no silent nulling).
  const priceCents = checked.course.priceCents;
  const now = new Date().toISOString();
  const error = await writeCourse(gate, checked.course.id, {
    slug: checked.course.slug,
    title: checked.course.title,
    summary: checked.course.summary,
    cover_url: checked.course.coverUrl ?? null,
    video_url: checked.course.videoUrl ?? null,
    color: checked.course.color,
    theme: checked.course.theme,
    chapters: chaptersJson,
    ...(checked.course.trash ? { trash: checked.course.trash as unknown as Json } : {}),
    position_keys: checked.positionKeys,
    updated_at: now,
    // Omitted for a kept status: a published row keeps its published_at (the
    // courses_sync_published_at trigger fills/clears it on status changes).
    ...(target === "draft" ? { published_at: null } : {}),
    // SIG-1691: a save that keeps a course in_review (admin save) must NOT
    // touch review_hash — approval then refuses until the reviewer reopens
    // the preview (which re-stamps). Any other target leaves review, so
    // the fingerprint is cleared.
    ...(target === "in_review" ? {} : { review_hash: null }),
    status: target,
    access_tier: checked.course.accessTier,
    price_cents: priceCents,
    author_display_name: checked.course.authorName?.trim() || null,
    level: checked.course.level,
    elo_min: checked.course.eloMin ?? null,
    elo_max: checked.course.eloMax ?? null,
    elo_best_min: checked.course.eloBestMin ?? null,
    elo_best_max: checked.course.eloBestMax ?? null,
    author_title: checked.course.authorTitle?.trim() || null,
    author_rating: checked.course.authorRating ?? null,
    author_photo_url: checked.course.authorPhotoUrl?.trim() || null,
    language: checked.course.language,
    duration_minutes: checked.course.durationMinutes ?? null,
  }, existingRow, viaCoauthor);
  if (error) {
    return { ok: false, error };
  }
  await clearCompletionsIfMovesAdded(gate.admin, checked.course.id, republishDiff);
  await logCourseActivity(gate.admin, checked.course.id, gate.userId, "save_draft", {
    status: target,
    ...(republishDiff ?? {}),
  });
  // Content edits on a published course go live: revalidate like a republish.
  // A save that keeps a non-public status never changes public visibility.
  if (target === "published") {
    revalidateCourse(checked.course.slug, existingRow?.slug ?? undefined);
  }
  return {
    ok: true,
    course: {
      ...checked.course,
      status: target,
      priceCents,
      publishedAt: target === "draft" ? null : (checked.course.publishedAt ?? null),
    },
  };
}

/** SIG-1113: coach-or-admin submission for review (`draft|rejected → in_review`). */
export async function submitCourseForReview(id: string): Promise<{ ok: true } | { ok: false; error: CourseAdminMessage }> {
  if (!isCourseId(id)) {
    return { ok: false, error: { key: "course.admin.error.invalidId" } };
  }
  const gate = await requireAuthor();
  if (!gate.ok) {
    return gate;
  }
  const read = await readCourseRow(gate.admin, id);
  if ("error" in read) {
    return { ok: false, error: read.error };
  }
  if (!read.row) {
    return { ok: false, error: { key: "course.admin.error.publishFailed" } };
  }
  // SIG-1653: co-authors submit for review like the owner.
  const viaCoauthor = !gate.superAdmin && read.row.created_by !== gate.userId &&
    (await isCourseCoauthor(gate.admin, id, gate.userId));
  if (!gate.superAdmin && read.row.created_by !== gate.userId && !viaCoauthor) {
    return { ok: false, error: { key: "course.admin.error.not_owner" } };
  }
  const from = rowStatus(read.row);
  const transition = canTransition({
    role: gate.role,
    isOwner: viaCoauthor || rowOwner(read.row, gate.userId, gate.superAdmin),
    from,
    to: "in_review",
  });
  if (!transition.ok) {
    return { ok: false, error: transitionError(transition.reason) };
  }
  // SIG-1686: submission is refused on a blocking quality issue in the
  // saved row (the screen shows the same checklist before confirming).
  const quality = await readCourseQuality(gate, id);
  if ("error" in quality) {
    return { ok: false, error: quality.error };
  }
  const blocking = blockingQualityError(quality.chapters, quality.color);
  if (blocking) {
    return { ok: false, error: blocking };
  }
  // SIG-1691: fingerprint the exact content leaving for review, in the same
  // update that flips the status. Approval later publishes only this version.
  const reviewHash = courseContentHash({
    title: read.row.title,
    summary: read.row.summary,
    coverUrl: read.row.cover_url,
    color: quality.color,
    chapters: quality.chapters,
  });
  const { error } = await gate.admin
    .from("courses")
    .update({ status: "in_review", review_hash: reviewHash, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) {
    return { ok: false, error: { key: databaseError(error) } };
  }
  await logCourseActivity(gate.admin, id, gate.userId, "submit");
  return { ok: true };
}

/**
 * SIG-1113: admin approval — any status becomes `published`.
 * SIG-1691: approving a course in review publishes exactly the version the
 * reviewer saw: `reviewHash` (from the queue row) must match both the stored
 * fingerprint and a fresh hash of the current content. Courses in any other
 * status keep the pre-SIG-1691 behaviour (no hash), so direct publishing and
 * idempotent re-approval are unchanged.
 */
export async function approveCourse(
  id: string,
  reviewHash?: string | null,
): Promise<{ ok: true } | { ok: false; error: CourseAdminMessage }> {
  if (!isCourseId(id)) {
    return { ok: false, error: { key: "course.admin.error.invalidId" } };
  }
  const gate = await requirePublisher();
  if (!gate.ok) {
    return gate;
  }
  const read = await readCourseRow(gate.admin, id);
  if ("error" in read) {
    return { ok: false, error: read.error };
  }
  if (!read.row) {
    return { ok: false, error: { key: "course.admin.error.publishFailed" } };
  }
  const from = rowStatus(read.row);
  const transition = canTransition({
    role: gate.role,
    isOwner: rowOwner(read.row, gate.userId, gate.superAdmin),
    from,
    to: "published",
  });
  if (!transition.ok) {
    return { ok: false, error: transitionError(transition.reason) };
  }
  // SIG-1686: approval publishes too — an admin edit after submission may
  // have introduced a blocking issue since the submit gate ran.
  const quality = await readCourseQuality(gate, id);
  if ("error" in quality) {
    return { ok: false, error: quality.error };
  }
  const blocking = blockingQualityError(quality.chapters, quality.color);
  if (blocking) {
    return { ok: false, error: blocking };
  }
  // SIG-1691: the reviewed-version check (after the quality gate, so its
  // precedence is unchanged). A missing hash, a stale queue tab (hash no
  // longer the stored one), or content edited since submission (stored
  // hash no longer the current content) all refuse the same way — the
  // recovery is reopening the preview, which re-stamps the fingerprint.
  const changedAfterReview = (): CourseAdminMessage => ({ key: "course.admin.error.changedAfterReview" });
  if (from === "in_review") {
    const storedHash = read.row.review_hash ?? null;
    if (!reviewHash || !storedHash || reviewHash !== storedHash) {
      return { ok: false, error: changedAfterReview() };
    }
    const currentHash = courseContentHash({
      title: read.row.title,
      summary: read.row.summary,
      coverUrl: read.row.cover_url,
      color: quality.color,
      chapters: quality.chapters,
    });
    if (currentHash !== reviewHash) {
      return { ok: false, error: changedAfterReview() };
    }
  }
  // SIG-1692: approval of a course that had been published before records
  // the move-key diff in the log (approval itself changes no chapters, so
  // added stays 0 and no completion is cleared here — content edits land
  // through publishCourse/saveCourseDraft, which snapshot the old row).
  const republishDiff = previouslyPublished(read.row)
    ? moveKeyDiff(
        read.row.chapters ?? [],
        previousColor(read.row, quality.color),
        quality.chapters,
        quality.color,
      )
    : null;
  const now = new Date().toISOString();
  if (from === "in_review") {
    // SIG-1691: compare-and-swap on the reviewed fingerprint — if the row
    // was re-stamped/decided between the check above and this write, zero
    // rows match and the approval is refused as changed.
    const { data, error } = await gate.admin
      .from("courses")
      .update({ status: "published", published_at: now, review_note: null, review_hash: null, updated_at: now })
      .eq("id", id)
      .eq("review_hash", reviewHash!)
      .select("id");
    if (error) {
      return { ok: false, error: { key: databaseError(error) } };
    }
    if (!data?.length) {
      return { ok: false, error: changedAfterReview() };
    }
  } else {
    // Guard on the status this check read: a submit landing in between
    // (now in_review with a fresh fingerprint) must not be published unseen.
    const { data, error } = await gate.admin
      .from("courses")
      .update({ status: "published", published_at: now, review_note: null, review_hash: null, updated_at: now })
      .eq("id", id)
      .eq("status", from)
      .select("id");
    if (error) {
      return { ok: false, error: { key: databaseError(error) } };
    }
    if (!data?.length) {
      return { ok: false, error: changedAfterReview() };
    }
  }
  await clearCompletionsIfMovesAdded(gate.admin, id, republishDiff);
  await logCourseActivity(gate.admin, id, gate.userId, "approve", republishDiff ?? {});
  if (visibilityChanged(from, "published") && read.row.slug) {
    revalidateCourse(read.row.slug);
  }
  return { ok: true };
}

/**
 * SIG-1113: admin rejection — sets `rejected` with a 3–500 character note.
 * Revalidates exactly when the course was public.
 */
export async function rejectCourse(id: string, note: string): Promise<{ ok: true } | { ok: false; error: CourseAdminMessage }> {
  if (!isCourseId(id)) {
    return { ok: false, error: { key: "course.admin.error.invalidId" } };
  }
  const trimmed = note.trim();
  if (trimmed.length < 3 || trimmed.length > 500) {
    return { ok: false, error: { key: "course.admin.error.note_required" } };
  }
  const gate = await requirePublisher();
  if (!gate.ok) {
    return gate;
  }
  const read = await readCourseRow(gate.admin, id);
  if ("error" in read) {
    return { ok: false, error: read.error };
  }
  if (!read.row) {
    return { ok: false, error: { key: "course.admin.error.publishFailed" } };
  }
  const from = rowStatus(read.row);
  const transition = canTransition({
    role: gate.role,
    isOwner: rowOwner(read.row, gate.userId, gate.superAdmin),
    from,
    to: "rejected",
    hasNote: true,
  });
  if (!transition.ok) {
    return { ok: false, error: transitionError(transition.reason) };
  }
  const { error } = await gate.admin
    .from("courses")
    .update({ status: "rejected", review_note: trimmed, review_hash: null, published_at: null, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) {
    return { ok: false, error: { key: databaseError(error) } };
  }
  await logCourseActivity(gate.admin, id, gate.userId, "reject", { note: trimmed });
  if (visibilityChanged(from, "rejected") && read.row.slug) {
    revalidateCourse(read.row.slug);
  }
  return { ok: true };
}

/** SIG-1113: admin archival — leaves `published` visibility, always revalidates. */
export async function archiveCourse(id: string): Promise<{ ok: true } | { ok: false; error: CourseAdminMessage }> {
  if (!isCourseId(id)) {
    return { ok: false, error: { key: "course.admin.error.invalidId" } };
  }
  const gate = await requirePublisher();
  if (!gate.ok) {
    return gate;
  }
  const read = await readCourseRow(gate.admin, id);
  if ("error" in read) {
    return { ok: false, error: read.error };
  }
  if (!read.row) {
    return { ok: false, error: { key: "course.admin.error.publishFailed" } };
  }
  const from = rowStatus(read.row);
  const transition = canTransition({
    role: gate.role,
    isOwner: rowOwner(read.row, gate.userId, gate.superAdmin),
    from,
    to: "archived",
  });
  if (!transition.ok) {
    return { ok: false, error: transitionError(transition.reason) };
  }
  const { data, error } = await gate.admin
    .from("courses")
    .update({ status: "archived", review_hash: null, published_at: null, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("status", from)
    .select("id");
  if (error) {
    return { ok: false, error: { key: databaseError(error) } };
  }
  if (!data.length) {
    return { ok: false, error: { key: "course.admin.error.invalid_status_change" } };
  }
  await logCourseActivity(gate.admin, id, gate.userId, "archive");
  if (read.row.slug) {
    revalidateCourse(read.row.slug);
  } else {
    revalidatePath("/courses");
  }
  return { ok: true };
}
