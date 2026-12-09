import type { VariationProgress } from "./types";

export type ProgressMergeResult = {
  merged: Record<string, VariationProgress>;
  toUpload: Record<string, VariationProgress>;
};

/**
 * SIG-1680: a legacy entry without `courseId` is an orphan. Only built-in
 * courses were ever saved without a course id (their `course_progress`
 * rows carry a null `course_id`), and no built-in courses exist anymore —
 * the removed Caro-Kann demo course left such entries behind. Orphans must
 * not be counted as due reviews, re-uploaded on sign-in, or kept in the
 * browser cache. Progress on current courses always carries `courseId`
 * (see `saveVariationProgress`), so it is untouched.
 */
export function dropOrphanLegacyProgress(
  progress: Readonly<Record<string, VariationProgress | undefined>>,
): Record<string, VariationProgress> {
  const kept: Record<string, VariationProgress> = {};
  for (const [id, entry] of Object.entries(progress)) {
    if (entry?.courseId) {
      kept[id] = entry;
    }
  }
  return kept;
}

export function mergeProgress(
  local: Record<string, VariationProgress>,
  remote: Record<string, VariationProgress>,
): ProgressMergeResult {
  const merged: Record<string, VariationProgress> = {};
  const toUpload: Record<string, VariationProgress> = {};
  for (const id of new Set([...Object.keys(local), ...Object.keys(remote)])) {
    const localEntry = local[id];
    const remoteEntry = remote[id];
    if (localEntry?.courseId && remoteEntry?.courseId && localEntry.courseId !== remoteEntry.courseId) {
      if (time(localEntry.updatedAt) > time(remoteEntry.updatedAt)) {
        merged[id] = localEntry;
        toUpload[id] = localEntry;
      } else {
        merged[id] = remoteEntry;
      }
      continue;
    }
    const step = Math.max(localEntry?.step ?? 0, remoteEntry?.step ?? 0);
    const learned = Boolean(localEntry?.learned) || Boolean(remoteEntry?.learned);
    const entry: VariationProgress = { step, learned, ...mergeReview(localEntry, remoteEntry) };
    const updatedAt = latestTime(localEntry?.updatedAt, remoteEntry?.updatedAt);
    const courseId = remoteEntry?.courseId ?? localEntry?.courseId;
    if (courseId) {
      entry.courseId = courseId;
    }
    if (updatedAt) {
      entry.updatedAt = updatedAt;
    }
    merged[id] = entry;
    if (
      !remoteEntry ||
      step > remoteEntry.step ||
      (learned && !remoteEntry.learned) ||
      reviewDiffers(entry, remoteEntry)
    ) {
      toUpload[id] = entry;
    }
  }
  return { merged, toUpload };
}

function time(value: string | null | undefined): number {
  const parsed = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY;
}

function latestTime(a: string | null | undefined, b: string | null | undefined): string | null {
  if (!a && !b) {
    return null;
  }
  return time(a) >= time(b) ? (a ?? null) : (b ?? null);
}

function hasReview(p: VariationProgress | undefined): boolean {
  return p !== undefined && ((p.reviewLevel ?? 0) > 0 || p.reviewDueAt != null || p.lastReviewedAt != null);
}

/**
 * Review fields: the schedule (level + due) comes as a pair from the side
 * with the latest last_reviewed, so a level is never matched with another
 * level's due time and a later mistake (level reset) wins over an older,
 * higher level. Ties keep the higher level. Returns nothing when neither
 * side has review data.
 */
function mergeReview(
  a: VariationProgress | undefined,
  b: VariationProgress | undefined,
): Pick<VariationProgress, "reviewLevel" | "reviewDueAt" | "lastReviewedAt"> {
  if (!hasReview(a) && !hasReview(b)) {
    return {};
  }
  const lastA = time(a?.lastReviewedAt);
  const lastB = time(b?.lastReviewedAt);
  let source: VariationProgress | undefined;
  if (lastA !== lastB) {
    source = lastA > lastB ? a : b;
  } else if ((a?.reviewLevel ?? 0) !== (b?.reviewLevel ?? 0)) {
    source = (a?.reviewLevel ?? 0) > (b?.reviewLevel ?? 0) ? a : b;
  } else {
    source = time(a?.reviewDueAt) >= time(b?.reviewDueAt) ? a : b;
  }
  return {
    reviewLevel: source?.reviewLevel ?? 0,
    reviewDueAt: source?.reviewDueAt ?? null,
    lastReviewedAt: source?.lastReviewedAt ?? null,
  };
}

function reviewDiffers(entry: VariationProgress, remote: VariationProgress): boolean {
  return (
    (entry.reviewLevel ?? 0) !== (remote.reviewLevel ?? 0) ||
    (entry.reviewDueAt ?? null) !== (remote.reviewDueAt ?? null) ||
    (entry.lastReviewedAt ?? null) !== (remote.lastReviewedAt ?? null)
  );
}

type LineProgress = Readonly<Record<string, VariationProgress | undefined>>;

/**
 * SIG-1683: started = learned, opened past the first step, or progress on a
 * move exclusive to this line. Progress on moves shared with sibling lines
 * (the opening trunk learned through another line) never starts a line on
 * its own. Moves without a `shared` flag (legacy/manual views) count as the
 * line's own. A strict-prefix line has no exclusive moves; it is covered by
 * `learned`/`step`.
 */
export function hasStartedLine(line: VariationProgress | undefined): boolean {
  return Boolean(
    line?.learned ||
      (line?.step ?? 0) > 0 ||
      line?.studentMoves?.some((move) => Boolean(move.progress) && !move.shared),
  );
}

/**
 * SIG-1757: a shared move (the same position + move in several lines) counts
 * as due for a line only once the student has learned that line, so learning
 * line 2 never creates reviews in sibling lines/chapters that share its
 * opening trunk but were never opened. A move exclusive to the line can only
 * carry a schedule from answering it in that line, so it counts as soon as
 * the line has started; unflagged moves (legacy/manual views) are the line's
 * own, as in `hasStartedLine`.
 */
function countsAsDue(
  line: VariationProgress,
  move: NonNullable<VariationProgress["studentMoves"]>[number],
): boolean {
  return !move.shared || Boolean(line.learned);
}

/** Due dates a line contributes; legacy lines keep their single schedule. */
function lineDueDates(line: VariationProgress | undefined): Array<string | null | undefined> {
  if (!line || line.paused) {
    return [];
  }
  if (line.studentMoves?.length) {
    return line.studentMoves
      .filter((move) => countsAsDue(line, move))
      .map((move) => move.progress?.reviewDueAt);
  }
  return [line.learned ? line.reviewDueAt : null];
}

/** One due date per trained move in the selected lines of one course. Outlines that have
 * yet to be migrated still expose their legacy schedule. */
export function moveDueDates(ids: readonly string[], progress: LineProgress): Map<string, string> {
  const dates = new Map<string, string>();
  for (const id of ids) {
    const line = progress[id];
    if (!line || line.paused) continue;
    if (line.studentMoves?.length) {
      for (const move of line.studentMoves) {
        if (countsAsDue(line, move) && move.progress?.reviewDueAt) {
          dates.set(move.key, move.progress.reviewDueAt);
        }
      }
    } else if (line.learned && line.reviewDueAt) {
      dates.set(`legacy:${id}`, line.reviewDueAt);
    }
  }
  return dates;
}

export function dueMoves(ids: readonly string[], progress: LineProgress, now: Date): Map<string, string> {
  return new Map([...moveDueDates(ids, progress)].filter(([, dueAt]) => Date.parse(dueAt) <= now.getTime()));
}

export function firstDueDate(line: VariationProgress | undefined): string | null {
  let earliest: string | null = null;
  for (const date of lineDueDates(line)) {
    if (date && Number.isFinite(Date.parse(date)) && (!earliest || Date.parse(date) < Date.parse(earliest))) {
      earliest = date;
    }
  }
  return earliest;
}
