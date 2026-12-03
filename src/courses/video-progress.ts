// SIG-1642: how much of a chapter or line video a signed-in student has watched.
// Stored in the per-move progress JSON (`course_move_progress.data.videoWatched`),
// so no migration is needed. Merging keeps the highest percent per video.

export type VideoWatchedEntry = { percent: number; updatedAt: string };
export type VideoWatched = Record<string, VideoWatchedEntry>;

export const WATCH_BUCKETS = 100;

export function chapterVideoId(chapterId: string): string {
  return `chapter:${chapterId}`;
}

export function lineVideoId(lineId: string): string {
  return `line:${lineId}`;
}

export function clampPercent(value: number): number {
  return Number.isFinite(value) ? Math.min(100, Math.max(0, Math.round(value))) : 0;
}

/** Highest percent wins per video; ties keep the later `updatedAt`. */
export function mergeVideoWatched(remote: VideoWatched | undefined, local: VideoWatched | undefined): VideoWatched {
  const merged: VideoWatched = { ...remote };
  for (const [id, entry] of Object.entries(local ?? {})) {
    const current = merged[id];
    if (
      !current || entry.percent > current.percent ||
      (entry.percent === current.percent && entry.updatedAt > current.updatedAt)
    ) {
      merged[id] = entry;
    }
  }
  return merged;
}

export function sameVideoWatched(a: VideoWatched | undefined, b: VideoWatched | undefined): boolean {
  const left = Object.entries(a ?? {});
  const right = b ?? {};
  return left.length === Object.keys(right).length &&
    left.every(([id, entry]) => right[id]?.percent === entry.percent && right[id]?.updatedAt === entry.updatedAt);
}

/** Validates the stored JSON; invalid entries are dropped. */
export function decodeVideoWatched(raw: unknown): VideoWatched | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return undefined;
  }
  const decoded: VideoWatched = {};
  for (const [id, record] of Object.entries(raw as Record<string, unknown>)) {
    if (!record || typeof record !== "object") continue;
    const { percent, updatedAt } = record as Record<string, unknown>;
    if (typeof percent === "number" && Number.isFinite(percent) && typeof updatedAt === "string" &&
        Number.isFinite(Date.parse(updatedAt))) {
      decoded[id] = { percent: clampPercent(percent), updatedAt: new Date(updatedAt).toISOString() };
    }
  }
  return Object.keys(decoded).length ? decoded : undefined;
}

/** A new patch when `percent` beats what is saved, otherwise null. */
export function watchedPatch(
  current: VideoWatched | undefined,
  id: string,
  percent: number,
  now: Date,
): VideoWatched | null {
  const next = clampPercent(percent);
  if (next <= (current?.[id]?.percent ?? 0)) {
    return null;
  }
  return { [id]: { percent: next, updatedAt: now.toISOString() } };
}

/**
 * Watched share by coverage: the duration is split in buckets and each second
 * played marks its bucket, so skipping ahead does not count as watched.
 */
export class WatchedBuckets {
  private readonly seen = new Set<number>();

  mark(time: number, duration: number): void {
    if (!Number.isFinite(time) || !Number.isFinite(duration) || duration <= 0 || time < 0) {
      return;
    }
    this.seen.add(Math.min(WATCH_BUCKETS - 1, Math.floor((time / duration) * WATCH_BUCKETS)));
  }

  /** The very end of the video counts as the last bucket. */
  markEnd(): void {
    this.seen.add(WATCH_BUCKETS - 1);
  }

  get percent(): number {
    return clampPercent((this.seen.size / WATCH_BUCKETS) * 100);
  }
}
