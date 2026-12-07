import { DEFAULT_CATALOG_FIELDS } from "./catalog-fields.ts";
import assert from "node:assert/strict";
import { describe, it, mock } from "node:test";
import { prepareCourseMoves } from "./move-progress.ts";
import type { StudyEventRow } from "./study-events.ts";
import type { Course } from "./types.ts";

// SIG-1687: saveVariationProgress records one batched study-event insert per
// answered move for a signed-in student on a non-builtin course, and that
// write is fire-and-forget so it can never delay or break the progress save.
// The browser Supabase client is mocked (CourseView.test.tsx grain) and the
// store is imported dynamically afterwards so it sees the mocked factory.
// node --test runs each file in its own process, so the mock cannot leak.

const USER_ID = "33333333-3333-4333-8333-333333333333";
const COURSE_ID = "11111111-1111-4111-8111-111111111111";

type StudyInsertResult = { error: { message: string } | null };

let studyInserts: StudyEventRow[][] = [];
let progressUpserts = 0;
let studyInsertImpl: () => Promise<StudyInsertResult> = async () => ({ error: null });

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
        if (table === "course_study_events") {
          return {
            insert: (rows: StudyEventRow[]) => {
              studyInserts.push([...rows]);
              return studyInsertImpl();
            },
          };
        }
        if (table === "course_progress") {
          return {
            select: () => selectQuery([]),
            upsert: async () => {
              progressUpserts += 1;
              return { error: null };
            },
          };
        }
        if (table === "course_move_progress") {
          return {
            select: () => selectQuery(null),
            insert: async () => ({ error: null }),
            update: () => selectQuery(null),
          };
        }
        if (table === "course_enrollments") {
          return {
            insert: async () => ({ error: null }),
            update: () => ({ eq: () => ({ eq: () => ({ is: async () => ({ data: null, error: null }) }) }) }),
          };
        }
        return selectQuery([]);
      },
    }),
  },
});

// Map-backed localStorage, like store.test.ts: the store's browser cache
// writes no-op without a window, and the signed-in paths exercise them.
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

const { hydrateProgress, resetCourseProgressState, saveVariationProgress } = await import("./store.ts");

function makeCourse(overrides: Partial<Course> = {}): Course {
  return {
    id: COURSE_ID,
    slug: "study-events-course",
    title: "Study Events",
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
    ...overrides,
  };
}

async function signIn(userId: string | null): Promise<void> {
  studyInserts = [];
  progressUpserts = 0;
  studyInsertImpl = async () => ({ error: null });
  storage.clear();
  resetCourseProgressState();
  await hydrateProgress(userId);
}

describe("saveVariationProgress study events (SIG-1687)", () => {
  it("inserts one batched row per answered move for a signed-in, non-builtin course", async () => {
    const course = makeCourse();
    const [first, second] = prepareCourseMoves(course, {}).lines.line;
    await signIn(USER_ID);

    const saved = await saveVariationProgress("line", { step: 1, learned: false }, course, {
      mode: "train",
      answers: { [first]: 2, [second]: 0 },
    });

    assert.equal(saved, null);
    assert.equal(progressUpserts, 1);
    assert.equal(studyInserts.length, 1);
    assert.deepEqual(studyInserts[0], [
      { user_id: USER_ID, course_id: COURSE_ID, variation_id: "line", move_key: first, mode: "train", mistakes: 2 },
      { user_id: USER_ID, course_id: COURSE_ID, variation_id: "line", move_key: second, mode: "train", mistakes: 0 },
    ]);
  });

  it("inserts nothing when signed out", async () => {
    const course = makeCourse();
    const [first] = prepareCourseMoves(course, {}).lines.line;
    await signIn(null);

    const saved = await saveVariationProgress("line", { step: 1, learned: false }, course, {
      mode: "learn",
      answers: { [first]: 0 },
    });

    assert.equal(saved, null);
    assert.equal(studyInserts.length, 0);
  });

  it("inserts nothing for a builtin course", async () => {
    const course = makeCourse({ builtin: true });
    const [first] = prepareCourseMoves(course, {}).lines.line;
    await signIn(USER_ID);

    const saved = await saveVariationProgress("line", { step: 1, learned: false }, course, {
      mode: "review",
      answers: { [first]: 1 },
    });

    assert.equal(saved, null);
    assert.equal(studyInserts.length, 0);
  });

  it("inserts nothing without a result", async () => {
    const course = makeCourse();
    await signIn(USER_ID);

    const saved = await saveVariationProgress("line", { step: 1, learned: false }, course);

    assert.equal(saved, null);
    assert.equal(progressUpserts, 1);
    assert.equal(studyInserts.length, 0);
  });

  it("still saves progress when the study-events insert returns an error", async () => {
    const course = makeCourse();
    const [first] = prepareCourseMoves(course, {}).lines.line;
    await signIn(USER_ID);
    studyInsertImpl = async () => ({ error: { message: "boom" } });
    const warn = mock.method(console, "warn", () => {});
    try {
      const saved = await saveVariationProgress("line", { step: 1, learned: false }, course, {
        mode: "learn",
        answers: { [first]: 0 },
      });

      assert.equal(saved, null);
      assert.equal(progressUpserts, 1);
      assert.equal(studyInserts.length, 1);
    } finally {
      warn.mock.restore();
    }
  });

  it("still saves progress when the study-events insert rejects", async () => {
    const course = makeCourse();
    const [first] = prepareCourseMoves(course, {}).lines.line;
    await signIn(USER_ID);
    studyInsertImpl = async () => {
      throw new Error("network down");
    };
    const warn = mock.method(console, "warn", () => {});
    try {
      const saved = await saveVariationProgress("line", { step: 1, learned: false }, course, {
        mode: "learn",
        answers: { [first]: 0 },
      });

      assert.equal(saved, null);
      assert.equal(progressUpserts, 1);
      assert.equal(studyInserts.length, 1);
    } finally {
      warn.mock.restore();
    }
  });

  it("does not delay the progress save when the study-events insert never settles", async () => {
    const course = makeCourse();
    const [first] = prepareCourseMoves(course, {}).lines.line;
    await signIn(USER_ID);
    studyInsertImpl = () => new Promise<StudyInsertResult>(() => {});

    const saved = await Promise.race([
      saveVariationProgress("line", { step: 1, learned: false }, course, {
        mode: "learn",
        answers: { [first]: 0 },
      }),
      new Promise<string>((resolve) => setTimeout(() => resolve("timed-out"), 1000)),
    ]);

    assert.equal(saved, null);
    assert.equal(progressUpserts, 1);
    assert.equal(studyInserts.length, 1);
  });
});
