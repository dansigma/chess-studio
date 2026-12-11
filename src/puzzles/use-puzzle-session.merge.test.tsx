// SIG-1780 (PR #809 OCR r6/r7): a mergeLocalSeenToAccount rejection is
// isolated to the LOCAL seen set (loadSeenIds fallback, r7 — not an empty
// set, which would drop the local seen ledger from `exclude` and could
// re-serve seen puzzles) — it must not reject the init Promise.all, discard
// the already-resolved progress hydrate, or surface as loadError.
import assert from "node:assert/strict";
import { after, before, beforeEach, mock, test } from "node:test";
import { setupDom, teardownDom } from "../test-utils/dom.ts";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { compilePuzzle, emptyProgress, type CompiledPuzzle } from "./engine.ts";

const { PUZZLE_CATALOG } = await import("./catalog.ts");
const PUZZLE = compilePuzzle(PUZZLE_CATALOG[0]!);
const SEEN_PUZZLE = compilePuzzle(PUZZLE_CATALOG[1]!);

const ctl = {
  loaded: { ...emptyProgress(), rating: 1500, xp: 42 },
  catalog: [PUZZLE] as CompiledPuzzle[],
  mergeCalls: 0,
  // Local seen ledger the merge-failure fallback must preserve (OCR r7).
  localSeen: [] as string[],
  excludeCalls: [] as string[][],
};

const fakeSupabase = {
  auth: {
    getSession: async () => ({ data: { session: { user: { id: "user-1" } } }, error: null }),
    getUser: async () => ({ data: { user: { id: "user-1" } }, error: null }),
  },
};

mock.module("../lib/supabase/client.ts", {
  namedExports: {
    createBrowserSupabase: () => fakeSupabase,
  },
});

mock.module("../chess/move-sound.ts", {
  namedExports: {
    playMoveSound: () => {},
    playSuccessSound: () => {},
    playErrorSound: () => {},
  },
});

const realProgress = await import("./progress.ts");
mock.module("./progress.ts", {
  namedExports: {
    ...realProgress,
    hydratePuzzleProgress: async () => ctl.loaded,
  },
});

const realSeen = await import("./seen.ts");
mock.module("./seen.ts", {
  namedExports: {
    ...realSeen,
    mergeLocalSeenToAccount: async () => {
      ctl.mergeCalls += 1;
      throw new Error("seen merge boom");
    },
    loadSeenIds: () => new Set(ctl.localSeen),
    recordSeen: () => {},
  },
});

mock.module("./puzzle-client.ts", {
  namedExports: {
    loadPuzzleCatalog: async (options?: { exclude?: string[] }) => {
      ctl.excludeCalls.push(options?.exclude ?? []);
      return ctl.catalog;
    },
  },
});

mock.module("../lib/mistake-exercises-store.ts", {
  namedExports: {
    dueExercises: () => [],
    hydrateExercises: async () => ({}),
    recordAttempt: (map: unknown) => map,
    saveExercises: async () => {},
  },
});

const { usePuzzleSession } = await import("./use-puzzle-session.ts");
const { usePuzzleScoring } = await import("./use-puzzle-scoring.ts");

before(() => setupDom());
after(async () => {
  await teardownDom();
});

beforeEach(() => {
  cleanup();
  window.localStorage.clear();
  ctl.loaded = { ...emptyProgress(), rating: 1500, xp: 42 };
  ctl.catalog = [SEEN_PUZZLE, PUZZLE];
  ctl.mergeCalls = 0;
  ctl.localSeen = [SEEN_PUZZLE.id];
  ctl.excludeCalls = [];
});

test("usePuzzleSession hydrates progress and shows a puzzle when the seen merge rejects (no loadError)", async () => {
  const { result } = renderHook(() => {
    const scoring = usePuzzleScoring("rated");
    const session = usePuzzleSession({ mode: "rated", theme: null, sound: false, scoring });
    return session;
  });

  await waitFor(() => {
    assert.ok(result.current.puzzle, "expected a puzzle to be shown");
  });

  assert.equal(ctl.mergeCalls, 1);
  // Progress hydrate landed despite the merge rejection...
  assert.equal(result.current.progress, ctl.loaded);
  // OCR r7: the fallback kept the local seen ledger — the already-seen
  // puzzle was sent as excluded on every catalog call and never re-served.
  assert.ok(ctl.excludeCalls.length >= 1);
  assert.ok(ctl.excludeCalls.every((ids) => ids.includes(SEEN_PUZZLE.id)));
  assert.equal(result.current.puzzle?.id, PUZZLE.id);
  // ...and the failure did not become a load error.
  assert.equal(result.current.loadError, false);
});
