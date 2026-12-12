// SIG-1375: the session replays each line with a due move, most overdue first.
// A session can cover the whole course or one chapter.
import { importPgn } from "@/src/chess/pgn";
import { fenKey } from "@/src/chess/tree";
import { isTrainable } from "./variation-types";
import { lessonFrames, type LessonFrame } from "./lesson.ts";
import { studentMoveKey } from "./move-progress.ts";
import { tCourse } from "@/src/i18n/course-strings";
import { formatInteger } from "@/src/i18n/format";
import type { SiteLocale } from "@/src/i18n/locale";
import { CHAPTER_PARAM, chapterParam } from "./chapter-param";
import { dueMoves, firstDueDate } from "./progress";
import { isTestChapter, type Course, type CourseColor, type CourseVariation, type VariationProgress } from "./types";

/**
 * Static segment of the review session route. It wins over `[variationId]`,
 * so a line id must never be exactly this string (checked by the seed test).
 */
export const REVIEW_SEGMENT = "revisar";

/** `?linha=<id>` limits a review session to the moves of one line. */
export const LINE_PARAM = "linha";

/** SIG-1794: `?posicao=<fenKey>` limits a session to due moves reachable from
 * that position in the merged course tree ("review due moves from here"). */
export const POSITION_PARAM = "posicao";

/**
 * Address of the review session, optionally limited to one chapter or (SIG-1640)
 * one line. `chapterIndex` is the zero-based position among the chapters
 * shown; the URL keeps the 1-based `?capitulo=N` used by the chapter grid.
 */
export function reviewHref(courseSlug: string, chapterIndex?: number, lineId?: string, positionFenKey?: string): string {
  const base = `/courses/${courseSlug}/${REVIEW_SEGMENT}`;
  const query: string[] = [];
  if (chapterIndex !== undefined) {
    query.push(`${CHAPTER_PARAM}=${chapterParam(chapterIndex)}`);
  }
  if (lineId !== undefined) {
    query.push(`${LINE_PARAM}=${encodeURIComponent(lineId)}`);
  }
  if (positionFenKey !== undefined) {
    query.push(`${POSITION_PARAM}=${encodeURIComponent(positionFenKey)}`);
  }
  return query.length === 0 ? base : `${base}?${query.join("&")}`;
}

export type DueLine = {
  chapterId: string;
  chapterTitle: string;
  variation: CourseVariation;
  /** ISO time the line became due. */
  dueAt: string;
};

function dueTime(value: string | null | undefined): number {
  const parsed = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : Number.POSITIVE_INFINITY;
}

/**
 * Every line that is due for review now, most overdue first. Equal due times
 * keep course order. With `chapterId`, only that chapter is considered.
 */
export function dueQueue(
  course: Pick<Course, "chapters">,
  progress: Readonly<Record<string, VariationProgress | undefined>>,
  now: Date,
  chapterId?: string,
): DueLine[] {
  const queue: DueLine[] = [];
  for (const chapter of course.chapters) {
    if (chapterId !== undefined && chapter.id !== chapterId) {
      continue;
    }
    for (const variation of chapter.variations) {
      const dueAt = firstDueDate(progress[variation.id]);
      if (!isTrainable(variation) || !dueAt || dueTime(dueAt) > now.getTime()) {
        continue;
      }
      queue.push({
        chapterId: chapter.id,
        chapterTitle: chapter.title,
        variation,
        dueAt,
      });
    }
  }
  // Array.prototype.sort is stable, so equal due times keep course order.
  return queue.sort((a, b) => dueTime(a.dueAt) - dueTime(b.dueAt));
}

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/**
 * When a reviewed line is next due, relative to `now`: "em 3 dias",
 * "em 4 horas" or "agora". Missing or invalid dates read "agora".
 */
export function reviewDueLabel(
  locale: SiteLocale,
  dueAt: string | null | undefined,
  now: Date,
): string {
  const due = dueAt ? Date.parse(dueAt) : Number.NaN;
  const diff = due - now.getTime();
  if (!Number.isFinite(diff) || diff < HOUR_MS) {
    return tCourse(locale, "course.review.due.now");
  }
  if (diff < DAY_MS) {
    const hours = Math.max(1, Math.round(diff / HOUR_MS));
    return tCourse(
      locale,
      hours === 1 ? "course.review.due.hours.one" : "course.review.due.hours.other",
      { count: formatInteger(locale, hours) },
    );
  }
  const days = Math.max(1, Math.round(diff / DAY_MS));
  return tCourse(
    locale,
    days === 1 ? "course.review.due.days.one" : "course.review.due.days.other",
    { count: formatInteger(locale, days) },
  );
}

/** SIG-1640: one student move that is due, with the line position it is asked from. */
export type DueMove = {
  key: string;
  variationId: string;
  variationTitle: string;
  chapterId: string;
  chapterTitle: string;
  /** The line's frames; `frames[step]` is the position before the student's move. */
  frames: LessonFrame[];
  step: number;
  /** ISO time the move became due. */
  dueAt: string;
  /** Position in the course (learned order), used by the order toggle. */
  order: number;
};

const frameCache = new WeakMap<CourseVariation, { color: CourseColor; pgn: string; frames: LessonFrame[] }>();

function variationFrames(variation: CourseVariation, color: CourseColor): LessonFrame[] {
  const cached = frameCache.get(variation);
  if (cached?.color === color && cached.pgn === variation.pgn) {
    return cached.frames;
  }
  const frames = lessonFrames(importPgn(variation.pgn).tree, color);
  frameCache.set(variation, { color, pgn: variation.pgn, frames });
  return frames;
}

/**
 * SIG-1794: positions reachable from `from` following every trainable line's
 * mainline (transpositions merge by position key; the visited set keeps
 * repetition cycles finite). Null when no position scope was requested.
 */
function reachablePositions(
  course: Pick<Course, "chapters" | "color">,
  fromFenKey: string | undefined,
): Set<string> | null {
  if (fromFenKey === undefined) return null;
  const start = fenKey(fromFenKey);
  const seen = new Set<string>([start]);
  const queue = [start];
  const children = new Map<string, string[]>();
  for (const chapter of course.chapters) {
    if (isTestChapter(chapter)) continue;
    for (const variation of chapter.variations) {
      if (!isTrainable(variation) || variation.pgn.trim() === "") continue;
      try {
        variationFrames(variation, course.color).forEach((frame, step, frames) => {
          const next = frames[step + 1];
          if (!frame.move || !next) return;
          const from = fenKey(frame.fen);
          const list = children.get(from) ?? [];
          list.push(fenKey(next.fen));
          children.set(from, list);
        });
      } catch {
        // A broken line contributes no reachability.
      }
    }
  }
  while (queue.length > 0) {
    const current = queue.pop()!;
    for (const next of children.get(current) ?? []) {
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return seen;
}

/**
 * Every student move due now, in the order they are learned (course order:
 * chapter, line, position in the line). A move shared by several lines
 * (transposition) is asked once, from the first line that has it, and counts
 * once, like `dueMoves`. Paused lines contribute nothing. `chapterId` or
 * `variationId` narrow the session; `variationId` keeps every move of that
 * line, even one the course also reaches from an earlier line.
 */
export function dueMoveQueue(
  course: Pick<Course, "chapters" | "color">,
  progress: Readonly<Record<string, VariationProgress | undefined>>,
  now: Date,
  scope: { chapterId?: string; variationId?: string; positionFenKey?: string } = {},
): DueMove[] {
  const queue: DueMove[] = [];
  const asked = new Set<string>();
  const reachable = reachablePositions(course, scope.positionFenKey);
  let order = 0;
  for (const chapter of course.chapters) {
    if (reachable && isTestChapter(chapter)) continue;
    if (scope.chapterId !== undefined && chapter.id !== scope.chapterId) {
      continue;
    }
    for (const variation of chapter.variations) {
      if (
        (scope.variationId !== undefined && variation.id !== scope.variationId) ||
        !isTrainable(variation) ||
        variation.pgn.trim() === ""
      ) {
        continue;
      }
      const due = dueMoves([variation.id], progress, now);
      if (due.size === 0) {
        continue;
      }
      const frames = variationFrames(variation, course.color);
      frames.forEach((frame, step) => {
        const key = studentMoveKey(frame);
        const dueAt = key ? due.get(key) : undefined;
        if (!key || !dueAt || asked.has(key)) {
          return;
        }
        if (reachable && !reachable.has(fenKey(frame.fen))) {
          return;
        }
        asked.add(key);
        queue.push({
          key,
          variationId: variation.id,
          variationTitle: variation.title,
          chapterId: chapter.id,
          chapterTitle: chapter.title,
          frames,
          step,
          dueAt,
          order: order++,
        });
      });
    }
  }
  return queue;
}

export type ReviewOrder = "learned" | "random";

/** Fisher-Yates on a copy; `random` is injectable for tests. */
export function shuffled<T>(items: readonly T[], random: () => number = Math.random): T[] {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index--) {
    const other = Math.floor(random() * (index + 1));
    [result[index], result[other]] = [result[other], result[index]];
  }
  return result;
}

/** Learned order is the queue's own order (`order`); random shuffles it. */
export function orderDueMoves(
  moves: readonly DueMove[],
  order: ReviewOrder,
  random: () => number = Math.random,
): DueMove[] {
  return order === "random" ? shuffled(moves, random) : [...moves].sort((a, b) => a.order - b.order);
}
