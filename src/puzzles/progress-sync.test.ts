import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PUZZLE_PROGRESS_KEY } from "../lib/local-cache.ts";
import { emptyProgress, normalizeProgress } from "./engine.ts";
import {
  hydratePuzzleProgress,
  mergePuzzleProgress,
  PUZZLE_PROGRESS_OWNER_KEY,
  submitPuzzleAttempt,
  type ServerPuzzleAttempt,
} from "./progress.ts";
import type { PuzzleProgress } from "./types.ts";

// SIG-887: merge harness mirrors src/lib/local-cache.test.ts — a Map-backed
// localStorage is installed after the imports so module init sees no browser.
const storage = new Map<string, string>();

function installWindow(): void {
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
}

installWindow();

function progress(overrides: Partial<PuzzleProgress>): PuzzleProgress {
  return { ...emptyProgress(), ...overrides };
}

describe("mergePuzzleProgress", () => {
  it("takes the max for rating, xp, solved, failed, bestStreak and rushBest", () => {
    const local = progress({
      rating: 1500,
      xp: 100,
      solved: 10,
      failed: 2,
      bestStreak: 5,
      rushBest: 7,
    });
    const remote = progress({
      rating: 1400,
      xp: 300,
      solved: 4,
      failed: 9,
      bestStreak: 8,
      rushBest: 3,
    });
    const merged = mergePuzzleProgress(local, remote, null, null);
    assert.equal(merged.rating, 1500);
    assert.equal(merged.xp, 300);
    assert.equal(merged.solved, 10);
    assert.equal(merged.failed, 9);
    assert.equal(merged.bestStreak, 8);
    assert.equal(merged.rushBest, 7);
  });

  it("takes streak and daily from the side with the most recent updated_at (remote newer)", () => {
    const local = progress({ streak: 2, daily: "2026-10-01" });
    const remote = progress({ streak: 6, daily: "2026-10-04" });
    const merged = mergePuzzleProgress(
      local,
      remote,
      "2026-10-04T12:00:00.000Z",
      "2026-10-01T12:00:00.000Z",
    );
    assert.equal(merged.streak, 6);
    assert.equal(merged.daily, "2026-10-04");
  });

  it("takes streak and daily from the side with the most recent updated_at (local newer)", () => {
    const local = progress({ streak: 9, daily: "2026-10-05" });
    const remote = progress({ streak: 1, daily: "2026-10-02" });
    const merged = mergePuzzleProgress(
      local,
      remote,
      "2026-10-02T12:00:00.000Z",
      "2026-10-05T12:00:00.000Z",
    );
    assert.equal(merged.streak, 9);
    assert.equal(merged.daily, "2026-10-05");
  });

  it("without timestamps prefers remote daily and keeps local streak", () => {
    const local = progress({ streak: 4, daily: "2026-10-01" });
    const remote = progress({ streak: 7, daily: "2026-10-04" });
    const merged = mergePuzzleProgress(local, remote, null, null);
    assert.equal(merged.streak, 4);
    assert.equal(merged.daily, "2026-10-04");
  });

  it("keeps a newer local daily when only the account timestamp is known", () => {
    const local = progress({ streak: 0, daily: "2026-10-05" });
    const remote = progress({ streak: 7, daily: "2026-10-04" });
    const merged = mergePuzzleProgress(
      local,
      remote,
      "2026-10-04T12:00:00.000Z",
      null,
    );
    assert.equal(merged.streak, 7);
    assert.equal(merged.daily, "2026-10-05");
  });

  it("takes the account streak when only the account timestamp is known", () => {
    const local = progress({ streak: 0, daily: "2026-10-01" });
    const remote = progress({ streak: 7, daily: "2026-10-04" });
    const merged = mergePuzzleProgress(
      local,
      remote,
      "2026-10-04T12:00:00.000Z",
      null,
    );
    assert.equal(merged.streak, 7);
    assert.equal(merged.daily, "2026-10-04");
  });

  it("unions history deduped by id, sorted by at desc", () => {
    const local = progress({
      history: [
        { id: "a", mode: "rated", success: true, at: 100, delta: 10 },
        { id: "b", mode: "rated", success: true, at: 200, delta: 12 },
      ],
    });
    const remote = progress({
      history: [
        { id: "b", mode: "rated", success: false, at: 150, delta: -8 },
        { id: "c", mode: "streak", success: true, at: 300, delta: 0 },
      ],
    });
    const merged = mergePuzzleProgress(local, remote, null, null);
    assert.deepEqual(
      merged.history.map((entry) => entry.id),
      ["c", "b", "a"],
    );
    // The surviving "b" is the newest write for that id (at 200) — the
    // whole winning entry, not just its timestamp.
    assert.deepEqual(
      merged.history.find((entry) => entry.id === "b"),
      { id: "b", mode: "rated", success: true, at: 200, delta: 12 },
    );
  });

  it("caps history through normalizeProgress", () => {
    const localHistory = Array.from({ length: 20 }, (_, index) => ({
      id: `local-${index}`,
      mode: "rated" as const,
      success: true,
      at: 1000 + index,
      delta: 1,
    }));
    const remoteHistory = Array.from({ length: 20 }, (_, index) => ({
      id: `remote-${index}`,
      mode: "rated" as const,
      success: true,
      at: 2000 + index,
      delta: 1,
    }));
    const merged = mergePuzzleProgress(
      progress({ history: localHistory }),
      progress({ history: remoteHistory }),
      null,
      null,
    );
    assert.equal(merged.history.length, 20);
    assert.equal(merged.history[0]?.at, 2019);
  });

  it("prefers the account side when both timestamps tie", () => {
    const local = progress({ streak: 2, daily: "2026-10-01" });
    const remote = progress({ streak: 6, daily: "2026-10-04" });
    const merged = mergePuzzleProgress(
      local,
      remote,
      "2026-10-03T12:00:00.000Z",
      "2026-10-03T12:00:00.000Z",
    );
    assert.equal(merged.streak, 6);
    assert.equal(merged.daily, "2026-10-04");
  });

  it("is idempotent on normalized progress across timestamp shapes", () => {
    const normalized = normalizeProgress(
      progress({
        rating: 1500,
        xp: 90,
        solved: 5,
        failed: 1,
        streak: 4,
        bestStreak: 6,
        rushBest: 3,
        daily: "2026-10-04",
        history: [
          { id: "c", mode: "streak", success: true, at: 300, delta: 0 },
          { id: "b", mode: "rated", success: true, at: 200, delta: 12 },
          { id: "a", mode: "rated", success: false, at: 100, delta: -8 },
        ],
      }),
    );
    const shapes: Array<[string | null, string | null]> = [
      ["2026-10-04T12:00:00.000Z", "2026-10-03T12:00:00.000Z"],
      ["2026-10-04T12:00:00.000Z", null],
      [null, "2026-10-03T12:00:00.000Z"],
      [null, null],
    ];
    for (const [remoteUpdatedAt, localUpdatedAt] of shapes) {
      assert.deepEqual(
        mergePuzzleProgress(normalized, normalized, remoteUpdatedAt, localUpdatedAt),
        normalized,
      );
    }
  });

  it("is a fixed point: merging a merge result with itself changes nothing", () => {
    const a = progress({
      rating: 1400,
      streak: 1,
      daily: "2026-10-01",
      history: [{ id: "a", mode: "rated", success: true, at: 100, delta: 10 }],
    });
    const b = progress({
      rating: 1500,
      streak: 6,
      daily: "2026-10-04",
      history: [
        { id: "a", mode: "rated", success: false, at: 50, delta: -8 },
        { id: "b", mode: "streak", success: true, at: 300, delta: 0 },
      ],
    });
    const remoteUpdatedAt = "2026-10-04T12:00:00.000Z";
    const localUpdatedAt = "2026-10-01T12:00:00.000Z";
    const merged = mergePuzzleProgress(a, b, remoteUpdatedAt, localUpdatedAt);
    assert.deepEqual(
      mergePuzzleProgress(merged, merged, remoteUpdatedAt, localUpdatedAt),
      merged,
    );
    assert.deepEqual(
      mergePuzzleProgress(merged, merged, remoteUpdatedAt, null),
      merged,
    );
  });

  it("merges motifs per theme by max attempts and stays idempotent", () => {
    const local = progress({
      motifs: {
        fork: { attempts: 5, solved: 4, timedAttempts: 5, totalMs: 40_000, recent: "11110" },
        pin: { attempts: 9, solved: 3, timedAttempts: 0, totalMs: 0, recent: "000000000" },
      },
    });
    const remote = progress({
      motifs: {
        fork: { attempts: 12, solved: 6, timedAttempts: 12, totalMs: 96_000, recent: "1010101010" },
        skewer: { attempts: 3, solved: 3, timedAttempts: 3, totalMs: 9_000, recent: "111" },
      },
    });
    const merged = mergePuzzleProgress(local, remote, null, null);
    // Per theme the entry with more attempts wins.
    assert.deepEqual(merged.motifs.fork, remote.motifs.fork);
    assert.deepEqual(merged.motifs.pin, local.motifs.pin);
    assert.deepEqual(merged.motifs.skewer, remote.motifs.skewer);
    assert.deepEqual(mergePuzzleProgress(merged, merged, null, null), merged);
  });

  it("loads old progress without motifs as an empty table", () => {
    const raw = JSON.parse(JSON.stringify(progress({ solved: 4 })));
    delete raw.motifs;
    const loaded = normalizeProgress(raw);
    assert.deepEqual(loaded.motifs, {});
    const merged = mergePuzzleProgress(progress({ solved: 4 }), normalizeProgress(raw), null, null);
    assert.deepEqual(merged.motifs, {});
  });

  // SIG-1250: a corrupt motif on either side of a local/account merge repairs
  // on the merged result (the merge funnels through normalizeProgress), so the
  // dashboard shows "—" regardless of which side wins max-attempts. A later
  // timed attempt accumulates from zero, and re-merging is a fixed point.
  it("repairs corrupt motif totals from either merge side", () => {
    const corrupt = progress({
      motifs: {
        promotion: { attempts: 10, solved: 6, timedAttempts: 10, totalMs: 3_586_534_000_000, recent: "1111100000" },
      },
    });
    const clean = progress({
      motifs: {
        promotion: { attempts: 4, solved: 3, timedAttempts: 4, totalMs: 48_000, recent: "1110" },
      },
    });
    for (const [local, remote] of [[corrupt, clean], [clean, corrupt]] as const) {
      const merged = mergePuzzleProgress(local, remote, null, null);
      assert.deepEqual(merged.motifs.promotion, {
        attempts: 10,
        solved: 6,
        timedAttempts: 0,
        totalMs: 0,
        recent: "1111100000",
      });
      assert.deepEqual(mergePuzzleProgress(merged, merged, null, null), merged);
    }
  });
});

describe("hydratePuzzleProgress ownership", () => {
  it("drops foreign-owned local data instead of adopting it", async () => {
    storage.clear();
    storage.set(
      PUZZLE_PROGRESS_KEY,
      JSON.stringify(progress({ rating: 1600, streak: 5 })),
    );
    storage.set(PUZZLE_PROGRESS_OWNER_KEY, "user-a");
    const loaded = await hydratePuzzleProgress("user-b");
    assert.deepEqual(loaded, emptyProgress());
    assert.equal(storage.get(PUZZLE_PROGRESS_KEY) ?? null, null);
  });

  it("keeps unmarked anonymous data mergeable", async () => {
    storage.clear();
    storage.set(
      PUZZLE_PROGRESS_KEY,
      JSON.stringify(progress({ rating: 1600 })),
    );
    const loaded = await hydratePuzzleProgress("user-b");
    assert.equal(loaded.rating, 1600);
  });
});

describe("SIG-1734 submitPuzzleAttempt", () => {
  const attempt: ServerPuzzleAttempt = {
    puzzleId: "p1",
    mode: "rated",
    moves: ["e2e4"],
    ms: 1000,
    hinted: false,
    unrated: false,
    sessionScore: 1,
  };

  function fakeFetch(respond: (url: string, init?: RequestInit) => unknown): {
    impl: typeof fetch;
    calls: Array<{ url: string; init?: RequestInit }>;
  } {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const impl = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      calls.push({ url, init });
      return respond(url, init) as Response;
    }) as typeof fetch;
    return { impl, calls };
  }

  it("never calls the server for guests", async () => {
    await hydratePuzzleProgress(null);
    const { impl, calls } = fakeFetch(() => {
      throw new Error("must not be called");
    });
    assert.equal(await submitPuzzleAttempt(attempt, impl), null);
    assert.equal(calls.length, 0);
  });

  it("returns the normalized server progress on success", async () => {
    await hydratePuzzleProgress("user-sig1734");
    const { impl, calls } = fakeFetch(
      () =>
        new Response(JSON.stringify({ progress: { rating: 1416, xp: 24, solved: 1 } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    );
    const progress = await submitPuzzleAttempt(attempt, impl);
    assert.equal(progress?.rating, 1416);
    assert.equal(progress?.solved, 1);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.url, "/api/puzzles/attempt");
    assert.equal(calls[0]?.init?.method, "POST");
    assert.ok(calls[0]?.init?.signal instanceof AbortSignal, "a hung request must time out, not stall the chain");
    assert.deepEqual(JSON.parse(String(calls[0]?.init?.body)), attempt);
  });

  it("keeps local state (null) on http errors, bad shapes and network failures", async () => {
    await hydratePuzzleProgress("user-sig1734");
    const serverError = fakeFetch(() => new Response("no", { status: 503 }));
    assert.equal(await submitPuzzleAttempt(attempt, serverError.impl), null);
    const badShape = fakeFetch(
      () => new Response(JSON.stringify({ nope: true }), { status: 200 }),
    );
    assert.equal(await submitPuzzleAttempt(attempt, badShape.impl), null);
    // SIG-1734 review: a 200 with malformed progress must not be adopted —
    // normalizeProgress would turn it into an empty progress and wipe the
    // user's totals.
    for (const progress of [null, "nope", { rating: "high" }, { xp: 10 }]) {
      const malformed = fakeFetch(
        () => new Response(JSON.stringify({ progress }), { status: 200 }),
      );
      assert.equal(await submitPuzzleAttempt(attempt, malformed.impl), null, JSON.stringify(progress));
    }
    const offline = fakeFetch(() => {
      throw new Error("offline");
    });
    assert.equal(await submitPuzzleAttempt(attempt, offline.impl), null);
  });
});

describe("SIG-1268 history extras through merge", () => {
  it("keeps themes, time and rating when local and account histories merge", () => {
    const entry = { id: "p", mode: "rated" as const, success: true, at: 9, delta: 4, themes: ["fork" as const], ms: 3000, puzzleRating: 1300 };
    const old = { id: "q", mode: "rated" as const, success: false, at: 3, delta: -5 };
    const merged = mergePuzzleProgress({ ...emptyProgress(), history: [entry] }, { ...emptyProgress(), history: [old] });
    assert.deepEqual(merged.history, [entry, old]);
    assert.deepEqual(mergePuzzleProgress(merged, merged), merged);
  });
});
