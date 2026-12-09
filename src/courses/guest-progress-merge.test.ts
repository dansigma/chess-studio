import { DEFAULT_CATALOG_FIELDS } from "./catalog-fields.ts";
import assert from "node:assert/strict";
import { describe, it, mock } from "node:test";
import { prepareCourseMoves } from "./move-progress.ts";
import type { Course } from "./types.ts";

// SIG-1721: guest course progress must merge into the account after sign-up,
// not only after sign-in. The sign-up path differs only in how the session
// arrives (e-mail confirmation redirects back to the course `next`, where
// useCourseData hydrates with the new user id) — the merge itself is
// hydrateProgress(userId), exercised here against a mocked Supabase client
// (store-study-events.test.ts grain): guest rows saved to the browser while
// signed out are upserted to the new account on that first hydrate.

const USER_ID = "44444444-4444-4444-8444-444444444444";
const COURSE_ID = "11111111-1111-4111-8111-111111111111";

let progressUpserts: Array<Record<string, unknown>[]> = [];
let moveInserts: Array<Record<string, unknown>> = [];

function selectQuery(data: unknown) {
  const query: Record<string, unknown> = {};
  query.select = () => query;
  query.eq = () => query;
  query.maybeSingle = async () => ({ data, error: null });
  query.then = (
    onFulfilled?: (value: { data: unknown; error: null }) => unknown,
    onRejected?: (reason: unknown) => unknown,
  ) => Promise.resolve({ data: data ?? [], error: null }).then(onFulfilled, onRejected);
  return query;
}

mock.module("@/src/lib/supabase/client.ts", {
  namedExports: {
    createBrowserSupabase: () => ({
      from(table: string) {
        if (table === "course_progress") {
          return {
            select: () => selectQuery([]),
            upsert: async (rows: Record<string, unknown>[]) => {
              progressUpserts.push(rows);
              return { error: null };
            },
          };
        }
        if (table === "course_move_progress") {
          return {
            select: () => selectQuery(null),
            insert: async (row: Record<string, unknown>) => {
              moveInserts.push(row);
              return { error: null };
            },
            update: () => selectQuery(null),
          };
        }
        if (table === "course_study_events") {
          return { insert: async () => ({ error: null }) };
        }
        return selectQuery([]);
      },
    }),
  },
});

// Map-backed localStorage, like store.test.ts: the signed-out guest saves
// must land in the browser cache for the later account hydrate to merge.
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

const { hydrateProgress, loadProgress, progressSource, resetCourseProgressState, saveVariationProgress } =
  await import("./store.ts");

function makeCourse(): Course {
  return {
    id: COURSE_ID,
    slug: "guest-merge-course",
    title: "Guest Merge",
    summary: "",
    theme: "openings",
    color: "white",
    chapters: [
      { id: "chapter", title: "Chapter", variations: [{ id: "line", title: "Line", pgn: "1. e4 e5 2. Nf3 *" }] },
    ],
    status: "published",
    accessTier: "free",
    priceCents: null,
    ...DEFAULT_CATALOG_FIELDS,
  };
}

describe("guest course progress merge after sign-up (SIG-1721)", () => {
  it("uploads browser-only progress and move schedules under the new account", async () => {
    storage.clear();
    progressUpserts = [];
    moveInserts = [];
    resetCourseProgressState();
    const course = makeCourse();
    const [first, second] = prepareCourseMoves(course, {}).lines.line;

    // Guest studies without an account: everything stays in this browser.
    await hydrateProgress(null);
    await saveVariationProgress("line", { step: 3, learned: true }, course, {
      mode: "learn",
      answers: { [first]: 0, [second]: 1 },
    });
    assert.equal(progressUpserts.length, 0);
    assert.equal(moveInserts.length, 0);
    assert.equal(loadProgress(course).line.learned, true);

    // The new account lands back on the course after e-mail confirmation;
    // its first hydrate merges the guest copy into the account.
    await hydrateProgress(USER_ID);

    assert.equal(progressUpserts.length, 1);
    assert.equal(progressUpserts[0].length, 1);
    assert.equal(progressUpserts[0][0].user_id, USER_ID);
    assert.equal(progressUpserts[0][0].variation_id, "line");
    assert.equal(progressUpserts[0][0].step, 3);
    assert.equal(progressUpserts[0][0].learned, true);
    assert.equal(progressUpserts[0][0].course_id, COURSE_ID);

    assert.equal(moveInserts.length, 1);
    assert.equal(moveInserts[0].user_id, USER_ID);
    assert.equal(moveInserts[0].course_key, COURSE_ID);
    const uploaded = moveInserts[0].data as {
      lines: Record<string, string[]>;
      moves: Record<string, { mistakeCount: number }>;
    };
    assert.deepEqual(uploaded.lines.line, [first, second]);
    assert.equal(uploaded.moves[first].mistakeCount, 0);
    assert.equal(uploaded.moves[second].mistakeCount, 1);

    assert.equal(progressSource(), "account");
    const merged = loadProgress(course).line;
    assert.equal(merged.learned, true);
    assert.deepEqual(merged.studentMoves?.map((move) => move.progress?.mistakeCount), [0, 1]);

    resetCourseProgressState();
  });
});
