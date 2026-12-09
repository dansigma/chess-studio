import { isTrainable } from "./variation-types";
import { readCourseLanguage, readCourseLevel, readNullableInt } from "./catalog-fields";
import { createBrowserSupabase } from "@/src/lib/supabase/client";
import {
  COURSE_PROGRESS_KEY,
  COURSE_MOVE_PROGRESS_KEY,
  CUSTOM_COURSES_KEY,
  isCourseProgressOwnedBy,
  readJsonCache,
  readRawCache,
  removeRawCache,
  writeCourseProgressOwner,
  writeRawCache,
} from "../lib/local-cache";
import { COURSE_SELECT_FIELDS, MISSING_SCHEMA_NOTICE, isCourseAccessTier, isCourseColor, isCourseId, isCourseStatus, isCourseTheme, isMissingSchemaError, parseChapters, toCourse } from "./catalog";
import { recordCompletion, shouldRecordCompletion } from "./enrollment";
import { stripSourceHeadersFromChapters } from "./pgn-headers";
import { recordStudyEvents, studyEventRows } from "./study-events";
import { dropOrphanLegacyProgress, mergeProgress } from "./progress";
import { exclusiveMoveKeys, mergeCourseMoves, prepareCourseMoves, projectMoveProgress, scheduleCourseMove, type CourseMoveData, type MoveResult } from "./move-progress";
import { addActivityDay } from "./community/streak.ts";
import { notifyCourseProgress, readLocalCourseMoves, syncCourseMoves, uploadCourseMoves, writeLocalCourseMoves, type CourseMoves } from "./move-store";
import { watchedPatch } from "./video-progress";
import type { Course, CourseChapter } from "./types";
import type { VariationProgress } from "./types";
import type { Role } from "@/src/lib/auth/roles";

export { courseSlugError, slugify } from "./catalog";

let progressCache: Record<string, VariationProgress> = {};
let courseMoves: CourseMoves = {};
let progressWrites = Promise.resolve();
let generation = 0;
let accountUserId: string | null = null;
let progressOnAccount = false;

export function resetCourseProgressState(): void {
  progressCache = {};
  courseMoves = {};
  generation += 1;
  accountUserId = null;
  progressOnAccount = false;
}

function readJson<T>(key: string, fallback: T): T {
  return readJsonCache<T>(key, fallback);
}

function writeLocalProgress(progress: Record<string, VariationProgress>): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    writeRawCache(COURSE_PROGRESS_KEY, JSON.stringify(progress));
    notifyCourseProgress();
  } catch {
    // The account copy is the one that has to succeed.
  }
}

export function readLocalCustomCourses(): Course[] {
  const value = readJson<unknown>(CUSTOM_COURSES_KEY, []);
  if (!Array.isArray(value)) {
    return [];
  }
  const courses: Course[] = [];
  for (const item of value) {
    const course = toLocalDraftCourse(item);
    if (course) {
      courses.push(course);
    }
  }
  return courses;
}

/**
 * SIG-893: field-level validation for browser-local drafts. Lenient where
 * `importLocalDraft`/`save` regenerate (slug/title/summary/chapters), strict
 * where no safe default is knowable at read time (id/theme/color).
 */
export function toLocalDraftCourse(value: unknown): Course | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const row = value as Record<string, unknown>;
  const id = row.id;
  if (typeof id !== "string" || !isCourseId(id)) {
    return null;
  }
  const theme = row.theme;
  if (typeof theme !== "string" || !isCourseTheme(theme)) {
    return null;
  }
  const color = row.color;
  if (typeof color !== "string" || !isCourseColor(color)) {
    return null;
  }
  const slug = typeof row.slug === "string" ? row.slug : "";
  const title = typeof row.title === "string" ? row.title : "";
  const summary = typeof row.summary === "string" ? row.summary : "";
  const chapters: CourseChapter[] = parseChapters(row.chapters);
  const course: Course = {
    id,
    slug,
    title,
    summary,
    theme,
    color,
    chapters,
    status: "draft",
    accessTier: "free",
    priceCents: null,
    // SIG-1349: fail-open, like the database read (beginner / pt-br / empty).
    level: readCourseLevel(row.level),
    eloMin: null,
    eloMax: null,
    language: readCourseLanguage(row.language),
    durationMinutes: readNullableInt(row.durationMinutes),
  };
  const eloMin = readNullableInt(row.eloMin);
  const eloMax = readNullableInt(row.eloMax);
  if (eloMin !== null && eloMax !== null) {
    course.eloMin = eloMin;
    course.eloMax = eloMax;
  }
  if (typeof row.coverUrl === "string") {
    course.coverUrl = row.coverUrl;
  }
  if (typeof row.videoUrl === "string") {
    course.videoUrl = row.videoUrl;
  }
  if (typeof row.builtin === "boolean") {
    course.builtin = row.builtin;
  }
  if (typeof row.publishedAt === "string" || row.publishedAt === null) {
    course.publishedAt = row.publishedAt;
  } else {
    // Browser-local drafts predate the SIG-861 published_at lifecycle and
    // carry no publishedAt key; `isPublishedCourse` treats undefined as
    // published (anon-invisible rows never reach this store), so default
    // an explicit null (= draft) to keep the admin copy honest.
    course.publishedAt = null;
  }
  // SIG-1050: rows predating the status/tier columns carry none of these
  // keys; default them (draft/free) and validate present values.
  course.status = typeof row.status === "string" && isCourseStatus(row.status) ? row.status : "draft";
  course.accessTier = typeof row.accessTier === "string" && isCourseAccessTier(row.accessTier) ? row.accessTier : "free";
  course.priceCents = typeof row.priceCents === "number" && Number.isInteger(row.priceCents) && row.priceCents > 0 ? row.priceCents : null;
  if (typeof row.authorName === "string") {
    course.authorName = row.authorName;
  }
  if (typeof row.reviewNote === "string" || row.reviewNote === null) {
    course.reviewNote = row.reviewNote;
  }
  for (const field of ["eloBestMin", "eloBestMax", "authorRating"] as const) {
    const value = readNullableInt(row[field]);
    if (value !== null || row[field] === null) course[field] = value;
  }
  if (typeof row.authorTitle === "string") course.authorTitle = row.authorTitle;
  if (typeof row.authorPhotoUrl === "string") course.authorPhotoUrl = row.authorPhotoUrl;
  return course;
}

export function removeLocalCustomDraft(id: string): boolean {
  if (typeof window === "undefined") {
    return true;
  }
  const remaining = readLocalCustomCourses().filter((course) => course.id !== id);
  if (remaining.length === 0) {
    removeRawCache(CUSTOM_COURSES_KEY);
    return readRawCache(CUSTOM_COURSES_KEY) === null;
  }
  try {
    writeRawCache(CUSTOM_COURSES_KEY, JSON.stringify(remaining));
  } catch {
    return false;
  }
  // writeRawCache swallows storage errors by design, so verify by reading
  // back rather than trusting the call.
  const stored = readLocalCustomCourses();
  return stored.length === remaining.length && stored.every((course) => course.id !== id);
}

export function clearLocalCustomCourses(): void {
  if (typeof window === "undefined") {
    return;
  }
  removeRawCache(CUSTOM_COURSES_KEY);
}

export function progressSource(): "account" | "browser" {
  return progressOnAccount ? "account" : "browser";
}

export function loadCourseMoves(): CourseMoves {
  return courseMoves;
}

export function loadProgress(course?: Course): Record<string, VariationProgress> {
  if (course) {
    return projectMoveProgress(progressCache, prepareCourseMoves(course, progressCache, courseMoves[course.id]), course.id);
  }
  return progressCache;
}

export async function fetchPublishedCourses(): Promise<{ courses: Course[]; error: string | null }> {
  const supabase = createBrowserSupabase();
  if (!supabase) {
    return { courses: [], error: null };
  }
  // SIG-861: no published_at filter here. RLS scopes visibility:
  // anon sees published_at-not-null rows only, while an authenticated
  // publisher also sees their own drafts via courses_select_own_drafts.
  // The admin list needs both so an unpublished course stays editable.
  const { data, error } = await supabase
    .from("courses")
    .select(COURSE_SELECT_FIELDS)
    .order("updated_at", { ascending: false });
  if (error) {
    const missing = isMissingSchemaError(error);
    return {
      courses: [],
      error: missing ? MISSING_SCHEMA_NOTICE : "Published courses could not be loaded.",
    };
  }
  const courses: Course[] = [];
  for (const row of data ?? []) {
    const course = toCourse(row);
    if (course) {
      courses.push(course);
    }
  }
  return { courses, error: null };
}

/**
 * SIG-1114: author-scoped list for the coach authoring screen. The explicit
 * `created_by` filter keeps coaches on their own courses even when RLS also
 * allows them to read other authors’ published courses.
 * Everyone else gets an empty list (the page gate already blocks them).
 *
 * SIG-1119: editable chapters come from course_content (the gated table),
 * never from courses.chapters — the owner's rows pass their own read policy
 * through the user's session. When course_content has no row (fresh schema
 * without the gate migration), fall back to the outline so editing still
 * opens with chapter titles.
 */
export async function fetchAuthorCourses(input: {
  userId: string | null;
  role: Role | null;
}): Promise<{ courses: Course[]; error: string | null }> {
  const supabase = createBrowserSupabase();
  if (!supabase) {
    return { courses: [], error: null };
  }
  if (input.role !== "coach" || !input.userId) {
    return { courses: [], error: null };
  }
  const query = supabase.from("courses").select(COURSE_SELECT_FIELDS).order("updated_at", { ascending: false });
  // SIG-1653: courses the coach was added to as a co-author (own membership
  // rows are readable under RLS) are listed next to the ones they own.
  const { data: memberships } = await supabase
    .from("course_members")
    .select("course_id")
    .eq("user_id", input.userId)
    .eq("role", "coauthor");
  const coauthored = (memberships ?? []).map((row) => row.course_id).filter((id) => isCourseId(id));
  const { data, error } = await (coauthored.length
    ? query.or(`created_by.eq.${input.userId},id.in.(${coauthored.join(",")})`)
    : query.eq("created_by", input.userId));
  if (error) {
    const missing = isMissingSchemaError(error);
    return {
      courses: [],
      error: missing ? MISSING_SCHEMA_NOTICE : "Published courses could not be loaded.",
    };
  }
  const courses: Course[] = [];
  for (const row of data ?? []) {
    const course = withEditableChapters(await attachEditableChapters(supabase, toCourse(row)));
    if (course) {
      courses.push(course);
    }
  }
  return { courses, error: null };
}

/** Editable course from the gated content row: full chapters, contentLoaded. */
type EditableContentRow = { chapters?: unknown };

async function attachEditableChapters(
  supabase: NonNullable<ReturnType<typeof createBrowserSupabase>>,
  course: Course | null,
): Promise<EditableContentRow & { course: Course | null }> {
  if (!course || course.builtin) {
    return { course };
  }
  // The browser client cannot generically express new tables: course_content
  // landed with the gate migration and may be absent from generated types.
  const { data, error } = await (supabase as unknown as {
    from: (table: string) => {
      select: (cols: string) => { eq: (col: string, v: string) => { maybeSingle: () => Promise<{ data: unknown; error: unknown }> } };
    };
  })
    .from("course_content")
    .select("chapters")
    .eq("course_id", course.id)
    .maybeSingle();
  if (error || !data || typeof data !== "object" || !("chapters" in data)) {
    // No gated row (own draft created before the backfill, or the gate
    // migration not applied yet): keep the outline chapters.
    return { course };
  }
  return { course, chapters: (data as { chapters: unknown }).chapters };
}

function withEditableChapters(attached: { course: Course | null; chapters?: unknown }): Course | null {
  const { course, chapters } = attached;
  if (!course) {
    return null;
  }
  if (chapters === undefined) {
    return course;
  }
  return { ...course, chapters: parseChapters(chapters), contentLoaded: true };
}

/**
 * Parse the gated course_content row for one course (lesson content).
 * SIG-1717: this is the PUBLIC lesson parser (useCourseContent,
 * loadFreeCourseContent), so source PGN headers are stripped here — a
 * course published before header stripping stops exposing e.g. a third
 * party [Site ...] to students immediately, with no database rewrite.
 * Author reads (parseChapters via attachEditableChapters, admin preview)
 * keep the original PGNs.
 */
export function parseContentChapters(value: unknown): CourseChapter[] {
  return stripSourceHeadersFromChapters(parseChapters(value));
}

export async function hydrateProgress(userId: string | null): Promise<Record<string, VariationProgress>> {
  const stored = readJson<Record<string, VariationProgress>>(COURSE_PROGRESS_KEY, {});
  // SIG-886: a hydrate racing ahead of the account-change purge must not
  // merge another user's local rows into this account. Unmarked data is
  // the anonymous trial (or legacy) and stays mergeable; marked foreign
  // data is dropped on sight so no later hydrate can adopt it.
  const owned = isCourseProgressOwnedBy(userId);
  // SIG-1680: drop orphan legacy entries (no courseId — the removed built-in
  // demo course) up front, so they are neither kept in the cache nor merged
  // into `toUpload` and sent back to the account on sign-in. A later
  // `writeLocalProgress` then removes them from the browser copy for good.
  const local = owned ? dropOrphanLegacyProgress(stored) : {};
  if (accountUserId !== userId) {
    generation += 1;
    progressCache = local;
  }
  const hydrationGeneration = generation;
  accountUserId = userId;
  courseMoves = owned ? readLocalCourseMoves() : {};
  progressOnAccount = false;
  if (!owned) {
    removeRawCache(COURSE_PROGRESS_KEY);
    removeRawCache(COURSE_MOVE_PROGRESS_KEY);
    writeCourseProgressOwner(null);
  }
  if (!userId) {
    progressCache = local;
    // SIG-1680: signed out, no later merge rewrites the browser copy, so
    // drop the orphans from storage right away.
    if (owned && Object.keys(local).length !== Object.keys(stored).length) {
      writeLocalProgress(local);
    }
    return loadProgress();
  }
  const supabase = createBrowserSupabase();
  if (!supabase) {
    progressCache = local;
    if (owned) {
      writeCourseProgressOwner(userId);
    }
    return loadProgress();
  }
  await progressWrites;
  if (generation !== hydrationGeneration) {
    return {};
  }
  const movesAtSync = courseMoves;
  const [{ data, error }, moveSync] = await Promise.all([
    supabase.from("course_progress")
      .select("variation_id, step, learned, course_id, review_level, review_due_at, last_reviewed_at, updated_at")
      .eq("user_id", userId),
    syncCourseMoves(supabase, userId, movesAtSync),
  ]);
  if (generation !== hydrationGeneration) {
    return {};
  }
  const syncedMoves = { ...moveSync.courses };
  for (const [id, entry] of Object.entries(courseMoves)) {
    if (entry !== movesAtSync[id]) syncedMoves[id] = mergeCourseMoves(syncedMoves[id], entry);
  }
  courseMoves = syncedMoves;
  writeLocalCourseMoves(courseMoves);
  writeCourseProgressOwner(userId);
  if (error) {
    progressCache = local;
    return loadProgress();
  }
  const remote: Record<string, VariationProgress> = {};
  for (const row of data ?? []) {
    remote[row.variation_id] = {
      step: row.step,
      learned: row.learned,
      ...(row.course_id ? { courseId: row.course_id } : {}),
      reviewLevel: row.review_level,
      reviewDueAt: row.review_due_at,
      lastReviewedAt: row.last_reviewed_at,
      updatedAt: row.updated_at,
    };
  }
  // SIG-1680: remote orphans (rows with a null course_id) are dropped too,
  // so they never reach the merged result written back to the local cache.
  // Nothing is deleted in the database from the client.
  const { merged, toUpload } = mergeProgress(local, dropOrphanLegacyProgress(remote));
  const ids = Object.keys(toUpload);
  let uploadFailed = false;
  if (ids.length > 0) {
    const { error: uploadError } = await supabase.from("course_progress").upsert(
      ids.map((variationId) => ({
        user_id: userId,
        variation_id: variationId,
        step: toUpload[variationId].step,
        learned: toUpload[variationId].learned,
        ...(toUpload[variationId].courseId && isCourseId(toUpload[variationId].courseId) ? { course_id: toUpload[variationId].courseId } : {}),
        ...reviewColumns(toUpload[variationId]),
        updated_at: new Date().toISOString(),
      })),
    );
    uploadFailed = Boolean(uploadError);
  }
  if (generation !== hydrationGeneration) {
    return {};
  }
  progressCache = merged;
  // A failed move upload keeps the local snapshot; the next sync retries it.
  progressOnAccount = !uploadFailed;
  writeLocalProgress(merged);
  writeCourseProgressOwner(userId);
  return loadProgress();
}

function persistLocalProgress(): void {
  writeLocalProgress(progressCache);
  writeLocalCourseMoves(courseMoves);
  writeCourseProgressOwner(accountUserId);
}

/**
 * Stable fallback code (never English): the caller maps it through
 * `course.lesson.browserOnlyFallback`. A display string here would bypass the
 * locale tables — LessonView renders this return value as the lesson notice.
 */
export const PROGRESS_BROWSER_ONLY = "browser-only" as const;

/** Review columns to upsert; undefined fields are omitted so they never clobber stored values. */
export function reviewColumns(progress: VariationProgress) {
  return {
    ...(progress.reviewLevel !== undefined ? { review_level: progress.reviewLevel } : {}),
    ...(progress.reviewDueAt !== undefined ? { review_due_at: progress.reviewDueAt } : {}),
    ...(progress.lastReviewedAt !== undefined ? { last_reviewed_at: progress.lastReviewedAt } : {}),
  };
}

/** The course_progress upsert row; course_id only for DB courses (built-ins have no row to reference). */
export function progressRow(userId: string, variationId: string, progress: VariationProgress, course?: Course) {
  return {
    user_id: userId,
    variation_id: variationId,
    step: progress.step,
    learned: progress.learned,
    ...reviewColumns(progress),
    ...(course ? { course_id: course.builtin ? null : course.id } : {}),
    updated_at: new Date().toISOString(),
  };
}

export function persistCourseMoveIndex(course: Course): void {
  const previous = courseMoves[course.id];
  const data = prepareCourseMoves(course, progressCache, previous);
  if (Object.keys(data.lines).length === 0 || JSON.stringify(data) === JSON.stringify(previous)) {
    return;
  }
  persistMoveData(course.id, data, data);
}

export function setCourseLinePaused(course: Course, variationId: string, paused: boolean): Promise<string | null> {
  const variation = findVariation(course, variationId)?.variation;
  if (!variation || !isTrainable(variation)) return Promise.resolve(null);
  const previous = courseMoves[course.id];
  const lastChange = previous?.linePauses?.[variationId]?.changedAt;
  const changedAt = new Date(Math.max(Date.now(), lastChange ? Date.parse(lastChange) + 1 : 0)).toISOString();
  const patch: CourseMoveData = { lines: {}, moves: {}, linePauses: { [variationId]: { paused, changedAt } } };
  return persistMoveData(course.id, mergeCourseMoves(previous, patch), patch);
}

/** SIG-1641: pause or resume several lines (a whole chapter) in one write. */
export function setCourseLinesPaused(course: Course, variationIds: readonly string[], paused: boolean): Promise<string | null> {
  const ids = variationIds.filter((id) => {
    const variation = findVariation(course, id)?.variation;
    return variation && isTrainable(variation);
  });
  if (ids.length === 0) return Promise.resolve(null);
  const previous = courseMoves[course.id];
  const linePauses: NonNullable<CourseMoveData["linePauses"]> = {};
  for (const id of ids) {
    const lastChange = previous?.linePauses?.[id]?.changedAt;
    const changedAt = new Date(Math.max(Date.now(), lastChange ? Date.parse(lastChange) + 1 : 0)).toISOString();
    linePauses[id] = { paused, changedAt };
  }
  const patch: CourseMoveData = { lines: {}, moves: {}, linePauses };
  return persistMoveData(course.id, mergeCourseMoves(previous, patch), patch);
}

/**
 * SIG-1641: reset the progress of some lines. Line entries go back to "not
 * started"; move schedules are cleared only for moves no other line of the
 * course uses (`exclusiveMoveKeys`), recorded as reset marks so a sync cannot
 * bring them back. Pause state and video progress are untouched.
 */
export function resetCourseLines(course: Course, variationIds: readonly string[]): Promise<string | null> {
  const ids = variationIds.filter((id) => {
    const variation = findVariation(course, id)?.variation;
    return variation && isTrainable(variation);
  });
  if (ids.length === 0) return Promise.resolve(null);
  const now = new Date();
  const stamp = now.toISOString();
  const previous = courseMoves[course.id];
  const index = prepareCourseMoves(course, progressCache, previous).lines;
  const keys = exclusiveMoveKeys(index, ids);
  const resets: Record<string, string> = {};
  for (const key of keys) {
    const last = previous?.resets?.[key];
    resets[key] = last && Date.parse(last) >= now.getTime() ? new Date(Date.parse(last) + 1).toISOString() : stamp;
  }
  const patch: CourseMoveData = { lines: {}, moves: {}, resets };
  const cleared = { ...progressCache };
  for (const id of ids) {
    const entry = cleared[id];
    if (entry && entry.courseId && entry.courseId !== course.id) continue;
    cleared[id] = { step: 0, learned: false, ...(course.builtin ? {} : { courseId: course.id }), reviewLevel: 0, reviewDueAt: null, lastReviewedAt: null, updatedAt: stamp };
  }
  progressCache = cleared;
  const merged = mergeCourseMoves(previous ?? { lines: index, moves: {} }, patch);
  const result = persistMoveData(course.id, { ...merged, lines: { ...index, ...merged.lines } }, patch);
  const userId = accountUserId;
  const supabase = userId ? createBrowserSupabase() : null;
  if (!userId || !supabase) return result;
  const saveGeneration = generation;
  const rows = ids.map((id) => progressRow(userId, id, cleared[id], course));
  const write = progressWrites.then(async () => {
    if (generation !== saveGeneration) return PROGRESS_BROWSER_ONLY;
    const { error } = await supabase.from("course_progress").upsert(rows);
    return error ? PROGRESS_BROWSER_ONLY : null;
  }).catch(() => PROGRESS_BROWSER_ONLY);
  progressWrites = write.then(() => {});
  return Promise.all([result, write]).then(([a, b]) => a ?? b);
}

/** SIG-1642: remember how much of a video a signed-in student watched (highest percent wins). */
export function saveVideoWatched(course: Pick<Course, "id">, videoId: string, percent: number): Promise<string | null> {
  if (!accountUserId) return Promise.resolve(null);
  const previous = courseMoves[course.id];
  const videoWatched = watchedPatch(previous?.videoWatched, videoId, percent, new Date());
  if (!videoWatched) return Promise.resolve(null);
  const patch: CourseMoveData = { lines: {}, moves: {}, videoWatched };
  return persistMoveData(course.id, mergeCourseMoves(previous ?? { lines: {}, moves: {} }, patch), patch);
}

function persistMoveData(courseId: string, data: CourseMoveData, upload: CourseMoveData): Promise<string | null> {
  courseMoves = { ...courseMoves, [courseId]: data };
  persistLocalProgress();
  const userId = accountUserId;
  const saveGeneration = generation;
  if (!userId) return Promise.resolve(null);
  const supabase = createBrowserSupabase();
  if (!supabase) return Promise.resolve(PROGRESS_BROWSER_ONLY);

  const write = progressWrites.then(async () => {
    if (generation !== saveGeneration) return PROGRESS_BROWSER_ONLY;
    const saved = await uploadCourseMoves(supabase, userId, courseId, upload);
    if (!saved || generation !== saveGeneration) return PROGRESS_BROWSER_ONLY;
    courseMoves = { ...courseMoves, [courseId]: mergeCourseMoves(saved, courseMoves[courseId]) };
    persistLocalProgress();
    return null;
  }).catch(() => PROGRESS_BROWSER_ONLY);
  progressWrites = write.then(() => {});
  return write;
}

export function saveVariationProgress(
  variationId: string,
  progress: VariationProgress,
  course?: Course,
  result?: MoveResult,
): Promise<string | null> {
  const variation = course && findVariation(course, variationId)?.variation;
  if (variation && !isTrainable(variation)) return Promise.resolve(null);
  const now = new Date();
  const entry = progressCache[variationId];
  const previous = entry?.courseId && course && entry.courseId !== course.id ? undefined : entry;
  const next = {
    ...previous,
    ...(!result ? progress : {}),
    step: Math.max(previous?.step ?? 0, progress.step),
    learned: Boolean(previous?.learned || progress.learned),
    ...(course ? { courseId: course.id } : {}),
    updatedAt: now.toISOString(),
  };
  let moveData: CourseMoveData | undefined;
  if (course && result) {
    moveData = prepareCourseMoves(course, progressCache, courseMoves[course.id]);
    for (const [key, mistakes] of Object.entries(result.answers)) {
      moveData.moves[key] = scheduleCourseMove(moveData.moves[key], result.mode, mistakes, now, result.firstTrain?.has(key), key);
    }
    moveData.activityDays = addActivityDay(moveData.activityDays, now);
    courseMoves = { ...courseMoves, [course.id]: moveData };
  }
  progressCache = { ...progressCache, [variationId]: next };
  persistLocalProgress();
  // Reuse the move data just computed instead of parsing the course again.
  const percent = course ? coursePercent(course, projectMoveProgress(progressCache, moveData ?? courseMoves[course.id], course.id)) : 0;
  if (!accountUserId) {
    return Promise.resolve(null);
  }
  const userId = accountUserId;
  const saveGeneration = generation;
  const supabase = createBrowserSupabase();
  if (!supabase) {
    return Promise.resolve(PROGRESS_BROWSER_ONLY);
  }

  // SIG-1687: one append-only study event per answered move, in a single
  // batched insert when signed in on a real (non-builtin) course. Fire-and-
  // forget on purpose: not awaited here and never throws (recordStudyEvents
  // swallows failures), so a failed stats write cannot delay or break the
  // progress save below, nor change its return value.
  if (course && !course.builtin && result) {
    const rows = studyEventRows(userId, course.id, variationId, result.mode, result.answers);
    if (rows.length > 0) {
      void recordStudyEvents(supabase, rows);
    }
  }

  const write = progressWrites.then(async () => {
    if (generation !== saveGeneration) {
      return PROGRESS_BROWSER_ONLY;
    }
    if (course && moveData) {
      const saved = await uploadCourseMoves(supabase, userId, course.id, moveData);
      if (!saved) {
        return PROGRESS_BROWSER_ONLY;
      }
      if (generation !== saveGeneration) {
        return PROGRESS_BROWSER_ONLY;
      }
      courseMoves = { ...courseMoves, [course.id]: mergeCourseMoves(saved, courseMoves[course.id]) };
      persistLocalProgress();
    }
    const { error } = await supabase.from("course_progress").upsert(progressRow(userId, variationId, next, course));
    if (error || generation !== saveGeneration) {
      return PROGRESS_BROWSER_ONLY;
    }
    if (course && !course.builtin && shouldRecordCompletion(percent, false)) {
      void recordCompletion(supabase, userId, course.id);
    }
    return null;
  }).catch(() => PROGRESS_BROWSER_ONLY);
  progressWrites = write.then(() => {});
  return write;
}

export function findVariation(course: Course, variationId: string) {
  for (const chapter of course.chapters) {
    const variation = chapter.variations.find((item) => item.id === variationId);
    if (variation) {
      return { chapter, variation };
    }
  }
  return null;
}

export function courseVariationIds(course: Pick<Course, "chapters">): string[] {
  return course.chapters.flatMap((chapter) => chapter.variations.filter(isTrainable).map((variation) => variation.id));
}

export function coursePercent(course: Course, progress = loadProgress(course)): number {
  const ids = courseVariationIds(course);
  if (ids.length === 0) {
    return 0;
  }
  const learned = ids.filter((id) => progress[id]?.learned).length;
  return learned === ids.length ? 100 : Math.min(99, Math.round((learned / ids.length) * 100));
}
