import { COURSE_MOVE_PROGRESS_KEY, readJsonCache, writeRawCache } from "../lib/local-cache";
import type { createBrowserSupabase } from "../lib/supabase/client";
import { decodeVideoWatched, sameVideoWatched } from "./video-progress";
import { mergeCourseMoves, type CourseMoveData } from "./move-progress";
import { normalizeActivityDays, sameActivityDays } from "./community/streak.ts";

type Client = NonNullable<ReturnType<typeof createBrowserSupabase>>;
export type CourseMoves = Record<string, CourseMoveData>;

/** Fired on `window` whenever the local course progress is written (SIG-1640 header badge). */
export const COURSE_PROGRESS_EVENT = "xd-course-progress";

export function notifyCourseProgress(): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.dispatchEvent(new window.Event(COURSE_PROGRESS_EVENT));
  } catch {
    // A listener-less or stubbed window just skips the notification.
  }
}

function jsonObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function decodeData(data: unknown): CourseMoveData {
  const { lines, moves, linePauses, videoWatched, activityDays, resets } = jsonObject(data);
  const decoded: CourseMoveData = { lines: Object.create(null), moves: Object.create(null) };
  for (const [id, keys] of Object.entries(jsonObject(lines))) {
    if (Array.isArray(keys) && keys.every((key) => typeof key === "string")) {
      decoded.lines[id] = keys;
    }
  }
  for (const [key, record] of Object.entries(jsonObject(moves))) {
    const { reviewLevel, reviewDueAt, lastReviewedAt, mistakeCount } = jsonObject(record);
    if (typeof reviewLevel === "number" && Number.isInteger(reviewLevel) && reviewLevel >= 0 &&
        typeof mistakeCount === "number" && Number.isInteger(mistakeCount) && mistakeCount >= 0 &&
        (reviewDueAt === null || typeof reviewDueAt === "string") &&
        (lastReviewedAt === null || typeof lastReviewedAt === "string")) {
      decoded.moves[key] = { reviewLevel, reviewDueAt, lastReviewedAt, mistakeCount };
    }
  }
  for (const [id, record] of Object.entries(jsonObject(linePauses))) {
    const { paused, changedAt } = jsonObject(record);
    if (typeof paused === "boolean" && typeof changedAt === "string" && Number.isFinite(Date.parse(changedAt))) {
      decoded.linePauses ??= Object.create(null) as NonNullable<CourseMoveData["linePauses"]>;
      decoded.linePauses[id] = { paused, changedAt: new Date(changedAt).toISOString() };
    }
  }
  for (const [key, at] of Object.entries(jsonObject(resets))) {
    if (typeof at === "string" && Number.isFinite(Date.parse(at))) {
      decoded.resets ??= Object.create(null) as NonNullable<CourseMoveData["resets"]>;
      decoded.resets[key] = new Date(at).toISOString();
    }
  }
  const watched = decodeVideoWatched(videoWatched);
  if (watched) {
    decoded.videoWatched = watched;
  }
  const days = Array.isArray(activityDays) ? normalizeActivityDays(activityDays) : [];
  if (days.length) {
    decoded.activityDays = days;
  }
  return decoded;
}

export function readLocalCourseMoves(): CourseMoves {
  const raw = readJsonCache<unknown>(COURSE_MOVE_PROGRESS_KEY, {});
  return Object.fromEntries(Object.entries(jsonObject(raw)).map(([id, data]) => [id, decodeData(data)]));
}

export function writeLocalCourseMoves(courses: CourseMoves): void {
  writeRawCache(COURSE_MOVE_PROGRESS_KEY, JSON.stringify(courses));
  notifyCourseProgress();
}

/** Compare-and-swap allows separate tabs/devices to save different moves without
 * replacing each other's schedules with a stale snapshot. */
export async function uploadCourseMoves(
  client: Client,
  userId: string,
  courseId: string,
  local: CourseMoveData,
  preferLocalIndex = true,
): Promise<CourseMoveData | null> {
  const table = () => client.from("course_move_progress");
  for (let attempt = 0; attempt < 4; attempt++) {
    const { data: row, error } = await table().select("data, revision")
      .eq("user_id", userId).eq("course_key", courseId).maybeSingle();
    if (error) {
      return null;
    }
    if (!row) {
      const { error: insertError } = await table().insert({ user_id: userId, course_key: courseId, data: local });
      if (!insertError) {
        return local;
      }
      if (insertError.code !== "23505") {
        return null;
      }
      continue;
    }
    const remote = decodeData(row.data);
    const merged = mergeCourseMoves(remote, local, preferLocalIndex);
    const { data, error: updateError } = await table()
      .update({ data: merged, revision: row.revision + 1 })
      .eq("user_id", userId).eq("course_key", courseId).eq("revision", row.revision)
      .select("revision").maybeSingle();
    if (updateError) {
      return null;
    }
    if (data) {
      return merged;
    }
  }
  return null;
}

export async function syncCourseMoves(client: Client, userId: string, local: CourseMoves) {
  const { data, error } = await client.from("course_move_progress").select("course_key, data").eq("user_id", userId);
  if (error) {
    return { courses: local, synced: false };
  }
  const courses: CourseMoves = Object.fromEntries((data ?? []).map((row) => [row.course_key, decodeData(row.data)]));
  const uploads = await Promise.all(Object.entries(local).map(async ([id, entry]) => {
    const remote = courses[id];
    const merged = mergeCourseMoves(remote, entry, false);
    if (remote &&
        Object.keys(merged.lines).length === Object.keys(remote.lines).length &&
        Object.keys(merged.moves).length === Object.keys(remote.moves).length &&
        Object.entries(merged.moves).every(([key, move]) => move === remote.moves[key]) &&
        Object.keys(merged.linePauses ?? {}).length === Object.keys(remote.linePauses ?? {}).length &&
        Object.entries(merged.linePauses ?? {}).every(([id, pause]) => {
          const saved = remote.linePauses?.[id];
          return pause.paused === saved?.paused && pause.changedAt === saved.changedAt;
        }) &&
        Object.keys(merged.resets ?? {}).length === Object.keys(remote.resets ?? {}).length &&
        Object.entries(merged.resets ?? {}).every(([key, at]) => at === remote.resets?.[key]) &&
        sameVideoWatched(merged.videoWatched, remote.videoWatched) &&
        sameActivityDays(merged.activityDays, remote.activityDays)) {
      return true;
    }
    const saved = await uploadCourseMoves(client, userId, id, entry, false);
    courses[id] = saved ?? merged;
    return Boolean(saved);
  }));
  return { courses, synced: uploads.every(Boolean) };
}
