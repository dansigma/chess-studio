import assert from "node:assert/strict";
import test from "node:test";
import { Chess } from "chess.js";
import {
  clearCourseStudyImport,
  fenFromShareSearch,
  readCourseStudyImport,
  shareBoardUrl,
  writeCourseStudyImport,
} from "./share-board.ts";

const E4 = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1";

test("a share link points at the studio with the position", () => {
  const url = shareBoardUrl("http://localhost:3000", `  ${E4}  `);
  assert.equal(url, `http://localhost:3000/studio?fen=${encodeURIComponent(E4).replaceAll("%20", "+")}`);
  assert.equal(fenFromShareSearch(new URL(url).search), new Chess(E4).fen());
});

test("a bad share link does not open a position", () => {
  assert.equal(fenFromShareSearch(""), null);
  assert.equal(fenFromShareSearch("?fen=not-a-position"), null);
});

function stubSessionStorage(store: Map<string, string>, failing = false) {
  const storage = {
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    setItem: (key: string, value: string) => {
      if (failing) {
        throw new Error("storage unavailable");
      }
      store.set(key, String(value));
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
  };
  Object.defineProperty(globalThis, "window", {
    value: { sessionStorage: storage },
    configurable: true,
    writable: true,
  });
  return () => {
    // @ts-expect-error cleanup the node:test DOM stub
    delete globalThis.window;
  };
}

test("a course study import round-trips through session storage", () => {
  const store = new Map<string, string>();
  const restore = stubSessionStorage(store);
  try {
    const payload = {
      title: "Caro-Kann — Advance",
      pgn: '[Event "Course"]\n\n1. e4 c6 2. d4 d5 { Main line } *',
      atFen: new Chess().fen(),
    };
    assert.equal(writeCourseStudyImport(payload), true);
    assert.deepEqual(readCourseStudyImport(), payload);
    clearCourseStudyImport();
    assert.equal(readCourseStudyImport(), null);
  } finally {
    restore();
  }
});

test("a puzzle study import keeps its kind; courses stay kind-less", () => {
  const store = new Map<string, string>();
  const restore = stubSessionStorage(store);
  try {
    const puzzle = { title: "Puzzle", pgn: "1. e4 *", kind: "puzzle" as const };
    writeCourseStudyImport(puzzle);
    assert.deepEqual(readCourseStudyImport(), puzzle);
    writeCourseStudyImport({ title: "Course", pgn: "1. e4 *" });
    assert.deepEqual(readCourseStudyImport(), { title: "Course", pgn: "1. e4 *" });
  } finally {
    restore();
  }
});

test("a malformed course study import reads as null", () => {
  const store = new Map<string, string>([["chess-studio:course-import", "not-json{"]]);
  const restore = stubSessionStorage(store);
  try {
    assert.equal(readCourseStudyImport(), null);
  } finally {
    restore();
  }
});

test("a wrongly shaped course study import reads as null", () => {
  const store = new Map<string, string>([
    ["chess-studio:course-import", JSON.stringify({ title: "", pgn: "1. e4 *" })],
  ]);
  const restore = stubSessionStorage(store);
  try {
    assert.equal(readCourseStudyImport(), null);
  } finally {
    restore();
  }
});

test("a course study import without storage does not throw", () => {
  const store = new Map<string, string>();
  const restore = stubSessionStorage(store, true);
  try {
    assert.equal(
      writeCourseStudyImport({ title: "Course", pgn: "1. e4 *" }),
      false,
    );
  } finally {
    restore();
  }
});

test("SIG-1646: the play and repertoire intents round-trip with their fields", () => {
  const store = new Map<string, string>();
  const restore = stubSessionStorage(store);
  try {
    const play = { title: "T", pgn: "*", atFen: E4, orientation: "black" as const, intent: "play" as const };
    assert.ok(writeCourseStudyImport(play));
    assert.deepEqual(readCourseStudyImport(), play);
    const repertoire = {
      title: "R", pgn: "1. e4 *", pgns: ["1. e4 *", "1. d4 *"], orientation: "white" as const, intent: "repertoire" as const,
    };
    assert.ok(writeCourseStudyImport(repertoire));
    assert.deepEqual(readCourseStudyImport(), repertoire);
  } finally {
    restore();
  }
});

const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const START_KEY = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -";

function courseExplorePayload() {
  return {
    courseId: "course-1",
    courseSlug: "caro",
    courseTitle: "Caro",
    color: "white" as const,
    roots: [{ startFen: START_FEN, pgn: "1. e4 *" }],
    model: {
      lines: { a: { id: "a", chapterId: "ch1", chapterTitle: "One", title: "A" } },
      fenByPosition: { [START_KEY]: START_FEN },
      children: { [START_KEY]: [`${START_KEY}:e2e4`] },
      edges: {
        [`${START_KEY}:e2e4`]: {
          key: `${START_KEY}:e2e4`, from: START_KEY, to: START_KEY, uci: "e2e4", san: "e4",
          toFen: START_FEN, student: true, status: "notLearned" as const,
          lines: [{ lineId: "a", frame: 0 }],
        },
      },
      roots: [START_KEY],
      rootLines: { [START_KEY]: ["a"] },
    },
  };
}

test("SIG-1794: a course-explore handoff round-trips its merged tree", () => {
  const store = new Map<string, string>();
  const restore = stubSessionStorage(store);
  try {
    const payload = {
      title: "Caro", pgn: "1. e4 *", orientation: "white" as const,
      intent: "course-explore" as const, courseExplore: courseExplorePayload(),
    };
    assert.ok(writeCourseStudyImport(payload));
    assert.deepEqual(readCourseStudyImport(), payload);
  } finally {
    restore();
  }
});

test("SIG-1794: reject broken graph references and invalid frame indices", () => {
  const restore = stubSessionStorage(new Map());
  try {
    for (const mutate of [
      (model: ReturnType<typeof courseExplorePayload>["model"]) => { model.roots[0] = "unknown"; },
      (model: ReturnType<typeof courseExplorePayload>["model"]) => { model.children[START_KEY][0] = "missing"; },
      (model: ReturnType<typeof courseExplorePayload>["model"]) => { Object.values(model.edges)[0].lines[0].lineId = "missing"; },
      ...[-1, 0.5].map(frame => (model: ReturnType<typeof courseExplorePayload>["model"]) => {
        Object.values(model.edges)[0].lines[0].frame = frame;
      }),
    ]) {
      const courseExplore = courseExplorePayload();
      mutate(courseExplore.model);
      assert.ok(writeCourseStudyImport({ title: "Caro", pgn: "1. e4 *", intent: "course-explore", courseExplore }));
      assert.equal(readCourseStudyImport()?.intent, "analyze");
    }
  } finally {
    restore();
  }
});

test("SIG-1794: a malformed course-explore payload falls back to a plain analysis handoff", () => {
  const store = new Map<string, string>();
  const restore = stubSessionStorage(store);
  try {
    assert.ok(writeCourseStudyImport({
      title: "Caro", pgn: "1. e4 *", intent: "course-explore",
      courseExplore: { courseSlug: "caro" } as never,
    }));
    const read = readCourseStudyImport();
    assert.equal(read?.intent, "analyze");
    assert.equal(read?.courseExplore, undefined);
  } finally {
    restore();
  }
});

test("SIG-1646: an incomplete play or repertoire handoff is rejected", () => {
  const store = new Map<string, string>();
  const restore = stubSessionStorage(store);
  try {
    writeCourseStudyImport({ title: "T", pgn: "*", intent: "play", orientation: "white" });
    assert.equal(readCourseStudyImport(), null, "play needs a position");
    writeCourseStudyImport({ title: "T", pgn: "1. e4 *", intent: "repertoire" });
    assert.equal(readCourseStudyImport(), null, "repertoire needs a side");
    writeCourseStudyImport({ title: "T", pgn: "1. e4 *", intent: "analyze", atFen: E4 });
    assert.equal(readCourseStudyImport()?.intent, "analyze");
  } finally {
    restore();
  }
});
