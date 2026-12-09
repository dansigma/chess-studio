import { createBrowserSupabase } from "@/src/lib/supabase/client";
import {
  PUZZLE_PROGRESS_KEY,
  readJsonCache,
  readRawCache,
  removeRawCache,
  writeRawCache,
} from "../lib/local-cache";
import { mergeDays } from "./activity";
import { emptyProgress, normalizeProgress } from "./engine";
import type { MotifStat, PuzzleHistoryEntry, PuzzleMode, PuzzleProgress } from "./types";

let puzzleAccountUserId: string | null = null;
let puzzleOnAccount = false;

// SIG-887: owner marker mirroring the SIG-886 course-progress guard
// (src/lib/local-cache.ts). It lives here — not in local-cache.ts — so
// the rework stays inside the briefed files. Unmarked (anonymous trial /
// legacy) data stays mergeable; marked foreign data is dropped on sight
// so a hydrate racing ahead of the account-change purge can never adopt
// the previous account's progress into the next account's row.
export const PUZZLE_PROGRESS_OWNER_KEY = `${PUZZLE_PROGRESS_KEY}:owner`;

function readPuzzleProgressOwner(): string | null {
  const owner = readRawCache(PUZZLE_PROGRESS_OWNER_KEY);
  return owner === null || owner === "" ? null : owner;
}

function writePuzzleProgressOwner(userId: string | null): void {
  if (!userId) {
    if (readRawCache(PUZZLE_PROGRESS_OWNER_KEY) !== null) {
      removeRawCache(PUZZLE_PROGRESS_OWNER_KEY);
    }
    return;
  }
  writeRawCache(PUZZLE_PROGRESS_OWNER_KEY, userId);
}

function isPuzzleProgressOwnedBy(userId: string | null): boolean {
  const owner = readPuzzleProgressOwner();
  if (owner === null) {
    return true;
  }
  return owner === userId;
}

export function progressSource(): "account" | "browser" {
  return puzzleOnAccount ? "account" : "browser";
}

export function loadProgress(): PuzzleProgress {
  if (typeof window === "undefined") {
    return emptyProgress();
  }
  return normalizeProgress(readJsonCache<unknown>(PUZZLE_PROGRESS_KEY, null));
}

function writeLocalProgress(progress: PuzzleProgress): void {
  if (typeof window === "undefined") {
    return;
  }
  writeRawCache(PUZZLE_PROGRESS_KEY, JSON.stringify(progress));
}

export function mergePuzzleProgress(
  local: PuzzleProgress,
  remote: PuzzleProgress | null | undefined,
  remoteUpdatedAt?: string | null,
  localUpdatedAt?: string | null,
): PuzzleProgress {
  if (!remote) {
    return normalizeProgress(local);
  }
  // Idempotence holds for normalized inputs (history sorted by `at` desc
  // with unique ids): merge outputs always satisfy this, so merging a
  // merge result with itself is a fixed point. Raw inputs with unsorted
  // or duplicated history land on the same fixed point on re-merge.
  const remoteTime = remoteUpdatedAt ? Date.parse(remoteUpdatedAt) : Number.NaN;
  const localTime = localUpdatedAt ? Date.parse(localUpdatedAt) : Number.NaN;
  let streak: number;
  let daily: string;
  if (Number.isFinite(remoteTime) && Number.isFinite(localTime)) {
    // Ties resolve to the account side.
    if (remoteTime >= localTime) {
      streak = remote.streak;
      daily = remote.daily;
    } else {
      streak = local.streak;
      daily = local.daily;
    }
  } else if (Number.isFinite(remoteTime)) {
    // Only the account carries a write time (the app never persists the
    // local write time), so its streak is the fresher signal. The day
    // marker resolves by value instead: YYYY-MM-DD sorts chronologically,
    // which keeps a newer local daily from being rolled back by an older
    // account row.
    streak = remote.streak;
    daily = local.daily > remote.daily ? local.daily : remote.daily;
  } else {
    // No write time on either side: keep the device-local streak for
    // continuity and resolve the day marker by value.
    streak = local.streak;
    daily = local.daily > remote.daily ? local.daily : remote.daily;
  }
  const byId = new Map<string, PuzzleHistoryEntry>();
  for (const entry of [...local.history, ...remote.history]) {
    const prev = byId.get(entry.id);
    if (!prev || entry.at > prev.at) {
      byId.set(entry.id, entry);
    }
  }
  const history = [...byId.values()].sort((a, b) => b.at - a.at);
  // SIG-1103: motifs merge per theme by max attempts (ties keep the account
  // side, matching the streak/daily tie rule). Max is a fixed point, so
  // merging a merge result with itself is idempotent.
  const localMotifs = local.motifs ?? {};
  const remoteMotifs = remote.motifs ?? {};
  const motifs: Record<string, MotifStat> = {};
  for (const key of new Set([...Object.keys(localMotifs), ...Object.keys(remoteMotifs)])) {
    const l = localMotifs[key];
    const r = remoteMotifs[key];
    motifs[key] = !l ? r : !r ? l : r.attempts >= l.attempts ? r : l;
  }
  return normalizeProgress({
    rating: Math.max(local.rating, remote.rating),
    solved: Math.max(local.solved, remote.solved),
    failed: Math.max(local.failed, remote.failed),
    streak,
    bestStreak: Math.max(local.bestStreak, remote.bestStreak),
    rushBest: Math.max(local.rushBest, remote.rushBest),
    daily,
    xp: Math.max(local.xp, remote.xp),
    history,
    motifs,
    // SIG-1232: per-day max, never a sum (idempotent, no double counting).
    days: mergeDays(local.days, remote.days),
  });
}

export async function hydratePuzzleProgress(userId: string | null): Promise<PuzzleProgress> {
  const stored = loadProgress();
  // A hydrate racing ahead of the account-change purge must not merge
  // another user's local rows into this account. Unmarked data is the
  // anonymous trial (or legacy) and stays mergeable; marked foreign data
  // is dropped on sight so no later hydrate can adopt it.
  const owned = isPuzzleProgressOwnedBy(userId);
  const local = owned ? stored : emptyProgress();
  puzzleAccountUserId = userId;
  puzzleOnAccount = false;
  if (!owned) {
    removeRawCache(PUZZLE_PROGRESS_KEY);
    writePuzzleProgressOwner(null);
  }
  if (!userId) {
    return local;
  }
  const supabase = createBrowserSupabase();
  if (!supabase) {
    if (owned) {
      writePuzzleProgressOwner(userId);
    }
    return local;
  }
  try {
    const { data, error } = await supabase
      .from("puzzle_progress")
      .select("data, updated_at")
      .eq("user_id", userId)
      .maybeSingle();
    if (error) {
      return local;
    }
    // SIG-1734: signed-in progress is server-owned. The account row is the
    // source of truth — local data never merges into or uploads over it
    // (that merge is what let anyone write their own rating/XP). The first
    // server-scored attempt creates the row; until then the account starts
    // from empty progress. Guests (handled above) stay local-only.
    if (!data) {
      const fresh = emptyProgress();
      writeLocalProgress(fresh);
      puzzleOnAccount = true;
      writePuzzleProgressOwner(userId);
      return fresh;
    }
    const remote = normalizeProgress(data.data);
    writeLocalProgress(remote);
    puzzleOnAccount = true;
    writePuzzleProgressOwner(userId);
    return remote;
  } catch {
    return local;
  }
}

export async function saveProgress(progress: PuzzleProgress): Promise<void> {
  writeLocalProgress(progress);
  writePuzzleProgressOwner(puzzleAccountUserId);
  // SIG-1734: no direct account write. Signed-in progress reaches the server
  // only through submitPuzzleAttempt (the attempt route validates the move
  // sequence and computes rating/XP itself); this local write is the cache
  // and the guest/offline copy.
}

// SIG-1734: one scored attempt as the server route accepts it. `moves` are
// the solver's played UCI moves in order (a correct prefix on give-up, the
// played wrong move included on a miss). Rating, XP and the success flag are
// never sent — the server derives all three.
export type ServerPuzzleAttempt = {
  puzzleId: string;
  mode: PuzzleMode;
  moves: string[];
  ms: number | null;
  hinted: boolean;
  unrated: boolean;
  sessionScore: number;
  timeZone?: string;
};

// Submissions run through a serial chain in the scoring hook; a hung
// request must not stall every later attempt behind it.
const ATTEMPT_TIMEOUT_MS = 15_000;

export async function submitPuzzleAttempt(
  attempt: ServerPuzzleAttempt,
  fetchImpl: typeof fetch = fetch,
): Promise<PuzzleProgress | null> {
  if (!puzzleAccountUserId) {
    return null;
  }
  try {
    const response = await fetchImpl("/api/puzzles/attempt", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(attempt),
      signal: AbortSignal.timeout(ATTEMPT_TIMEOUT_MS),
    });
    if (!response.ok) {
      return null;
    }
    const payload: unknown = await response.json();
    if (!payload || typeof payload !== "object" || !("progress" in payload)) {
      return null;
    }
    // SIG-1734 review: a 200 with a malformed progress must never replace
    // local progress — normalizeProgress would turn garbage into an empty
    // progress and adopting it would wipe the user's totals. Require a
    // real object carrying a finite rating (the route always sends one).
    const candidate = (payload as { progress: unknown }).progress;
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
      return null;
    }
    const rating = (candidate as { rating?: unknown }).rating;
    if (typeof rating !== "number" || !Number.isFinite(rating)) {
      return null;
    }
    const progress = normalizeProgress(candidate);
    puzzleOnAccount = true;
    return progress;
  } catch {
    // The caller keeps its local state; the next attempt re-syncs.
    return null;
  }
}
