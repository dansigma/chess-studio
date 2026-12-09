// SIG-1687: per-move study attempt events (public.course_study_events).
//
// `saveVariationProgress` schedules moves from `result.answers`
// (move key -> mistakes in that session) but only the resulting SRS state
// was kept. This module builds one insert row per answered move and writes
// them in a single batched, fire-and-forget insert: a failed stats write
// must never delay or break saving progress, so `recordStudyEvents` never
// throws and callers must not await it in the progress path.

import type { MoveAnswers, MoveResult } from "./move-progress";

export type StudyEventMode = MoveResult["mode"];

/** Insert row for course_study_events (no `id`/`created_at`: DB-generated). */
export type StudyEventRow = {
  user_id: string;
  course_id: string;
  variation_id: string;
  move_key: string;
  mode: StudyEventMode;
  mistakes: number;
};

/** `mistakes` is a smallint in the database (and checked >= 0 there too). */
export const STUDY_EVENT_MAX_MISTAKES = 32767;

export function clampStudyEventMistakes(mistakes: number): number {
  if (!Number.isFinite(mistakes)) {
    return 0;
  }
  return Math.min(STUDY_EVENT_MAX_MISTAKES, Math.max(0, Math.trunc(mistakes)));
}

/** Pure: one row per entry of `answers`, in entry order, mistakes clamped. */
export function studyEventRows(
  userId: string,
  courseId: string,
  variationId: string,
  mode: StudyEventMode,
  answers: MoveAnswers,
): StudyEventRow[] {
  return Object.entries(answers).map(([moveKey, mistakes]) => ({
    user_id: userId,
    course_id: courseId,
    variation_id: variationId,
    move_key: moveKey,
    mode,
    mistakes: clampStudyEventMistakes(mistakes),
  }));
}

/** Minimal structural shape of the study-events table client. */
type StudyEventInsertResult = { error: { message?: string } | null };
export type StudyEventClient = {
  from(table: string): {
    insert(rows: readonly StudyEventRow[]): Promise<StudyEventInsertResult>;
  };
};

/**
 * Narrows an opaque client to the study-events shape. Mirrors the
 * enrollment client's boundary cast (enrollment.ts): the typed browser
 * client is structurally compatible, and mock clients in tests need no
 * full Supabase surface.
 */
function asStudyEventClient(supabase: unknown): StudyEventClient {
  return supabase as StudyEventClient;
}

/**
 * Inserts all rows in ONE batched insert. Failure-safe: an error result or
 * a thrown/rejected insert only warns (with a [study-events] prefix) and is
 * swallowed, so awaiting nothing here can break the progress save.
 */
export async function recordStudyEvents(supabase: unknown, rows: readonly StudyEventRow[]): Promise<void> {
  if (rows.length === 0) {
    return;
  }
  try {
    const { error } = await asStudyEventClient(supabase).from("course_study_events").insert(rows);
    if (error) {
      console.warn("[study-events] recordStudyEvents failed", error);
    }
  } catch (error) {
    console.warn("[study-events] recordStudyEvents failed", error);
  }
}
