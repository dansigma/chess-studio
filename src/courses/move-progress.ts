import { importPgn } from "@/src/chess/pgn";
import { repertoireMoveKey } from "@/src/chess/repertoire";
import { lessonFrames, type LessonFrame } from "./lesson.ts";
import { afterFirstLearn, afterReview, afterTrain } from "./review";
import { mergeVideoWatched, type VideoWatched } from "./video-progress";
import { mergeActivityDays } from "./community/streak.ts";
import type { Course, CourseChapter, CourseColor, CourseVariation, VariationProgress } from "./types";
import { isTrainable } from "./variation-types";

export type CourseMoveProgress = {
  reviewLevel: number;
  reviewDueAt: string | null;
  lastReviewedAt: string | null;
  mistakeCount: number;
};

export type LinePause = { paused: boolean; changedAt: string };

export type CourseMoveData = {
  lines: Record<string, string[]>;
  linePauses?: Record<string, LinePause>;
  /** SIG-1642: watched % per chapter/line video; merged by max. */
  videoWatched?: VideoWatched;
  /** SIG-1648: local days (YYYY-MM-DD) with study activity, for the streak. */
  activityDays?: string[];
  /** SIG-1641: move key → ISO time of a reset. Moves last reviewed at or before it are dropped on merge. */
  resets?: Record<string, string>;
  moves: Record<string, CourseMoveProgress>;
};

type LineProgress = Readonly<Record<string, VariationProgress | undefined>>;
export type MoveAnswers = Record<string, number>;
export type MoveResult = { mode: "learn" | "train" | "review"; answers: MoveAnswers; firstTrain?: ReadonlySet<string> };

export function studentMoveKey(frame: LessonFrame): string | null {
  return frame.move?.student ? repertoireMoveKey(frame.fen, frame.move.uci) : null;
}

/** A schedule exists only after a move has been learned or imported from a learned
 * line. Level zero and due moves are still known. The projection shares keys
 * across course lines by normalized position and UCI, including transpositions.
 */
export function newMoveSteps(frames: LessonFrame[], progress: VariationProgress["studentMoves"]): Set<number> {
  const known = new Set(progress?.filter((move) => move.progress).map((move) => move.key));
  const steps = new Set<number>();
  frames.forEach((frame, step) => {
    const key = studentMoveKey(frame);
    if (key && !known.has(key)) steps.add(step);
  });
  return steps;
}

export function newMoveCount(frames: LessonFrame[], progress: VariationProgress["studentMoves"]): number {
  return newMoveSteps(frames, progress).size;
}

export function lineAnswers(
  frames: LessonFrame[],
  mistakesByStep: Record<number, number> = {},
  includedSteps?: ReadonlySet<number>,
): MoveAnswers {
  const answers: MoveAnswers = {};
  frames.forEach((frame, step) => {
    if (includedSteps && !includedSteps.has(step)) return;
    const key = studentMoveKey(frame);
    if (key) {
      answers[key] = (answers[key] ?? 0) + (mistakesByStep[step] ?? 0);
    }
  });
  return answers;
}

export function scheduleCourseMove(
  current: CourseMoveProgress | undefined,
  mode: MoveResult["mode"],
  mistakes: number,
  now: Date,
  firstTrain = false,
  seed?: string,
): CourseMoveProgress {
  if (mode === "learn" && current && mistakes === 0) {
    return current;
  }
  const line = { ...current, step: 0, learned: Boolean(current) };
  const next = mode === "train"
    ? afterTrain(line, { mistakes, learnedThisSession: firstTrain }, now, seed)
    : current
      ? afterReview(line, { correct: mistakes === 0 }, now, seed)
      : afterFirstLearn(line, now, seed);
  return {
    reviewLevel: next.reviewLevel ?? 0,
    reviewDueAt: next.reviewDueAt ?? null,
    lastReviewedAt: next.lastReviewedAt ?? null,
    mistakeCount: (current?.mistakeCount ?? 0) + mistakes,
  };
}

const lineKeyCache = new WeakMap<CourseVariation, { color: CourseColor; keys: string[] }>();

function lineKeys(variation: CourseVariation, color: CourseColor): string[] {
  const cached = lineKeyCache.get(variation);
  if (cached?.color === color) {
    return cached.keys;
  }
  const keys = Object.keys(lineAnswers(lessonFrames(importPgn(variation.pgn).tree, color)));
  lineKeyCache.set(variation, { color, keys });
  return keys;
}

/**
 * SIG-1692: the trainable student-move keys of a whole course version
 * (informational lines carry no progress, so they contribute nothing).
 * Pure reuse of `lineKeys` — the same keys `prepareCourseMoves` indexes —
 * so the publish-time comparison in publish.ts sees exactly what students
 * train. Throws when a line's PGN cannot be parsed; callers that must not
 * fail the publish catch and skip their comparison.
 */
export function courseMoveKeys(chapters: readonly CourseChapter[], color: CourseColor): Set<string> {
  const keys = new Set<string>();
  for (const chapter of chapters) {
    for (const variation of chapter.variations) {
      if (!isTrainable(variation) || !variation.pgn.trim()) {
        continue;
      }
      for (const key of lineKeys(variation, color)) {
        keys.add(key);
      }
    }
  }
  return keys;
}

/** Convert legacy schedules when the gated PGN is available. */
export function prepareCourseMoves(course: Course, progress: LineProgress, saved?: CourseMoveData): CourseMoveData {
  if (course.contentLoaded === false) {
    return saved ?? { lines: {}, moves: {} };
  }
  const lines: CourseMoveData["lines"] = {};
  const legacy: CourseMoveData["moves"] = {};
  for (const chapter of course.chapters) {
    for (const variation of chapter.variations) {
      if (!variation.pgn.trim()) {
        const index = saved?.lines[variation.id];
        if (index) {
          lines[variation.id] = index;
        }
        continue;
      }
      const keys = lineKeys(variation, course.color);
      lines[variation.id] = keys;
      const entry = progress[variation.id];
      // A prior index marks a line already migrated. Newly edited moves
      // start fresh even if the old version of the line was learned.
      if (!entry?.learned || (entry.courseId && entry.courseId !== course.id) || saved?.lines[variation.id]) {
        continue;
      }
      for (const key of keys) {
        const candidate = {
          reviewLevel: entry.reviewLevel ?? 0,
          reviewDueAt: entry.reviewDueAt ?? null,
          lastReviewedAt: entry.lastReviewedAt ?? null,
          mistakeCount: 0,
        };
        legacy[key] = newerMove(legacy[key], candidate);
      }
    }
  }
  const mergedMoves: CourseMoveData["moves"] = { ...legacy, ...saved?.moves };
  // SIG-1692: compaction. A move whose key no line of the current course
  // version references is gone for good — but only drop keys when `lines`
  // really covers the course. The outline-only case returned above
  // (`contentLoaded === false`); here, an empty index while saved moves
  // exist, or any trainable variation missing from the index (e.g. an
  // empty-PGN line with no saved index), means the load was partial and
  // dropping anything could wipe a student's real progress.
  const trainableIds = course.chapters.flatMap((chapter) =>
    chapter.variations.filter(isTrainable).map((variation) => variation.id));
  const coversCourse = trainableIds.every((id) => id in lines);
  const movesUsable = Object.keys(lines).length > 0 || Object.keys(mergedMoves).length === 0;
  if (!coversCourse || !movesUsable) {
    return { ...saved, lines, moves: mergedMoves };
  }
  const liveKeys = new Set(Object.values(lines).flat());
  const moves: CourseMoveData["moves"] = {};
  const resets: Record<string, string> = { ...(saved?.resets ?? {}) };
  let dropped = false;
  for (const [key, move] of Object.entries(mergedMoves)) {
    if (liveKeys.has(key)) {
      moves[key] = move;
      continue;
    }
    // Record the orphan as a reset at its last-reviewed instant so the
    // upload merge (mergeCourseMoves) cannot resurrect it from the remote
    // blob; a move retrained after the line returns has a later
    // lastReviewedAt and survives. Kept moves keep level and dates as-is.
    dropped = true;
    const stamp = move.lastReviewedAt && Number.isFinite(Date.parse(move.lastReviewedAt))
      ? move.lastReviewedAt
      : "1970-01-01T00:00:00.000Z";
    if (!resets[key] || Date.parse(stamp) > Date.parse(resets[key])) {
      resets[key] = stamp;
    }
  }
  return dropped ? { ...saved, lines, moves, resets } : { ...saved, lines, moves };
}

function dateTime(value: string | null): number {
  const ms = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(ms) ? ms : Number.NEGATIVE_INFINITY;
}

function newerMove(current: CourseMoveProgress | undefined, candidate: CourseMoveProgress): CourseMoveProgress {
  if (!current) {
    return candidate;
  }
  const currentTime = dateTime(current.lastReviewedAt);
  const candidateTime = dateTime(candidate.lastReviewedAt);
  if (currentTime !== candidateTime) {
    return candidateTime > currentTime ? candidate : current;
  }
  if (current.reviewLevel !== candidate.reviewLevel) {
    return candidate.reviewLevel > current.reviewLevel ? candidate : current;
  }
  return dateTime(candidate.reviewDueAt) > dateTime(current.reviewDueAt) ? candidate : current;
}

export function mergeCourseMoves(
  remote: CourseMoveData | undefined,
  local: CourseMoveData,
  preferLocalIndex = true,
): CourseMoveData {
  if (!remote) {
    return local;
  }
  const resets = { ...remote.resets };
  for (const [key, at] of Object.entries(local.resets ?? {})) {
    if (!resets[key] || dateTime(at) > dateTime(resets[key])) resets[key] = at;
  }
  const survives = (key: string, move: CourseMoveProgress) =>
    !resets[key] || dateTime(move.lastReviewedAt) > dateTime(resets[key]);
  const moves = Object.fromEntries(Object.entries(remote.moves).filter(([key, move]) => survives(key, move)));
  for (const [key, move] of Object.entries(local.moves)) {
    if (!survives(key, move)) continue;
    const latest = newerMove(moves[key], move);
    const mistakeCount = Math.max(latest.mistakeCount, moves[key]?.mistakeCount ?? 0, move.mistakeCount);
    moves[key] = mistakeCount === latest.mistakeCount ? latest : { ...latest, mistakeCount };
  }
  const lines = preferLocalIndex ? { ...remote.lines, ...local.lines } : { ...local.lines, ...remote.lines };
  const linePauses = { ...remote.linePauses };
  for (const [id, change] of Object.entries(local.linePauses ?? {})) {
    const previous = linePauses[id];
    if (!previous || change.changedAt > previous.changedAt ||
        (change.changedAt === previous.changedAt && !change.paused)) {
      linePauses[id] = change;
    }
  }
  const videoWatched = mergeVideoWatched(remote.videoWatched, local.videoWatched);
  const activityDays = mergeActivityDays(remote.activityDays, local.activityDays);
  return {
    lines,
    moves,
    ...(Object.keys(linePauses).length ? { linePauses } : {}),
    ...(Object.keys(videoWatched).length ? { videoWatched } : {}),
    ...(activityDays.length ? { activityDays } : {}),
    ...(Object.keys(resets).length ? { resets } : {}),
  };
}

/** Distinct lines using each move key. One pass over the index: O(total keys). */
function moveKeyLineCounts(index: Readonly<Record<string, readonly string[]>>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const keys of Object.values(index)) {
    for (const key of new Set(keys)) {
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return counts;
}

/**
 * SIG-1683: keys used by more than one line of the course (the shared trunk).
 * `projectMoveProgress` marks these `shared` so a line is not counted as
 * started just because a sibling line taught its trunk moves.
 */
export function sharedMoveKeys(index: Readonly<Record<string, readonly string[]>>): Set<string> {
  const shared = new Set<string>();
  for (const [key, count] of moveKeyLineCounts(index)) {
    if (count > 1) shared.add(key);
  }
  return shared;
}

/**
 * SIG-1641 reset rule: a reset of some lines clears the move entries that no
 * other line of the course uses. A move shared with a line outside the reset
 * (same position + move, even in another chapter) keeps its schedule, so
 * resetting one line never erases progress the student still needs elsewhere.
 */
export function exclusiveMoveKeys(index: Readonly<Record<string, readonly string[]>>, lineIds: readonly string[]): string[] {
  const counts = moveKeyLineCounts(index);
  const inReset = new Map<string, number>();
  for (const id of new Set(lineIds)) {
    for (const key of new Set(index[id] ?? [])) {
      inReset.set(key, (inReset.get(key) ?? 0) + 1);
    }
  }
  const exclusive: string[] = [];
  for (const [key, resetCount] of inReset) {
    if (counts.get(key) === resetCount) exclusive.push(key);
  }
  return exclusive;
}

/** Adapt move records to the line-based screens, including catalog outlines. */
export function projectMoveProgress<T extends VariationProgress | undefined>(
  progress: Readonly<Record<string, T>>,
  data: CourseMoveData | undefined,
  courseId?: string,
): Record<string, T | VariationProgress> {
  const projected: Record<string, T | VariationProgress> = { ...progress };
  if (courseId) {
    for (const [id, line] of Object.entries(progress)) {
      if (line?.courseId && line.courseId !== courseId) {
        delete projected[id];
      }
    }
  }
  if (!data) {
    return projected;
  }
  // SIG-1683: computed once for the whole course, O(total keys), so each
  // projected move knows whether any other line shares it.
  const shared = sharedMoveKeys(data.lines);
  for (const [id, keys] of Object.entries(data.lines)) {
    const saved = projected[id];
    const studentMoves = keys.map((key) => ({
      key,
      progress: data.moves[key],
      ...(shared.has(key) ? { shared: true } : {}),
    }));
    const learned = keys.length ? studentMoves.every((move) => Boolean(move.progress)) : Boolean(saved?.learned);
    const updatedAt = studentMoves.reduce(
      (latest, move) => {
        const reviewedAt = move.progress?.lastReviewedAt;
        return reviewedAt && Date.parse(reviewedAt) > dateTime(latest) ? reviewedAt : latest;
      },
      saved?.updatedAt ?? null,
    );
    projected[id] = { step: saved?.step ?? 0, updatedAt, learned, studentMoves };
  }
  for (const [id, change] of Object.entries(data.linePauses ?? {})) {
    if (change.paused) {
      projected[id] = { step: 0, learned: false, ...projected[id], paused: true };
    }
  }
  return projected;
}
