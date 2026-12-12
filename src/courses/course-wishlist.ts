// SIG-1796: save-for-later course wishlist.
//
// Guests keep the saved course ids in this browser immediately (no account
// needed to save). On the first signed-in hydrate the guest list union-merges
// into the account's `course_wishlist` rows — union, never overwriting or
// deleting the remote side (the guest-progress-merge grain in store.ts /
// move-store.ts). Once a list is owner-marked for an account, that account's
// remote rows are authoritative on later hydrates, so an unsave made on
// another device is not resurrected by this browser's cache. A marked list
// belonging to a different account is dropped on sight (account switch), and
// a signed-out visitor never sees a signed-in user's marks.
//
// Remote writes are plain insert/delete under own-row RLS (see the
// course_wishlist migration); a duplicate-key insert counts as saved, and
// any other failure is reported to the caller, which rolls its optimistic
// local change back. A row whose course was unpublished or removed stays in
// the table (FK cascade only fires on course deletion) but never renders:
// the catalog only carries published courses, so the Saved filter simply
// doesn't match it.
import {
  COURSE_WISHLIST_KEY,
  COURSE_WISHLIST_PENDING_KEY,
  isCourseWishlistOwnedBy,
  readCourseWishlistOwner,
  readJsonCache,
  removeRawCache,
  writeRawCache,
  writeCourseWishlistOwner,
} from "../lib/local-cache";

type WishlistError = { code?: string; message?: string } | null;
type WishlistResult = { data: unknown; error: WishlistError };

/** Minimal structural shape of the course_wishlist client (enrollment.ts grain). */
export type CourseWishlistClient = {
  from(table: string): {
    select(cols: string): { eq(col: string, value: string): PromiseLike<WishlistResult> };
    insert(row: Record<string, string>): PromiseLike<{ error: WishlistError }>;
    delete(): {
      eq(col: string, value: string): {
        eq(col: string, value: string): PromiseLike<{ error: WishlistError }>;
      };
    };
  };
};

function asWishlistClient(client: unknown): CourseWishlistClient | null {
  return client ? (client as CourseWishlistClient) : null;
}

/** Trim, drop blanks/non-strings, dedupe (first occurrence wins). */
export function normalizeCourseWishlist(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const id = item.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/** Union merge: remote order first, then local-only ids in local order. */
export function mergeCourseWishlist(local: readonly string[], remote: readonly string[]): string[] {
  const remoteIds = normalizeCourseWishlist(remote);
  const seen = new Set(remoteIds);
  const out = [...remoteIds];
  for (const id of normalizeCourseWishlist(local)) {
    if (!seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

export function toggleSavedCourseId(saved: readonly string[], courseId: string): string[] {
  const ids = normalizeCourseWishlist(saved);
  return ids.includes(courseId) ? ids.filter((id) => id !== courseId) : [...ids, courseId];
}

export function readLocalCourseWishlist(): string[] {
  return normalizeCourseWishlist(readJsonCache<unknown>(COURSE_WISHLIST_KEY, []));
}

export function writeLocalCourseWishlist(saved: readonly string[], userId: string | null): void {
  if (userId) {
    writeCourseWishlistOwner(userId);
    if (readCourseWishlistOwner() !== userId) return;
  }
  writeRawCache(COURSE_WISHLIST_KEY, JSON.stringify(normalizeCourseWishlist(saved)));
  if (!userId) {
    removeRawCache(COURSE_WISHLIST_PENDING_KEY);
    writeCourseWishlistOwner(null);
  }
}

function dropLocalCourseWishlist(): void {
  removeRawCache(COURSE_WISHLIST_KEY);
  removeRawCache(COURSE_WISHLIST_PENDING_KEY);
  writeCourseWishlistOwner(null);
}

type WishlistInsert = "ok" | "gone" | "error";

async function insertWishlistRow(
  client: CourseWishlistClient,
  userId: string,
  courseId: string,
): Promise<WishlistInsert> {
  try {
    const { error } = await client
      .from("course_wishlist")
      .insert({ user_id: userId, course_id: courseId });
    if (!error || error.code === "23505") {
      // 23505: another tab/device saved it first — the row exists either way.
      return "ok";
    }
    // 23503 (course deleted) and 42501 (published-only insert check: the
    // course was unpublished since the guest saved it) are permanent — the
    // course has left the catalog, so the id disappears silently instead of
    // failing the merge (and warning) on every later hydrate.
    return error.code === "23503" || error.code === "42501" ? "gone" : "error";
  } catch {
    return "error";
  }
}

/**
 * One remote save/unsave for a signed-in user. Returns whether the account
 * copy now matches the request; the caller owns the optimistic local write
 * and its rollback.
 */
export async function persistCourseWishlistChange(
  client: unknown,
  userId: string | null,
  courseId: string,
  saved: boolean,
): Promise<boolean> {
  if (!userId) {
    return true;
  }
  const db = asWishlistClient(client);
  if (!db) {
    return false;
  }
  if (saved) {
    return (await insertWishlistRow(db, userId, courseId)) === "ok";
  }
  try {
    const { error } = await db
      .from("course_wishlist")
      .delete()
      .eq("user_id", userId)
      .eq("course_id", courseId);
    return !error;
  } catch {
    return false;
  }
}

async function fetchRemoteWishlist(
  client: CourseWishlistClient,
  userId: string,
): Promise<string[] | null> {
  try {
    const { data, error } = await client
      .from("course_wishlist")
      .select("course_id")
      .eq("user_id", userId);
    if (error || !Array.isArray(data)) {
      return null;
    }
    return normalizeCourseWishlist(
      data.map((row) =>
        row && typeof row === "object" ? (row as { course_id?: unknown }).course_id : null,
      ),
    );
  } catch {
    return null;
  }
}

/**
 * Resolve the effective saved list for this browser/account:
 * - guest: the local list (a previous account's marked list is dropped);
 * - signed-in, list already marked for this account: remote rows win;
 * - signed-in, unmarked guest list: union-merge into the account, uploading
 *   the local-only ids. Only those still pending are retried on next load.
 */
export async function hydrateCourseWishlist(
  client: unknown,
  userId: string | null,
  cancelled: () => boolean = () => false,
): Promise<{ saved: string[]; synced: boolean }> {
  if (!isCourseWishlistOwnedBy(userId)) {
    // Another account's marked list: never adopt it; a guest just gets an
    // empty list, a signed-in user falls through to their own remote rows.
    dropLocalCourseWishlist();
    if (!userId) {
      return { saved: [], synced: true };
    }
  }
  const local = readLocalCourseWishlist();
  if (!userId) {
    return { saved: local, synced: true };
  }
  // Claim guest saves before any await. Never leave remote ids in a guest
  // cache, even when only some of the uploads succeed.
  const pending = readCourseWishlistOwner() === userId
    ? normalizeCourseWishlist(readJsonCache<unknown>(COURSE_WISHLIST_PENDING_KEY, []))
        .filter((id) => local.includes(id))
    : local;
  writeCourseWishlistOwner(userId);
  // Private browsing or a full cache must not prevent account reads.
  // Never cache remote rows if the owner marker could not be stored.
  const canCache = readCourseWishlistOwner() === userId;
  if (canCache) writeRawCache(COURSE_WISHLIST_PENDING_KEY, JSON.stringify(pending));
  const stale = () => cancelled() || readCourseWishlistOwner() !== userId;
  const db = asWishlistClient(client);
  if (!db) return { saved: local, synced: false };
  const remote = await fetchRemoteWishlist(db, userId);
  if (remote === null) return { saved: local, synced: false };
  if (!canCache) return { saved: remote, synced: pending.length === 0 };
  if (stale()) return { saved: [], synced: false };
  const merged = mergeCourseWishlist(pending, remote);
  const remoteIds = new Set(remote);
  const retry: string[] = [];
  const kept: string[] = [];
  for (const courseId of merged) {
    if (remoteIds.has(courseId)) {
      kept.push(courseId);
      continue;
    }
    const outcome = await insertWishlistRow(db, userId, courseId);
    if (stale()) return { saved: [], synced: false };
    if (outcome === "ok") {
      kept.push(courseId);
    } else if (outcome === "error") {
      // Transient failure: keep the id locally and retry on the next hydrate.
      kept.push(courseId);
      retry.push(courseId);
    }
    // "gone": unpublished/removed since the guest saved it — drop silently.
  }
  writeLocalCourseWishlist(kept, userId);
  writeRawCache(COURSE_WISHLIST_PENDING_KEY, JSON.stringify(retry));
  return { saved: kept, synced: retry.length === 0 };
}
