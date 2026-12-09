import { DEFAULT_CATALOG_FIELDS } from "./catalog-fields.ts";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { COURSE_PROGRESS_KEY, CUSTOM_COURSES_KEY, readRawCache, writeRawCache } from "../lib/local-cache.ts";
import { prepareCourseMoves } from "./move-progress.ts";
import {
  hydrateProgress,
  loadProgress,
  parseContentChapters,
  progressRow,
  readLocalCustomCourses,
  removeLocalCustomDraft,
  resetCourseProgressState,
  saveVariationProgress,
  setCourseLinePaused,
  toLocalDraftCourse,
} from "./store.ts";
import type { Course } from "./types.ts";

// SIG-882: removeLocalCustomDraft reports whether browser storage reflects
// the removal, so the admin import flow can warn instead of silently
// diverging React state from localStorage.
//
// The store modules no-op without a browser window, so a Map-backed
// localStorage is installed here — after the imports, so module init
// sees no browser. node --test runs each file in its own process, so
// the stub cannot leak into other suites.
const storage = new Map<string, string>();

let setItemImpl = (key: string, value: string): void => {
  storage.set(key, String(value));
};
let removeItemImpl = (key: string): void => {
  storage.delete(key);
};

function installWindow(): void {
  (globalThis as { window?: unknown }).window = {
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => setItemImpl(key, value),
      removeItem: (key: string) => removeItemImpl(key),
    },
  };
}

installWindow();

function makeDraft(id: string): Course {
  return {
    id,
    slug: `slug-${id.slice(0, 8)}`,
    title: `title ${id.slice(0, 8)}`,
    summary: "",
    theme: "openings",
    color: "white",
    chapters: [],
    status: "draft",
    accessTier: "free",
    priceCents: null,
    ...DEFAULT_CATALOG_FIELDS,
  };
}

// Valid v4 UUIDs for the isCourseId gate in toLocalDraftCourse.
const DRAFT_A = "11111111-1111-4111-8111-111111111111";
const DRAFT_B = "22222222-2222-4222-8222-222222222222";

function resetStorage(): void {
  storage.clear();
  setItemImpl = (key, value) => {
    storage.set(key, String(value));
  };
  removeItemImpl = (key) => {
    storage.delete(key);
  };
}

function seed(...drafts: Course[]): void {
  writeRawCache(CUSTOM_COURSES_KEY, JSON.stringify(drafts));
}

// SIG-1717: the public lesson parser strips source PGN headers (FEN/SetUp
// kept), so an already-published course stops exposing e.g. a third-party
// [Site ...] without a database rewrite. Author reads use parseChapters
// and keep the originals (covered by the junk-entries test below).
describe("parseContentChapters (SIG-1717)", () => {
  it("strips source headers from the gated lesson content", () => {
    const fen = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1";
    const chapters = parseContentChapters([{
      id: "c1",
      title: "Sicilian",
      variations: [{
        id: "v1",
        title: "Alapin",
        pgn: `[Site "Chessly.com"]\n[Event "Chessly"]\n[FEN "${fen}"]\n[SetUp "1"]\n\n1... c5 {Alapin} *`,
      }],
    }]);
    assert.equal(chapters[0].variations[0].pgn, `[FEN "${fen}"]\n[SetUp "1"]\n\n1... c5 {Alapin} *`);
  });
});

describe("removeLocalCustomDraft", () => {
  it("persists the removal and returns true when other drafts remain", () => {
    resetStorage();
    seed(makeDraft(DRAFT_A), makeDraft(DRAFT_B));

    assert.equal(removeLocalCustomDraft(DRAFT_A), true);
    assert.deepEqual(
      readLocalCustomCourses().map((course) => course.id),
      [DRAFT_B],
    );
  });

  it("deletes the key and returns true when the last draft is removed", () => {
    resetStorage();
    seed(makeDraft(DRAFT_A));

    assert.equal(removeLocalCustomDraft(DRAFT_A), true);
    assert.equal(readRawCache(CUSTOM_COURSES_KEY), null);
  });

  it("returns false when the storage write throws", () => {
    resetStorage();
    seed(makeDraft(DRAFT_A), makeDraft(DRAFT_B));
    setItemImpl = () => {
      throw new Error("quota exceeded");
    };

    assert.equal(removeLocalCustomDraft(DRAFT_A), false);
    assert.deepEqual(
      readLocalCustomCourses().map((course) => course.id),
      [DRAFT_A, DRAFT_B],
    );
  });

  it("returns false when the storage write silently does not persist", () => {
    resetStorage();
    seed(makeDraft(DRAFT_A), makeDraft(DRAFT_B));
    // writeRawCache swallows storage errors by design, so a no-op setItem
    // only surfaces through the read-back verification.
    setItemImpl = () => {};

    assert.equal(removeLocalCustomDraft(DRAFT_A), false);
  });

  it("returns false when removing the last draft does not clear the key", () => {
    resetStorage();
    seed(makeDraft(DRAFT_A));
    removeItemImpl = () => {
      throw new Error("storage blocked");
    };

    assert.equal(removeLocalCustomDraft(DRAFT_A), false);
    assert.notEqual(readRawCache(CUSTOM_COURSES_KEY), null);
  });

  it("returns true without a browser window", () => {
    resetStorage();
    const globalWindow = (globalThis as { window?: unknown }).window;
    delete (globalThis as { window?: unknown }).window;
    try {
      assert.equal(removeLocalCustomDraft(DRAFT_A), true);
    } finally {
      (globalThis as { window?: unknown }).window = globalWindow;
    }
  });

  it("returns true when the id is not stored", () => {
    resetStorage();
    seed(makeDraft(DRAFT_A));

    assert.equal(removeLocalCustomDraft("missing"), true);
    assert.deepEqual(
      readLocalCustomCourses().map((course) => course.id),
      [DRAFT_A],
    );
  });
});

describe("readLocalCustomCourses validation", () => {
  it("returns [] for non-array, null, and malformed top-level values", () => {
    for (const raw of ['{"id":"x"}', "null", '"text"', "42"]) {
      resetStorage();
      writeRawCache(CUSTOM_COURSES_KEY, raw);
      assert.deepEqual(readLocalCustomCourses(), []);
    }
    resetStorage();
    writeRawCache(CUSTOM_COURSES_KEY, JSON.stringify([null, 42, "text", []]));
    assert.deepEqual(readLocalCustomCourses(), []);
  });

  it("drops rows with garbage ids and keeps valid drafts", () => {
    resetStorage();
    writeRawCache(
      CUSTOM_COURSES_KEY,
      JSON.stringify([{ ...makeDraft(DRAFT_A), id: "draft-a" }, makeDraft(DRAFT_B)]),
    );

    assert.deepEqual(
      readLocalCustomCourses().map((course) => course.id),
      [DRAFT_B],
    );
  });

  it("drops rows with bad theme or color", () => {
    resetStorage();
    const badTheme = { ...makeDraft(DRAFT_A), theme: "blitz" };
    const badColor = { ...makeDraft(DRAFT_B), color: "green" };
    const missingTheme = { ...makeDraft(DRAFT_A) };
    delete (missingTheme as { theme?: unknown }).theme;
    writeRawCache(CUSTOM_COURSES_KEY, JSON.stringify([badTheme, badColor, missingTheme]));

    assert.deepEqual(readLocalCustomCourses(), []);
  });

  it("coerces missing or non-string text fields to empty strings", () => {
    resetStorage();
    const loose = {
      id: DRAFT_A,
      theme: "openings",
      color: "white",
      slug: 42,
      title: null,
      summary: { html: "x" },
      chapters: [],
    };
    writeRawCache(CUSTOM_COURSES_KEY, JSON.stringify([loose]));

    assert.deepEqual(readLocalCustomCourses(), [
      { ...makeDraft(DRAFT_A), slug: "", title: "", summary: "", publishedAt: null },
    ]);
  });

  it("cleans junk chapter entries via parseChapters", () => {
    resetStorage();
    const draft = {
      ...makeDraft(DRAFT_A),
      chapters: [
        null,
        { id: "c-1", title: "One", variations: [{ id: "v-1", title: "Line", pgn: "1. e4 e5" }, null] },
        { id: "c-bad", title: 42 },
      ],
    };
    writeRawCache(CUSTOM_COURSES_KEY, JSON.stringify([draft]));

    assert.deepEqual(readLocalCustomCourses(), [
      {
        ...makeDraft(DRAFT_A),
        publishedAt: null,
        chapters: [{ id: "c-1", title: "One", variations: [{ id: "v-1", title: "Line", pgn: "1. e4 e5" }] }],
      },
    ]);
  });

  it("keeps optional cover, video, builtin, and publishedAt passthroughs", () => {
    resetStorage();
    const draft = {
      ...makeDraft(DRAFT_A),
      coverUrl: "https://example.com/cover.png",
      videoUrl: 42,
      builtin: true,
      publishedAt: null,
    };
    writeRawCache(CUSTOM_COURSES_KEY, JSON.stringify([draft]));

    assert.deepEqual(readLocalCustomCourses(), [
      { ...makeDraft(DRAFT_A), coverUrl: "https://example.com/cover.png", builtin: true, publishedAt: null },
    ]);
  });

  it("defaults status/tier on legacy rows and validates present values (SIG-1050)", () => {
    resetStorage();
    const legacy = { id: DRAFT_A, theme: "openings", color: "white", chapters: [] };
    const paid = {
      ...makeDraft(DRAFT_B),
      status: "in_review",
      accessTier: "paid",
      priceCents: 1990,
      authorName: "Coach Ana",
      reviewNote: "Looks good",
    };
    const garbage = { ...makeDraft(DRAFT_A), status: "live", accessTier: "gold", priceCents: -5 };
    writeRawCache(CUSTOM_COURSES_KEY, JSON.stringify([legacy, paid, garbage]));
    const [legacyCourse, paidCourse, garbageCourse] = readLocalCustomCourses();
    assert.equal(legacyCourse?.status, "draft");
    assert.equal(legacyCourse?.accessTier, "free");
    assert.equal(legacyCourse?.priceCents, null);
    assert.equal(paidCourse?.status, "in_review");
    assert.equal(paidCourse?.accessTier, "paid");
    assert.equal(paidCourse?.priceCents, 1990);
    assert.equal(paidCourse?.authorName, "Coach Ana");
    assert.equal(paidCourse?.reviewNote, "Looks good");
    assert.equal(garbageCourse?.status, "draft");
    assert.equal(garbageCourse?.accessTier, "free");
    assert.equal(garbageCourse?.priceCents, null);
  });

  it("toLocalDraftCourse keeps catalog fields and reads bad ones fail-open (SIG-1349)", () => {
    const base = { id: DRAFT_A, theme: "openings", color: "white", chapters: [] };
    const kept = toLocalDraftCourse({ ...base, level: "advanced", language: "en", eloMin: 1200, eloMax: 1800, durationMinutes: 90 });
    assert.equal(kept?.level, "advanced");
    assert.equal(kept?.language, "en");
    assert.equal(kept?.eloMin, 1200);
    assert.equal(kept?.eloMax, 1800);
    assert.equal(kept?.durationMinutes, 90);
    const garbage = toLocalDraftCourse({ ...base, level: "expert", language: "fr", eloMin: 1200, durationMinutes: "x" });
    assert.equal(garbage?.level, "beginner");
    assert.equal(garbage?.language, "pt-br");
    assert.equal(garbage?.eloMin, null);
    assert.equal(garbage?.eloMax, null);
    assert.equal(garbage?.durationMinutes, null);
  });

  it("toLocalDraftCourse returns null for non-objects", () => {
    assert.equal(toLocalDraftCourse(null), null);
    assert.equal(toLocalDraftCourse([]), null);
    assert.equal(toLocalDraftCourse("text"), null);
  });
});

describe("progressRow", () => {
  const progress = {
    step: 2,
    learned: true,
    reviewLevel: 1,
    reviewDueAt: "2026-01-01T04:00:00.000Z",
    lastReviewedAt: "2026-01-01T00:00:00.000Z",
  };

  it("carries course_id and the review fields for a DB course", () => {
    const row = progressRow("u1", "v1", progress, makeDraft(DRAFT_A));
    assert.equal(row.course_id, DRAFT_A);
    assert.equal(row.review_level, 1);
    assert.equal(row.review_due_at, "2026-01-01T04:00:00.000Z");
    assert.equal(row.last_reviewed_at, "2026-01-01T00:00:00.000Z");
  });

  it("sends a null course_id for a built-in course", () => {
    const row = progressRow("u1", "v1", progress, { ...makeDraft("seed"), builtin: true });
    assert.equal(row.course_id, null);
  });

  it("omits course_id and absent review fields so stored values are not clobbered", () => {
    const row = progressRow("u1", "v1", { step: 0, learned: false });
    assert.ok(!("course_id" in row));
    assert.ok(!("review_level" in row));
  });
});

it("restores guest move schedules and the Learn frontier after reloading", async () => {
  resetStorage();
  resetCourseProgressState();
  const course = {
    ...makeDraft(DRAFT_A),
    chapters: [{ id: "chapter", title: "Chapter", variations: [{ id: "line", title: "Line", pgn: "1. e4 e5 2. Nf3 *" }] }],
  };
  const [first, second] = prepareCourseMoves(course, {}).lines.line;
  await hydrateProgress(null);
  await saveVariationProgress("line", { step: 1, learned: false }, course, { mode: "learn", answers: { [first]: 0 } });
  await saveVariationProgress("line", { step: 3, learned: true }, course, { mode: "learn", answers: { [second]: 0 } });
  await saveVariationProgress("line", { step: 1, learned: false }, course, { mode: "learn", answers: { [first]: 2 } });

  resetCourseProgressState();
  await hydrateProgress(null);
  const restored = loadProgress(course);
  assert.equal(restored.line.step, 3);
  assert.equal(restored.line.learned, true);
  assert.deepEqual(restored.line.studentMoves?.map((move) => move.progress?.mistakeCount), [2, 0]);
  assert.equal(loadProgress().line.step, 3);
  resetCourseProgressState();
});

it("shows the new move schedule right after a save, before the account write ends", async () => {
  resetStorage();
  resetCourseProgressState();
  const course = {
    ...makeDraft(DRAFT_A),
    chapters: [{ id: "chapter", title: "Chapter", variations: [{ id: "line", title: "Line", pgn: "1. e4 e5 2. Nf3 *" }] }],
  };
  const [first, second] = prepareCourseMoves(course, {}).lines.line;
  await hydrateProgress(null);
  void saveVariationProgress("line", { step: 3, learned: true }, course, { mode: "learn", answers: { [first]: 0, [second]: 0 } });
  const moves = loadProgress(course).line.studentMoves;
  assert.ok(moves?.every((move) => move.progress?.reviewDueAt));
  resetCourseProgressState();
});


it("SIG-1680: hydrate drops orphan legacy progress and keeps current-course progress", async () => {
  resetStorage();
  resetCourseProgressState();
  const kept = {
    step: 2,
    learned: true,
    courseId: DRAFT_A,
    reviewLevel: 1,
    reviewDueAt: "2026-12-01T00:00:00Z",
    lastReviewedAt: null,
    updatedAt: "2026-12-01T00:00:00Z",
  };
  writeRawCache(
    COURSE_PROGRESS_KEY,
    JSON.stringify({
      // Removed built-in Caro-Kann demo course: no courseId anywhere.
      "advance-c3": { step: 3, learned: true, reviewDueAt: "2026-12-01T00:00:00Z" },
      kept,
    }),
  );
  await hydrateProgress(null);
  assert.deepEqual(loadProgress(), { kept });
  // Signed out, the browser copy is cleaned right away too.
  assert.deepEqual(JSON.parse(readRawCache(COURSE_PROGRESS_KEY) ?? "{}"), { kept });
  resetCourseProgressState();
});

it("restores a pause and resume from browser progress after reloading", async () => {
  resetStorage();
  resetCourseProgressState();
  const course: Course = {
    ...makeDraft(DRAFT_A),
    chapters: [{ id: "chapter", title: "Chapter", variations: [{ id: "line", title: "Line", pgn: "1. e4 *" }] }],
  };
  await hydrateProgress(null);
  await setCourseLinePaused(course, "line", true);
  resetCourseProgressState();
  await hydrateProgress(null);
  assert.equal(loadProgress(course).line.paused, true);
  await setCourseLinePaused(course, "line", false);
  resetCourseProgressState();
  await hydrateProgress(null);
  assert.equal(loadProgress(course).line.paused, undefined);
});
