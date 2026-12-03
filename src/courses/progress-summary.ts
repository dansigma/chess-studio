import { lineStatus, type LineStatus } from "./line-status";
import { isTrainable } from "./variation-types";
import { courseVariationIds } from "./store";
import { nextLineId } from "./next-line";
import { dueMoves, hasStartedLine, moveDueDates } from "./progress";
import type { Course, CourseChapter, VariationProgress } from "./types";

/** Any line opened past its first move or learned. */
export function hasCourseProgress(
  course: Course,
  progress: Readonly<Record<string, VariationProgress | undefined>>,
): boolean {
  return course.chapters.some((chapter) =>
    chapter.variations.some((variation) => {
      if (!isTrainable(variation)) return false;
      const saved = progress[variation.id];
      return Boolean(saved?.paused || hasStartedLine(saved));
    }),
  );
}

const HOUR_MS = 3_600_000;
const FOUR_HOURS_MS = 4 * HOUR_MS;
const DAY_MS = 24 * HOUR_MS;
const THREE_DAYS_MS = 3 * DAY_MS;
const WEEK_MS = 7 * DAY_MS;

export type ReviewForecast = {
  /** Learned moves not yet due, due within (now, now + 4h]. */
  in4h: number;
  /** Learned moves due within (now + 4h, now + 24h]. */
  in1d: number;
  /** Learned moves due within (now + 24h, now + 3d]. */
  in3d: number;
  /** Learned moves due within (now + 3d, now + 7d]. */
  in7d: number;
};

/**
 * SIG-1388: upcoming review workload in disjoint, non-overlapping windows
 * over learned moves that are not already due at `now`.
 */
export function reviewForecast(
  course: Pick<Course, "chapters">,
  progress: Readonly<Record<string, VariationProgress | undefined>>,
  now: Date,
): ReviewForecast {
  const nowMs = now.getTime();
  let in4h = 0;
  let in1d = 0;
  let in3d = 0;
  let in7d = 0;
  for (const dueAt of moveDueDates(courseVariationIds(course), progress).values()) {
    const dueMs = Date.parse(dueAt);
    if (!Number.isFinite(dueMs)) {
      continue;
    }
    const diff = dueMs - nowMs;
    if (diff <= 0 || diff > WEEK_MS) {
      continue;
    }
    if (diff <= FOUR_HOURS_MS) {
      in4h += 1;
    } else if (diff <= DAY_MS) {
      in1d += 1;
    } else if (diff <= THREE_DAYS_MS) {
      in3d += 1;
    } else {
      in7d += 1;
    }
  }
  return { in4h, in1d, in3d, in7d };
}

/** Workload is the number of moves due now or scheduled within seven days. */
export function studyWorkload(moves: number): "low" | "medium" | "high" {
  if (moves < 10) return "low";
  if (moves < 30) return "medium";
  return "high";
}

export type CourseProgressSummary = ReviewForecast & {
  statuses: Record<LineStatus, number>;
  learned: number;
  total: number;
  percent: number;
  /** Distinct moves due for spaced review now. */
  due: number;
  /** First line not learned yet, in course order. */
  nextLineId: string | null;
  firstLineId: string | null;
  firstDueLineId: string | null;
  /** Every line learned (derived from progress, not course_enrollments.completed_at). */
  complete: boolean;
  /** Any line started or learned. */
  hasProgress: boolean;
};

/** SIG-1361: the numbers behind the enrolled-student progress header. */
export function courseProgressSummary(
  course: Course,
  progress: Readonly<Record<string, VariationProgress | undefined>>,
  now: Date,
): CourseProgressSummary {
  const ids = courseVariationIds(course);
  const learned = ids.filter((id) => progress[id]?.learned).length;
  const dueIds = ids.filter((id) => dueMoves([id], progress, now).size > 0);
  const forecast = reviewForecast(course, progress, now);
  const statuses = { notLearned: 0, learning: 0, mature: 0, difficult: 0, paused: 0 };
  for (const id of ids) statuses[lineStatus(progress[id], now)] += 1;
  return {
    learned,
    statuses,
    total: ids.length,
    percent: ids.length === 0 ? 0 : Math.round((learned / ids.length) * 100),
    due: dueMoves(ids, progress, now).size,
    ...forecast,
    nextLineId: nextLineId(ids, progress),
    firstLineId: ids[0] ?? null,
    firstDueLineId: dueIds[0] ?? null,
    complete: ids.length > 0 && learned === ids.length,
    hasProgress: hasCourseProgress(course, progress),
  };
}

export type ChapterStatus = "new" | "inProgress" | "done" | "review";

export type ChapterSummary = {
  /** Lines learned in the chapter. */
  learned: number;
  /** Lines in the chapter. */
  total: number;
  /** Learned moves due for spaced review now. */
  due: number;
  status: ChapterStatus;
};

/**
 * SIG-1362: the numbers behind one chapter card. Due lines win over done: a
 * chapter with reviews waiting reads Revisar (N) even when every line is
 * learned, because that is the action the student has to take.
 */
export function chapterSummary(
  chapter: CourseChapter,
  progress: Readonly<Record<string, VariationProgress | undefined>>,
  now: Date,
): ChapterSummary {
  let learned = 0;
  const due = dueMoves(chapter.variations.map(({ id }) => id), progress, now).size;
  let started = false;
  const trainable = chapter.variations.filter(isTrainable);
  for (const variation of trainable) {
    const saved = progress[variation.id];
    if (saved?.learned) {
      learned += 1;
    } else if (hasStartedLine(saved)) {
      started = true;
    }
  }
  const total = trainable.length;
  const status: ChapterStatus =
    due > 0
      ? "review"
      : total > 0 && learned === total
        ? "done"
        : learned > 0 || started
          ? "inProgress"
          : "new";
  return { learned, total, due, status };
}
