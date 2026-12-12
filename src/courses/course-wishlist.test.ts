import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import {
  hydrateCourseWishlist,
  mergeCourseWishlist,
  normalizeCourseWishlist,
  persistCourseWishlistChange,
  readLocalCourseWishlist,
  toggleSavedCourseId,
  writeLocalCourseWishlist,
} from "./course-wishlist.ts";
import {
  COURSE_WISHLIST_KEY,
  COURSE_WISHLIST_OWNER_KEY,
  readCourseWishlistOwner,
} from "../lib/local-cache.ts";

// SIG-1796: guest saves land in localStorage immediately, union-merge into
// the account on sign-in (never overwriting remote), and a marked list is
// never adopted by another account. Map-backed localStorage, like
// guest-progress-merge.test.ts.
const storage = new Map<string, string>();
(globalThis as { window?: unknown }).window = {
  localStorage: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => {
      storage.set(key, String(value));
    },
    removeItem: (key: string) => {
      storage.delete(key);
    },
  },
};

const USER_A = "17960000-0000-4000-8000-000000000001";
const USER_B = "17960000-0000-4000-8000-000000000002";
const COURSE_1 = "11111111-1111-4111-8111-111111111111";
const COURSE_2 = "22222222-2222-4222-8222-222222222222";
const COURSE_3 = "33333333-3333-4333-8333-333333333333";

type FakeError = { code?: string; message?: string } | null;

function wishlistClient(options: {
  remote?: string[];
  selectError?: FakeError;
  insertError?: FakeError | ((row: Record<string, string>) => FakeError);
  deleteError?: FakeError;
} = {}) {
  const inserts: Array<Record<string, string>> = [];
  const deletes: Array<Record<string, string>> = [];
  const client = {
    from(table: string) {
      assert.equal(table, "course_wishlist");
      return {
        select: () => ({
          eq: async () => ({
            data: options.selectError ? null : (options.remote ?? []).map((course_id) => ({ course_id })),
            error: options.selectError ?? null,
          }),
        }),
        insert: async (row: Record<string, string>) => {
          inserts.push(row);
          const error = typeof options.insertError === "function" ? options.insertError(row) : options.insertError;
          return { error: error ?? null };
        },
        delete: () => ({
          eq: (userCol: string, userVal: string) => ({
            eq: async (courseCol: string, courseVal: string) => {
              deletes.push({ [userCol]: userVal, [courseCol]: courseVal });
              return { error: options.deleteError ?? null };
            },
          }),
        }),
      };
    },
  };
  return { client, inserts, deletes };
}

beforeEach(() => {
  storage.clear();
});

describe("normalize / merge / toggle (pure)", () => {
  it("normalizes: trims, drops blanks and non-strings, dedupes", () => {
    assert.deepEqual(normalizeCourseWishlist([" a ", "", "a", 7, null, "b"]), ["a", "b"]);
    assert.deepEqual(normalizeCourseWishlist("nope"), []);
    assert.deepEqual(normalizeCourseWishlist(null), []);
  });

  it("union-merges with remote order first and never drops a remote id", () => {
    assert.deepEqual(
      mergeCourseWishlist([COURSE_2, COURSE_1], [COURSE_3, COURSE_1]),
      [COURSE_3, COURSE_1, COURSE_2],
    );
    assert.deepEqual(mergeCourseWishlist([], [COURSE_1]), [COURSE_1]);
    assert.deepEqual(mergeCourseWishlist([COURSE_1], []), [COURSE_1]);
  });

  it("toggles ids in and out", () => {
    assert.deepEqual(toggleSavedCourseId([COURSE_1], COURSE_2), [COURSE_1, COURSE_2]);
    assert.deepEqual(toggleSavedCourseId([COURSE_1, COURSE_2], COURSE_1), [COURSE_2]);
  });
});

describe("local wishlist storage", () => {
  it("guest writes stay unmarked; account writes carry the owner", () => {
    writeLocalCourseWishlist([COURSE_1], null);
    assert.deepEqual(readLocalCourseWishlist(), [COURSE_1]);
    assert.equal(readCourseWishlistOwner(), null);
    writeLocalCourseWishlist([COURSE_1], USER_A);
    assert.equal(readCourseWishlistOwner(), USER_A);
    assert.equal(storage.get(COURSE_WISHLIST_OWNER_KEY), USER_A);
    assert.ok(storage.has(COURSE_WISHLIST_KEY));
  });
});

describe("hydrateCourseWishlist", () => {
  it("guest: returns the browser list untouched", async () => {
    writeLocalCourseWishlist([COURSE_1, COURSE_2], null);
    assert.deepEqual(await hydrateCourseWishlist(null, null), { saved: [COURSE_1, COURSE_2], synced: true });
  });

  it("guest: a previous account's marked list is dropped, not shown", async () => {
    writeLocalCourseWishlist([COURSE_1], USER_A);
    assert.deepEqual(await hydrateCourseWishlist(null, null), { saved: [], synced: true });
    assert.equal(storage.has(COURSE_WISHLIST_KEY), false);
  });

  it("sign-in: guest saves union-merge into the account, remote rows kept", async () => {
    writeLocalCourseWishlist([COURSE_1, COURSE_2], null);
    const { client, inserts } = wishlistClient({ remote: [COURSE_2, COURSE_3] });
    const result = await hydrateCourseWishlist(client, USER_A);
    assert.deepEqual(result, { saved: [COURSE_2, COURSE_3, COURSE_1], synced: true });
    // Only the guest-only id is uploaded; nothing remote is rewritten.
    assert.deepEqual(inserts, [{ user_id: USER_A, course_id: COURSE_1 }]);
    assert.equal(readCourseWishlistOwner(), USER_A);
    assert.deepEqual(readLocalCourseWishlist(), [COURSE_2, COURSE_3, COURSE_1]);
  });

  it("sign-in: a failed remote read keeps the guest list scoped for retry", async () => {
    writeLocalCourseWishlist([COURSE_1], null);
    const { client, inserts } = wishlistClient({ selectError: { code: "PGRST000", message: "down" } });
    assert.deepEqual(await hydrateCourseWishlist(client, USER_A), { saved: [COURSE_1], synced: false });
    assert.equal(inserts.length, 0);
    assert.equal(readCourseWishlistOwner(), USER_A);
  });

  it("sign-in: a failed merge retries only pending saves on the same account", async () => {
    writeLocalCourseWishlist([COURSE_1, COURSE_2], null);
    const { client } = wishlistClient({
      remote: [],
      insertError: (row) => (row.course_id === COURSE_2 ? { code: "500", message: "boom" } : null),
    });
    const result = await hydrateCourseWishlist(client, USER_A);
    assert.deepEqual(result.saved, [COURSE_1, COURSE_2]);
    assert.equal(result.synced, false);
    assert.equal(readCourseWishlistOwner(), USER_A);
    const retry = wishlistClient();
    await hydrateCourseWishlist(retry.client, USER_A);
    assert.deepEqual(retry.inserts, [{ user_id: USER_A, course_id: COURSE_2 }]);
  });

  it("never imports a partial merge into another account", async () => {
    writeLocalCourseWishlist([COURSE_1], null);
    const first = wishlistClient({ remote: [COURSE_2], insertError: { code: "500" } });
    await hydrateCourseWishlist(first.client, USER_A);
    const second = wishlistClient({ remote: [COURSE_3] });
    assert.deepEqual(await hydrateCourseWishlist(second.client, USER_B), { saved: [COURSE_3], synced: true });
    assert.deepEqual(second.inserts, []);
  });

  it("a late response cannot overwrite the next account's cache", async () => {
    const first = hydrateCourseWishlist(wishlistClient({ remote: [COURSE_1] }).client, USER_A);
    writeLocalCourseWishlist([COURSE_2], USER_B);
    await first;
    assert.equal(readCourseWishlistOwner(), USER_B);
    assert.deepEqual(readLocalCourseWishlist(), [COURSE_2]);
  });

  it("sign-in: ids whose course left the catalog drop silently (FK / unpublished RLS)", async () => {
    writeLocalCourseWishlist([COURSE_1, COURSE_2, COURSE_3], null);
    const { client } = wishlistClient({
      remote: [],
      insertError: (row) =>
        row.course_id === COURSE_1
          ? { code: "23503", message: "fk" }
          : row.course_id === COURSE_2
            ? { code: "42501", message: "rls" }
            : null,
    });
    assert.deepEqual(await hydrateCourseWishlist(client, USER_A), { saved: [COURSE_3], synced: true });
    assert.equal(readCourseWishlistOwner(), USER_A);
    assert.deepEqual(readLocalCourseWishlist(), [COURSE_3]);
  });

  it("signed-in: an already-marked list follows the remote rows (no resurrection)", async () => {
    // Local cache says COURSE_1 is saved, but the account unsaved it on
    // another device: the remote side wins and nothing is re-uploaded.
    writeLocalCourseWishlist([COURSE_1], USER_A);
    const { client, inserts } = wishlistClient({ remote: [COURSE_3] });
    assert.deepEqual(await hydrateCourseWishlist(client, USER_A), { saved: [COURSE_3], synced: true });
    assert.equal(inserts.length, 0);
    assert.deepEqual(readLocalCourseWishlist(), [COURSE_3]);
  });

  it("loads the account without caching private rows when the owner cannot be stored", async () => {
    const original = window.localStorage.setItem;
    window.localStorage.setItem = (key, value) => {
      if (key === COURSE_WISHLIST_OWNER_KEY) throw new Error("quota");
      original(key, value);
    };
    try {
      const { client } = wishlistClient({ remote: [COURSE_1] });
      assert.deepEqual(await hydrateCourseWishlist(client, USER_A), { saved: [COURSE_1], synced: true });
      writeLocalCourseWishlist([COURSE_1, COURSE_2], USER_A);
      assert.deepEqual(readLocalCourseWishlist(), []);
    } finally {
      window.localStorage.setItem = original;
    }
  });

  it("account switch: A's marked list is dropped and B gets B's remote rows", async () => {
    writeLocalCourseWishlist([COURSE_1], USER_A);
    const { client, inserts } = wishlistClient({ remote: [COURSE_2] });
    assert.deepEqual(await hydrateCourseWishlist(client, USER_B), { saved: [COURSE_2], synced: true });
    assert.deepEqual(inserts, [], "A's local ids must not upload into B's account");
    assert.equal(readCourseWishlistOwner(), USER_B);
  });
});

describe("persistCourseWishlistChange", () => {
  it("guest toggles never touch the client", async () => {
    const { client, inserts, deletes } = wishlistClient();
    assert.equal(await persistCourseWishlistChange(client, null, COURSE_1, true), true);
    assert.equal(inserts.length + deletes.length, 0);
  });

  it("inserts on save and treats a duplicate key as saved", async () => {
    const ok = wishlistClient();
    assert.equal(await persistCourseWishlistChange(ok.client, USER_A, COURSE_1, true), true);
    assert.deepEqual(ok.inserts, [{ user_id: USER_A, course_id: COURSE_1 }]);
    const dup = wishlistClient({ insertError: { code: "23505", message: "duplicate" } });
    assert.equal(await persistCourseWishlistChange(dup.client, USER_A, COURSE_1, true), true);
  });

  it("reports insert/delete failures so the caller can roll back", async () => {
    const badInsert = wishlistClient({ insertError: { code: "42501", message: "rls" } });
    assert.equal(await persistCourseWishlistChange(badInsert.client, USER_A, COURSE_1, true), false);
    const badDelete = wishlistClient({ deleteError: { code: "42501", message: "rls" } });
    assert.equal(await persistCourseWishlistChange(badDelete.client, USER_A, COURSE_1, false), false);
  });

  it("deletes on unsave with both keys scoped to the account", async () => {
    const { client, deletes } = wishlistClient();
    assert.equal(await persistCourseWishlistChange(client, USER_A, COURSE_1, false), true);
    assert.deepEqual(deletes, [{ user_id: USER_A, course_id: COURSE_1 }]);
  });
});
