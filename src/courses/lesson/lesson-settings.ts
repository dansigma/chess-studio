"use client";

import { useDisplayPreference } from "./stored-width";

/**
 * SIG-1792: per-device lesson preferences behind the header gear — kept in
 * one JSON record under their own key (the panel-width / fixed-header
 * pattern in `lesson-display`), never in the lesson session or progress.
 * The defaults reproduce the pre-settings behaviour exactly: teach/quiz
 * multipliers of 1 (500ms opponent / 100ms fast-forward in the lesson,
 * 450ms / 500ms in Review), legal-move dots on, the Learn guide arrow on,
 * the Review guide arrow only after a miss, and reveal-then-queue retry.
 */
export const LESSON_SETTINGS_KEY = "courses.lessonSettings";

export const LESSON_SPEED_MIN = 0.5;
export const LESSON_SPEED_MAX = 2;
export const LESSON_SPEED_STEP = 0.25;
export const LESSON_MAX_ATTEMPTS_MIN = 1;
export const LESSON_MAX_ATTEMPTS_MAX = 5;

export type LessonSettings = {
  /** Multiplier for Learn (teach) animation delays; 1 = today's pauses. */
  teachSpeed: number;
  /** Multiplier for Train/Review (quiz) animation delays; 1 = today's. */
  quizSpeed: number;
  /** Destination dots on piece selection, in lessons and in Review. */
  highlightLegalMoves: boolean;
  /** The guide arrow while learning (today's Learn arrow). */
  guidedWhileLearning: boolean;
  /** The guide arrow while reviewing — waiting, not only after a miss. */
  guidedWhileReviewing: boolean;
  /** A wrong quiz move stays on the same position for another try. */
  immediateRetry: boolean;
  /** Wrong attempts allowed before the answer is revealed (1–5). */
  maxAttempts: number;
  /** Suppress arrows/marks in the finished recap when a hint was used. */
  hideHintInRecap: boolean;
};

export const LESSON_SETTINGS_DEFAULTS: LessonSettings = {
  teachSpeed: 1,
  quizSpeed: 1,
  highlightLegalMoves: true,
  guidedWhileLearning: true,
  guidedWhileReviewing: false,
  immediateRetry: false,
  maxAttempts: 1,
  hideHintInRecap: false,
};

/** Snap a speed multiplier to the slider step and bound it; unusable = 1×. */
export function clampLessonSpeed(speed: number): number {
  if (!Number.isFinite(speed)) {
    return LESSON_SETTINGS_DEFAULTS.teachSpeed;
  }
  const snapped = Math.round(speed / LESSON_SPEED_STEP) * LESSON_SPEED_STEP;
  return Math.max(LESSON_SPEED_MIN, Math.min(snapped, LESSON_SPEED_MAX));
}

/** Bound the attempts-before-reveal count to 1–5; unusable = 1 attempt. */
export function clampMaxAttempts(attempts: number): number {
  if (!Number.isFinite(attempts)) {
    return LESSON_SETTINGS_DEFAULTS.maxAttempts;
  }
  return Math.max(
    LESSON_MAX_ATTEMPTS_MIN,
    Math.min(Math.round(attempts), LESSON_MAX_ATTEMPTS_MAX),
  );
}

function boolField(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function speedField(value: unknown, fallback: number): number {
  return typeof value === "number" ? clampLessonSpeed(value) : fallback;
}

/**
 * Merge a (possibly partial or corrupt) patch over `base`, clamping every
 * field. Unknown keys are ignored, so a profile written by another build
 * keeps loading.
 */
export function mergeLessonSettings(
  base: LessonSettings,
  patch: Partial<Record<keyof LessonSettings, unknown>> | null | undefined,
): LessonSettings {
  if (!patch || typeof patch !== "object") {
    return { ...base };
  }
  return {
    teachSpeed: speedField(patch.teachSpeed, base.teachSpeed),
    quizSpeed: speedField(patch.quizSpeed, base.quizSpeed),
    highlightLegalMoves: boolField(patch.highlightLegalMoves, base.highlightLegalMoves),
    guidedWhileLearning: boolField(patch.guidedWhileLearning, base.guidedWhileLearning),
    guidedWhileReviewing: boolField(patch.guidedWhileReviewing, base.guidedWhileReviewing),
    immediateRetry: boolField(patch.immediateRetry, base.immediateRetry),
    maxAttempts:
      typeof patch.maxAttempts === "number"
        ? clampMaxAttempts(patch.maxAttempts)
        : base.maxAttempts,
    hideHintInRecap: boolField(patch.hideHintInRecap, base.hideHintInRecap),
  };
}

/** Strict parse of the stored record: anything unusable keeps the defaults. */
export function parseLessonSettings(raw: string | null): LessonSettings {
  if (raw === null || raw.trim() === "") {
    return { ...LESSON_SETTINGS_DEFAULTS };
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ...LESSON_SETTINGS_DEFAULTS };
    }
    return mergeLessonSettings(
      LESSON_SETTINGS_DEFAULTS,
      parsed as Partial<Record<keyof LessonSettings, unknown>>,
    );
  } catch {
    return { ...LESSON_SETTINGS_DEFAULTS };
  }
}

export function serializeLessonSettings(settings: LessonSettings): string {
  return JSON.stringify(mergeLessonSettings(LESSON_SETTINGS_DEFAULTS, settings));
}

/**
 * The pause for a base delay under a speed multiplier. Reduced motion wins
 * over every value: no pause at all, exactly as today.
 */
export function scaledDelayMs(baseMs: number, speed: number, reducedMotion: boolean): number {
  if (reducedMotion || !Number.isFinite(baseMs) || baseMs <= 0) {
    return 0;
  }
  return Math.round(baseMs / clampLessonSpeed(speed));
}

/**
 * The stored settings plus a patch writer and a reset (removing the record,
 * back to today's defaults). Every mounted reader shares the same storage
 * notifications, so the gear in a lesson and the one in Review agree.
 */
export function useLessonSettings() {
  const [raw, write] = useDisplayPreference(LESSON_SETTINGS_KEY);
  const settings = parseLessonSettings(raw);
  function update(patch: Partial<LessonSettings>) {
    write(serializeLessonSettings(mergeLessonSettings(settings, patch)));
  }
  function reset() {
    write(null);
  }
  return [settings, update, reset] as const;
}
