import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  COURSE_INDEX_KEY,
  COURSE_PROGRESS_KEY,
  COURSE_PROGRESS_OWNER_KEY,
  COURSE_WISHLIST_KEY,
  COURSE_WISHLIST_OWNER_KEY,
  CUSTOM_COURSES_KEY,
  PUZZLE_PROGRESS_KEY,
  REPERTOIRE_PROGRESS_KEY,
  REPERTOIRE_PROGRESS_OWNER_KEY,
  isCourseProgressOwnedBy,
  purgeUserLocalCaches,
  readCourseIndex,
  readCourseProgressOwner,
  readJsonCache,
  rememberCourses,
  removeRawCache,
  writeCourseProgressOwner,
  writeRawCache,
} from "./local-cache.ts";
import { hydrateProgress, loadProgress } from "../courses/store.ts";
import { useStudioStore } from "../store/studio-store.ts";

// SIG-886: per-user namespacing/purge of the studio's local caches.
// Behavioral criteria: (a) A's local data never enters account B;
// (b) anonymous -> login keeps merging the trial progress once;
// (c) A->signout->B and A->B direct leave B with none of A's data;
// (d) A logging back in recovers progress from remote (server-side;
// proven here up to the local-cache half: purge + rebuild).
//
// The store modules no-op without a browser window, so a Map-backed
// localStorage is installed here — after the imports, so module init
// sees no browser. node --test runs each file in its own process, so
// the stub cannot leak into other suites.
const storage = new Map<string, string>();
const writes: string[] = [];

function installWindow(): void {
  (globalThis as { window?: unknown }).window = {
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storage.set(key, String(value));
        writes.push(key);
      },
      removeItem: (key: string) => {
        storage.delete(key);
        writes.push(key);
      },
    },
  };
}

installWindow();

const USER_A = { id: "user-a", email: "a@example.com" };
const USER_B = { id: "user-b", email: "b@example.com" };

// SIG-1680: real progress on a current course always carries a courseId;
// entries without one are orphans from the removed built-in course and are
// dropped by hydrateProgress, so the fixtures below carry one.
const TRIAL = { v1: { step: 3, learned: false, courseId: "11111111-1111-4111-8111-111111111111" } };
const A_PROGRESS = { v9: { step: 5, learned: true, courseId: "22222222-2222-4222-8222-222222222222" } };

async function resetAll(): Promise<void> {
  storage.clear();
  writes.length = 0;
  useStudioStore.setState({ user: null });
  await hydrateProgress(null);
  storage.clear();
  writes.length = 0;
}

describe("purgeUserLocalCaches", () => {
  it("removes the local caches plus the owner markers", async () => {
    await resetAll();
    writeRawCache(COURSE_PROGRESS_KEY, JSON.stringify(A_PROGRESS));
    writeRawCache(CUSTOM_COURSES_KEY, JSON.stringify([{ id: "draft-a" }]));
    writeRawCache(COURSE_INDEX_KEY, JSON.stringify({ "draft-a": { slug: "draft-a", title: "Private draft" } }));
    writeRawCache(PUZZLE_PROGRESS_KEY, JSON.stringify({ rating: 1500 }));
    writeRawCache(REPERTOIRE_PROGRESS_KEY, JSON.stringify({ "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP:e7e5": { intervalDays: 6 } }));
    writeCourseProgressOwner("user-a");
    writeRawCache(REPERTOIRE_PROGRESS_OWNER_KEY, "user-a");
    // SIG-1796: the wishlist cache + its owner marker purge with the rest.
    writeRawCache(COURSE_WISHLIST_KEY, JSON.stringify(["11111111-1111-4111-8111-111111111111"]));
    writeRawCache(COURSE_WISHLIST_OWNER_KEY, "user-a");

    purgeUserLocalCaches();

    assert.equal(storage.get(COURSE_PROGRESS_KEY), undefined);
    assert.equal(storage.get(CUSTOM_COURSES_KEY), undefined);
    assert.equal(storage.get(COURSE_INDEX_KEY), undefined);
    assert.equal(storage.get(PUZZLE_PROGRESS_KEY), undefined);
    assert.equal(storage.get(COURSE_PROGRESS_OWNER_KEY), undefined);
    assert.equal(storage.get(REPERTOIRE_PROGRESS_KEY), undefined);
    assert.equal(storage.get(REPERTOIRE_PROGRESS_OWNER_KEY), undefined);
    assert.equal(storage.get(COURSE_WISHLIST_KEY), undefined);
    assert.equal(storage.get(COURSE_WISHLIST_OWNER_KEY), undefined);
  });

  it("writes nothing when the caches are already absent", async () => {
    await resetAll();
    writes.length = 0;
    purgeUserLocalCaches();
    assert.deepEqual(writes, []);
  });

  it("no-ops without a browser window", async () => {
    await resetAll();
    const globalWindow = (globalThis as { window?: unknown }).window;
    delete (globalThis as { window?: unknown }).window;
    try {
      purgeUserLocalCaches();
      writeCourseProgressOwner("user-a");
      assert.equal(readCourseProgressOwner(), null);
    } finally {
      (globalThis as { window?: unknown }).window = globalWindow;
    }
  });
});

describe("course progress owner guard", () => {
  it("treats unmarked (anonymous trial / legacy) data as mergeable by anyone", async () => {
    await resetAll();
    assert.equal(isCourseProgressOwnedBy(null), true);
    assert.equal(isCourseProgressOwnedBy("user-a"), true);
  });

  it("scopes marked data to its owner only", async () => {
    await resetAll();
    writeCourseProgressOwner("user-a");
    assert.equal(isCourseProgressOwnedBy("user-a"), true);
    assert.equal(isCourseProgressOwnedBy("user-b"), false);
    assert.equal(isCourseProgressOwnedBy(null), false);
  });

  it("clearing the owner (sign-out) returns the key to mergeable", async () => {
    await resetAll();
    writeCourseProgressOwner("user-a");
    writeCourseProgressOwner(null);
    assert.equal(readCourseProgressOwner(), null);
    assert.equal(isCourseProgressOwnedBy("user-b"), true);
  });
});

describe("SIG-1690 course index (id -> slug/title)", () => {
  it("rememberCourses writes once and reports a change only when the map changes", async () => {
    await resetAll();
    const course = { id: "course-1", slug: "alpha-course", title: "Alpha course" };
    assert.equal(rememberCourses([course]), true);
    assert.deepEqual(readCourseIndex(), { "course-1": { slug: "alpha-course", title: "Alpha course" } });

    writes.length = 0;
    assert.equal(rememberCourses([course]), false);
    assert.deepEqual(writes, []);

    // A renamed course overwrites its entry and merges with the rest.
    assert.equal(rememberCourses([{ ...course, title: "Alpha course, second edition" }]), true);
    assert.deepEqual(readCourseIndex(), { "course-1": { slug: "alpha-course", title: "Alpha course, second edition" } });
  });

  it("skips courses without an id or slug and drops malformed stored entries", async () => {
    await resetAll();
    assert.equal(rememberCourses([{ id: "", slug: "x", title: "X" }, { id: "c2", slug: "", title: "Y" }]), false);
    assert.equal(storage.get(COURSE_INDEX_KEY), undefined);

    writeRawCache(COURSE_INDEX_KEY, JSON.stringify({
      good: { slug: "good-course", title: "Good" },
      "no-slug": { slug: "", title: "No slug" },
      "no-title": { slug: "no-title" },
      junk: "nope",
    }));
    assert.deepEqual(readCourseIndex(), { good: { slug: "good-course", title: "Good" } });
  });
});

describe("SIG-886 flows (a)-(d)", () => {
  it("(a) A's local progress is never merged into B's account", async () => {
    await resetAll();
    // Supabase is unconfigured in this suite, so hydrate takes the
    // local-fallback path — the same path that used to upsert A's rows
    // under B's user_id once a client existed.
    writeRawCache(COURSE_PROGRESS_KEY, JSON.stringify(A_PROGRESS));
    writeCourseProgressOwner("user-a");

    const merged = await hydrateProgress("user-b");

    assert.deepEqual(merged, {});
    assert.deepEqual(loadProgress(), {});
  });

  it("(b) anonymous trial progress still merges once on login", async () => {
    await resetAll();
    writeRawCache(COURSE_PROGRESS_KEY, JSON.stringify(TRIAL));

    const merged = await hydrateProgress("user-b");

    assert.deepEqual(merged, TRIAL);
    assert.equal(readCourseProgressOwner(), "user-b");
  });

  it("(c) A->B direct purges every cache and the in-memory progress", async () => {
    await resetAll();
    useStudioStore.getState().setUser(USER_A);
    writeRawCache(COURSE_PROGRESS_KEY, JSON.stringify(A_PROGRESS));
    writeCourseProgressOwner("user-a");
    writeRawCache(CUSTOM_COURSES_KEY, JSON.stringify([{ id: "draft-a" }]));
    writeRawCache(PUZZLE_PROGRESS_KEY, JSON.stringify({ rating: 1500 }));
    await hydrateProgress("user-a");
    assert.deepEqual(loadProgress(), A_PROGRESS);

    useStudioStore.getState().setUser(USER_B);

    assert.equal(storage.get(COURSE_PROGRESS_KEY), undefined);
    assert.equal(storage.get(CUSTOM_COURSES_KEY), undefined);
    assert.equal(storage.get(PUZZLE_PROGRESS_KEY), undefined);
    assert.equal(storage.get(COURSE_PROGRESS_OWNER_KEY), undefined);
    assert.deepEqual(loadProgress(), {});
    assert.deepEqual(readJsonCache<unknown>(CUSTOM_COURSES_KEY, []), []);
  });

  it("(c) A->signout->B leaves B with none of A's data", async () => {
    await resetAll();
    useStudioStore.getState().setUser(USER_A);
    writeRawCache(COURSE_PROGRESS_KEY, JSON.stringify(A_PROGRESS));
    writeCourseProgressOwner("user-a");
    writeRawCache(CUSTOM_COURSES_KEY, JSON.stringify([{ id: "draft-a" }]));
    writeRawCache(PUZZLE_PROGRESS_KEY, JSON.stringify({ rating: 1500 }));
    await hydrateProgress("user-a");

    useStudioStore.getState().setUser(null);

    assert.equal(storage.get(COURSE_PROGRESS_KEY), undefined);
    assert.equal(storage.get(CUSTOM_COURSES_KEY), undefined);
    assert.equal(storage.get(PUZZLE_PROGRESS_KEY), undefined);
    assert.deepEqual(loadProgress(), {});

    // B signs in afterwards: null -> B runs no reset, but there is
    // nothing left to leak, and B's own writes stamp B as owner.
    useStudioStore.getState().setUser(USER_B);
    const merged = await hydrateProgress("user-b");
    assert.deepEqual(merged, {});
    removeRawCache(CUSTOM_COURSES_KEY);
    void merged;
  });

  it("(d) the local cache rebuilds for the signing-in account", async () => {
    await resetAll();
    useStudioStore.getState().setUser(USER_A);
    await hydrateProgress("user-a");
    useStudioStore.getState().setUser(USER_B);

    const merged = await hydrateProgress("user-b");
    assert.deepEqual(merged, {});
    // Remote rows are untouched by the purge; the hydrate writes the
    // merged (here: empty-remote) progress back under B's ownership so
    // the next login recovers it from remote first.
    assert.equal(readCourseProgressOwner(), "user-b");
  });

  it("null -> account sign-in preserves guest work (no purge)", async () => {
    await resetAll();
    writeRawCache(COURSE_PROGRESS_KEY, JSON.stringify(TRIAL));
    writes.length = 0;

    useStudioStore.getState().setUser(USER_B);

    assert.deepEqual(readJsonCache(COURSE_PROGRESS_KEY, {}), TRIAL);
    const merged = await hydrateProgress("user-b");
    assert.deepEqual(merged, TRIAL);
  });
});
