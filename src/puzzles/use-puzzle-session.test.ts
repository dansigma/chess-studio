import assert from "node:assert/strict";
import test from "node:test";
import { PUZZLE_CATALOG } from "./catalog.ts";
import { compilePuzzle, dailyPuzzle, playUci, type CompiledPuzzle } from "./engine.ts";
import {
  RUSH_STRIKES,
  buildScrubFrames,
  capExcludeIds,
  clock,
  elapsedMs,
  loadWindowedCatalog,
  loadWindowStages,
  nextSessionScore,
  nextViewPly,
  pickPuzzle,
  ratingWindowRequests,
  resolveSessionUserId,
  rushAfterMiss,
} from "./use-puzzle-session";

const template = compilePuzzle(PUZZLE_CATALOG[0]);

function candidate(id: string, rating: number): CompiledPuzzle {
  return { ...template, id, rating, themes: [] };
}

function withRandom(value: number, run: () => void) {
  const original = Math.random;
  Math.random = () => value;
  try {
    run();
  } finally {
    Math.random = original;
  }
}

test("clock formats remaining rush time as m:ss", () => {
  assert.equal(clock(0), "0:00");
  assert.equal(clock(9), "0:09");
  assert.equal(clock(59), "0:59");
  assert.equal(clock(60), "1:00");
  assert.equal(clock(125), "2:05");
  assert.equal(clock(180), "3:00");
});

test("nextSessionScore bumps on a solve and holds on a miss", () => {
  assert.equal(nextSessionScore(true, 0), 1);
  assert.equal(nextSessionScore(true, 4), 5);
  assert.equal(nextSessionScore(false, 4), 4);
});

test("rushAfterMiss ends the session on the third miss or at zero seconds", () => {
  assert.deepEqual(rushAfterMiss(0, 120), { strikes: 1, over: false });
  assert.deepEqual(rushAfterMiss(1, 120), { strikes: 2, over: false });
  assert.deepEqual(rushAfterMiss(RUSH_STRIKES - 1, 120), { strikes: RUSH_STRIKES, over: true });
  assert.deepEqual(rushAfterMiss(0, 0), { strikes: 1, over: true });
  assert.deepEqual(rushAfterMiss(1, 0), { strikes: 2, over: true });
});

test("pickPuzzle delegates the daily mode to the date-keyed daily puzzle", () => {
  const puzzles = PUZZLE_CATALOG.slice(0, 10).map(compilePuzzle);
  const picked = pickPuzzle(puzzles, "daily", null, { rating: 1200 }, 0, new Set());
  assert.equal(picked?.id, dailyPuzzle(puzzles, Date.now())?.id);
});

test("pickPuzzle returns null when nothing is rankable", () => {
  assert.equal(pickPuzzle([], "rated", null, { rating: 1200 }, 0, new Set()), null);
});

test("pickPuzzle prefers the closest rating and skips excluded puzzles", () => {
  const puzzles = [candidate("a", 1200), candidate("b", 1300), candidate("c", 1400)];
  withRandom(0, () => {
    assert.equal(pickPuzzle(puzzles, "rated", null, { rating: 1200 }, 0, new Set())?.id, "a");
    assert.equal(pickPuzzle(puzzles, "rated", null, { rating: 1200 }, 0, new Set(["a"]))?.id, "b");
    assert.equal(pickPuzzle(puzzles, "rated", null, { rating: 1200 }, 0, new Set(["a", "b"]))?.id, "c");
  });
});

test("pickPuzzle samples only the four closest puzzles", () => {
  const puzzles = [1200, 1300, 1400, 1500, 1600, 1700].map((rating, index) =>
    candidate(`p${index}`, rating),
  );
  withRandom(0.99, () => {
    assert.equal(pickPuzzle(puzzles, "rated", null, { rating: 1200 }, 0, new Set())?.id, "p3");
  });
  withRandom(0, () => {
    assert.equal(pickPuzzle(puzzles, "rated", null, { rating: 1200 }, 0, new Set())?.id, "p0");
  });
});

test("pickPuzzle shifts the target by mode and solved count", () => {
  const puzzles = [candidate("low", 1000), candidate("mid", 1200), candidate("high", 1400)];
  withRandom(0, () => {
    assert.equal(pickPuzzle(puzzles, "rated", null, { rating: 1200 }, 0, new Set())?.id, "mid");
    assert.equal(pickPuzzle(puzzles, "rush", null, { rating: 1200 }, 0, new Set())?.id, "low");
    assert.equal(pickPuzzle(puzzles, "streak", null, { rating: 1200 }, 5, new Set())?.id, "high");
  });
});

test("ratingWindowRequests widens by 100 up to four attempts", () => {
  assert.deepEqual(ratingWindowRequests(1500), [
    { minRating: 1400, maxRating: 1600 },
    { minRating: 1300, maxRating: 1700 },
    { minRating: 1200, maxRating: 1800 },
    { minRating: 1100, maxRating: 1900 },
  ]);
});

test("ratingWindowRequests clamps the lower bound at zero", () => {
  assert.deepEqual(ratingWindowRequests(50)[0], { minRating: 0, maxRating: 150 });
});

// SIG-1780 (PR #809 OCR rework): getSession is only the fast path — when it
// yields a usable session its id is used without a getUser validation call.
test("resolveSessionUserId returns the getSession user id without calling getUser", async () => {
  let getUserCalls = 0;
  const client = {
    auth: {
      getSession: async () => ({ data: { session: { user: { id: "session-user" } } } }),
      getUser: async () => {
        getUserCalls += 1;
        return { data: { user: { id: "validated-other" } } };
      },
    },
  };
  assert.equal(await resolveSessionUserId(client as never), "session-user");
  assert.equal(getUserCalls, 0);
});

// SIG-1780 (PR #809 OCR rework): when getSession yields no session (missing,
// transient storage failure, or a failed refresh past expiry), the
// server-validated getUser fallback decides — never a blind anonymous id.
test("resolveSessionUserId falls back to getUser when getSession has no session", async () => {
  let getUserCalls = 0;
  const client = {
    auth: {
      getSession: async () => ({ data: { session: null } }),
      getUser: async () => {
        getUserCalls += 1;
        return { data: { user: { id: "validated-user" } } };
      },
    },
  };
  assert.equal(await resolveSessionUserId(client as never), "validated-user");
  assert.equal(getUserCalls, 1);
});

// SIG-1780 (PR #809 OCR rework): a throwing getSession also falls back, and
// when no validated user exists the result is null (anonymous/local path),
// including a missing client.
test("resolveSessionUserId returns null when no validated user exists", async () => {
  const throwing = {
    auth: {
      getSession: async () => {
        throw new Error("storage boom");
      },
      getUser: async () => ({ data: { user: null } }),
    },
  };
  assert.equal(await resolveSessionUserId(throwing as never), null);
  const bothNull = {
    auth: {
      getSession: async () => ({ data: { session: null } }),
      getUser: async () => ({ data: { user: null } }),
    },
  };
  assert.equal(await resolveSessionUserId(bothNull as never), null);
  assert.equal(await resolveSessionUserId(null), null);
});

// SIG-1780 (PR #809 OCR r4): a getSession error must not be trusted even when
// a session payload is present, and a session without a user id must not
// throw — both fall back to the server-validated getUser id.
test("resolveSessionUserId falls back to getUser when getSession errors or has no user id", async () => {
  let getUserCalls = 0;
  const getUser = async () => {
    getUserCalls += 1;
    return { data: { user: { id: "validated-user" } }, error: null };
  };
  const errored = {
    auth: {
      getSession: async () => ({
        data: { session: { user: { id: "untrusted-session-user" } } },
        error: new Error("session boom"),
      }),
      getUser,
    },
  };
  assert.equal(await resolveSessionUserId(errored as never), "validated-user");
  const noUser = {
    auth: {
      getSession: async () => ({ data: { session: { user: null } }, error: null }),
      getUser,
    },
  };
  assert.equal(await resolveSessionUserId(noUser as never), "validated-user");
  const missingUser = {
    auth: {
      getSession: async () => ({ data: { session: {} }, error: null }),
      getUser,
    },
  };
  assert.equal(await resolveSessionUserId(missingUser as never), "validated-user");
  assert.equal(getUserCalls, 3);
});

// SIG-1780 (PR #809 OCR r4): an errored getUser yields no validated user, so
// the result is null even if its payload carries a user.
test("resolveSessionUserId returns null when getUser returns an error", async () => {
  const client = {
    auth: {
      getSession: async () => ({ data: { session: null }, error: new Error("no session") }),
      getUser: async () => ({
        data: { user: { id: "unvalidated-user" } },
        error: new Error("auth boom"),
      }),
    },
  };
  assert.equal(await resolveSessionUserId(client as never), null);
});

// SIG-1780 (PR #809 OCR r5 + r6): a failing getSession fast path is logged
// with console.warn on fallback, with the same result as before. OCR r6
// standardizes the warn: `[puzzles]`-prefixed, reduced `{ message, status }`
// payload, and the full error object only outside production.
test("resolveSessionUserId warns when getSession throws or errors, keeping the fallback result", async () => {
  const originalWarn = console.warn;
  const originalEnv = process.env.NODE_ENV;
  const warnings: unknown[][] = [];
  console.warn = (...args: unknown[]) => {
    warnings.push(args);
  };
  try {
    const throwing = {
      auth: {
        getSession: async () => {
          throw new Error("storage boom");
        },
        getUser: async () => ({ data: { user: { id: "validated-user" } }, error: null }),
      },
    };
    assert.equal(await resolveSessionUserId(throwing as never), "validated-user");
    const errored = {
      auth: {
        getSession: async () => ({ data: { session: null }, error: new Error("refresh boom") }),
        getUser: async () => ({ data: { user: { id: "validated-user" } }, error: null }),
      },
    };
    assert.equal(await resolveSessionUserId(errored as never), "validated-user");
    // OCR r7: an error without a message must not degrade to "null"/
    // "undefined"/"[object Object]" in the reduced production payload.
    const messageless = {
      auth: {
        getSession: async () => ({ data: { session: null }, error: { status: 503 } }),
        getUser: async () => ({ data: { user: { id: "validated-user" } }, error: null }),
      },
    };
    assert.equal(await resolveSessionUserId(messageless as never), "validated-user");
    // Production gating: only the reduced summary is logged, no full error.
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    assert.equal(await resolveSessionUserId(throwing as never), "validated-user");
  } finally {
    console.warn = originalWarn;
    const env = process.env as Record<string, string | undefined>;
    if (originalEnv === undefined) {
      delete env.NODE_ENV;
    } else {
      env.NODE_ENV = originalEnv;
    }
  }
  assert.equal(warnings.length, 4);
  assert.match(String(warnings[0]?.[0]), /^\[puzzles\] resolveSessionUserId: getSession threw/);
  assert.match(String(warnings[1]?.[0]), /^\[puzzles\] resolveSessionUserId: getSession failed/);
  assert.deepEqual(warnings[0]?.[1], { message: "storage boom", status: undefined });
  assert.deepEqual(warnings[1]?.[1], { message: "refresh boom", status: undefined });
  assert.deepEqual(warnings[2]?.[1], { message: "unknown error", status: 503 });
  // Outside production the full error follows the summary; in production it does not.
  assert.ok(warnings[0]?.[2] instanceof Error);
  assert.equal(warnings[3]?.length, 2);
  assert.deepEqual(warnings[3]?.[1], { message: "storage boom", status: undefined });
});

// SIG-1780: rating windows fire in parallel stages of two (per-window seed), and
// the narrowest window with at least 5 puzzles wins — the same pick the old
// sequential widening made. Staging two-at-a-time (PR #809 rework) came from
// CI evidence that firing all four at once burns the /api/puzzles rate
// limit (60 req/min/IP): the typical session now costs 2 parallel hits.
test("loadWindowedCatalog requests rating windows in parallel stages and returns the narrowest with enough puzzles", async () => {
  const calls: Array<{ minRating?: number; maxRating?: number; limit?: number; seed?: number }> = [];
  const resolvers: Array<(catalog: CompiledPuzzle[]) => void> = [];
  const loader = (options?: { minRating?: number; maxRating?: number; limit?: number; seed?: number }) => {
    calls.push({
      minRating: options?.minRating,
      maxRating: options?.maxRating,
      limit: options?.limit,
      seed: options?.seed,
    });
    return new Promise<CompiledPuzzle[]>((resolve) => {
      resolvers.push(resolve);
    });
  };
  const pending = loadWindowedCatalog("rated", null, 1200, 0, new Set(), loader as never);
  // Nothing has resolved yet, but both stage-1 windows must already be in flight.
  assert.equal(calls.length, 2);
  assert.deepEqual(
    calls.map(({ minRating, maxRating }) => ({ minRating, maxRating })),
    [
      { minRating: 1100, maxRating: 1300 },
      { minRating: 1000, maxRating: 1400 },
    ],
  );
  assert.ok(calls.every((call) => call.limit === 50));
  assert.ok(calls.every((call) => Number.isInteger(call.seed)));
  assert.equal(new Set(calls.map((call) => call.seed)).size, 2);
  const byWindow: CompiledPuzzle[][] = [
    [candidate("w0-thin", 1200)],
    [candidate("w1-thin", 1200)],
    [1, 2, 3, 4, 5, 6].map((n) => candidate(`w2-p${n}`, 1200 + n)),
    [1, 2, 3, 4, 5, 6].map((n) => candidate(`w3-p${n}`, 1200 + n)),
  ];
  // Stage-1 both thin → only then does stage 2 fire.
  for (let index = 1; index >= 0; index -= 1) {
    const resolve = resolvers[index];
    assert.ok(resolve);
    resolve(byWindow[index] ?? []);
  }
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.length, 4);
  assert.deepEqual(
    calls.slice(2).map(({ minRating, maxRating }) => ({ minRating, maxRating })),
    [
      { minRating: 900, maxRating: 1500 },
      { minRating: 800, maxRating: 1600 },
    ],
  );
  assert.ok(calls.every((call) => Number.isInteger(call.seed)));
  assert.equal(new Set(calls.map((call) => call.seed)).size, 4);
  // Resolve widest-first within the stage: selection follows window order,
  // not arrival order, so the narrowest with enough (w2) wins over w3.
  for (let index = 3; index >= 2; index -= 1) {
    const resolve = resolvers[index];
    assert.ok(resolve);
    resolve(byWindow[index] ?? []);
  }
  const catalog = await pending;
  assert.equal(catalog.length, 6);
  assert.deepEqual(
    catalog.map((puzzle) => puzzle.id),
    [1, 2, 3, 4, 5, 6].map((n) => `w2-p${n}`),
  );
});

test("loadWindowedCatalog does not request wider windows when a stage-1 window has enough puzzles", async () => {
  const calls: Array<{ minRating?: number; maxRating?: number }> = [];
  const loader = async (options?: { minRating?: number; maxRating?: number }) => {
    calls.push({ minRating: options?.minRating, maxRating: options?.maxRating });
    const index = ((options?.maxRating ?? 0) - (options?.minRating ?? 0)) / 200 - 1;
    if (index === 0) {
      return [candidate("w0-thin", 1200)];
    }
    return [1, 2, 3, 4, 5].map((n) => candidate(`w${index}-p${n}`, 1200 + n));
  };
  const catalog = await loadWindowedCatalog("rated", null, 1200, 0, new Set(), loader as never);
  assert.equal(calls.length, 2);
  assert.deepEqual(
    catalog.map((puzzle) => puzzle.id),
    [1, 2, 3, 4, 5].map((n) => `w1-p${n}`),
  );
});

// SIG-1780 (PR #809 OCR r5 + r6): stage outcomes are awaited in window order, so a
// narrowest window with at least 5 returns without waiting for its sibling
// (both windows still fire in parallel). OCR r6: the unawaited sibling is
// aborted via the signal threaded into the loader (its request was already
// sent, so it still counts toward the rate limit — aborting cuts only the
// late response).
test("loadWindowedCatalog returns a window with enough puzzles without waiting for its stage sibling and aborts it", async () => {
  const calls: Array<{ minRating?: number; maxRating?: number }> = [];
  const signals: Array<AbortSignal | undefined> = [];
  const loader = (options?: { minRating?: number; maxRating?: number; signal?: AbortSignal }) => {
    calls.push({ minRating: options?.minRating, maxRating: options?.maxRating });
    signals.push(options?.signal);
    const index = ((options?.maxRating ?? 0) - (options?.minRating ?? 0)) / 200 - 1;
    if (index === 1) {
      return new Promise<CompiledPuzzle[]>(() => {});
    }
    return Promise.resolve([1, 2, 3, 4, 5].map((n) => candidate(`w${index}-p${n}`, 1200 + n)));
  };
  const pending = loadWindowedCatalog("rated", null, 1200, 0, new Set(), loader as never);
  assert.equal(calls.length, 2);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error("timed out waiting for stage sibling")), 200);
  });
  try {
    const catalog = await Promise.race([pending, timeout]);
    assert.deepEqual(
      catalog.map((puzzle) => puzzle.id),
      [1, 2, 3, 4, 5].map((n) => `w0-p${n}`),
    );
    // The awaited winner's signal stays un-aborted; the sibling we returned
    // without waiting for is aborted after the early return.
    assert.equal(signals.length, 2);
    assert.equal(signals[0]?.aborted, false);
    assert.equal(signals[1]?.aborted, true);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
});

test("loadWindowedCatalog returns the widest window when all are thin", async () => {
  const calls: Array<{ minRating?: number; maxRating?: number }> = [];
  const loader = async (options?: { minRating?: number; maxRating?: number }) => {
    calls.push({ minRating: options?.minRating, maxRating: options?.maxRating });
    const index = ((options?.maxRating ?? 0) - (options?.minRating ?? 0)) / 200 - 1;
    return [candidate(`w${index}-only`, 1200)];
  };
  const catalog = await loadWindowedCatalog("rated", null, 1200, 0, new Set(), loader as never);
  assert.equal(calls.length, 4);
  assert.equal(catalog.length, 1);
  assert.equal(catalog[0]?.id, "w3-only");
});

// SIG-1780: one failing window must not discard the others.
test("loadWindowedCatalog tolerates one rejected window and returns the narrowest successful window with enough puzzles", async () => {
  const loader = async (options?: { minRating?: number; maxRating?: number }) => {
    const index = ((options?.maxRating ?? 0) - (options?.minRating ?? 0)) / 200 - 1;
    if (index === 1) {
      throw new Error("window-1 failed");
    }
    if (index === 0) {
      return [candidate("w0-thin", 1200)];
    }
    return [1, 2, 3, 4, 5].map((n) => candidate(`w${index}-p${n}`, 1200 + n));
  };
  const catalog = await loadWindowedCatalog("rated", null, 1200, 0, new Set(), loader as never);
  assert.deepEqual(
    catalog.map((puzzle) => puzzle.id),
    [1, 2, 3, 4, 5].map((n) => `w2-p${n}`),
  );
});

// SIG-1780 (PR #809 OCR low): with no window reaching 5 puzzles, the result
// is the last fulfilled window in window order — the widest window that
// succeeded. When the widest window (w3) itself rejects, that is w2, pinned
// here so the semantics stay explicit.
test("loadWindowedCatalog returns the last fulfilled window when the widest window rejects", async () => {
  const loader = async (options?: { minRating?: number; maxRating?: number }) => {
    const index = ((options?.maxRating ?? 0) - (options?.minRating ?? 0)) / 200 - 1;
    if (index === 3) {
      throw new Error("window-3 failed");
    }
    return [candidate(`w${index}-only`, 1200)];
  };
  const catalog = await loadWindowedCatalog("rated", null, 1200, 0, new Set(), loader as never);
  assert.equal(catalog.length, 1);
  assert.equal(catalog[0]?.id, "w2-only");
});

// SIG-1780 (PR #809 OCR rework): when the first stage fully rejects, there
// is no fulfilled window to fall back on, so the first rejection (in window
// order) propagates immediately — without requesting the second stage into
// the same failure (e.g. a 429 rate limit). Matching the old sequential
// error path, but only the stage-1 requests are spent.
test("loadWindowedCatalog rethrows the first rejection when the first stage fully fails, without requesting later stages", async () => {
  const calls: Array<{ minRating?: number; maxRating?: number }> = [];
  const loader = async (options?: { minRating?: number; maxRating?: number }) => {
    calls.push({ minRating: options?.minRating, maxRating: options?.maxRating });
    const index = ((options?.maxRating ?? 0) - (options?.minRating ?? 0)) / 200 - 1;
    throw new Error(`window-${index} failed`);
  };
  await assert.rejects(
    loadWindowedCatalog("rated", null, 1200, 0, new Set(), loader as never),
    (error: Error) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /window-0 failed/);
      return true;
    },
  );
  assert.equal(calls.length, 2);
});

// SIG-1780 (PR #809 OCR medium + rework): a non-Error rejection (or no
// windows at all) must never surface as `throw null`/a bare value to the
// caller — the helper always throws a real Error with a useful message,
// and a fully rejected first stage stops there (2 calls, no later stage).
test("loadWindowedCatalog normalizes a non-Error rejection into an Error and stops at the first stage", async () => {
  const calls: unknown[] = [];
  const loader = async () => {
    calls.push(null);
    // A bare-string rejection pins the normalization of foreign rejections.
    throw "catalog boom";
  };
  await assert.rejects(
    loadWindowedCatalog("rated", null, 1200, 0, new Set(), loader as never),
    (error: Error) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /catalog boom/);
      return true;
    },
  );
  assert.equal(calls.length, 2);
});

// SIG-1780 (PR #809 OCR rework + r6): partial failure within a stage still
// returns the fulfilled selection. Stage 1 has one rejection and one thin
// fulfilled window, so stage 2 is requested; when stage 2 then fully
// rejects, the earlier fulfilled window remains the fallback instead of
// being discarded — the abort only fires with nothing fulfilled to keep.
// OCR r6 pins this scenario as INTENTIONAL silent degradation: the old
// sequential code propagated the narrowest window's failure as an error,
// but serving the wider band's non-empty puzzles is preferable in
// production to failing the whole session when a usable candidate exists.
test("loadWindowedCatalog intentionally degrades silently: narrowest window rejects, wider thin window is served when a later stage fails", async () => {
  const calls: Array<{ minRating?: number; maxRating?: number }> = [];
  const loader = async (options?: { minRating?: number; maxRating?: number }) => {
    calls.push({ minRating: options?.minRating, maxRating: options?.maxRating });
    const index = ((options?.maxRating ?? 0) - (options?.minRating ?? 0)) / 200 - 1;
    if (index === 1) {
      return [candidate("w1-only", 1200)];
    }
    throw new Error(`window-${index} failed`);
  };
  const catalog = await loadWindowedCatalog("rated", null, 1200, 0, new Set(), loader as never);
  assert.equal(calls.length, 4);
  assert.deepEqual(
    catalog.map((puzzle) => puzzle.id),
    ["w1-only"],
  );
});

// SIG-1780 (PR #809 OCR r4): an empty fulfilled window must not replace an
// earlier non-empty candidate. Stage 1: w0 thin non-empty, w1 empty; stage 2
// fully rejects — the w0 candidate is returned, not [] or a throw.
test("loadWindowedCatalog keeps the last non-empty window when a later fulfilled window is empty and a later stage fails", async () => {
  const calls: Array<{ minRating?: number; maxRating?: number }> = [];
  const loader = async (options?: { minRating?: number; maxRating?: number }) => {
    calls.push({ minRating: options?.minRating, maxRating: options?.maxRating });
    const index = ((options?.maxRating ?? 0) - (options?.minRating ?? 0)) / 200 - 1;
    if (index === 0) {
      return [candidate("w0-thin", 1200)];
    }
    if (index === 1) {
      return [];
    }
    throw new Error(`window-${index} failed`);
  };
  const catalog = await loadWindowedCatalog("rated", null, 1200, 0, new Set(), loader as never);
  assert.equal(calls.length, 4);
  assert.deepEqual(
    catalog.map((puzzle) => puzzle.id),
    ["w0-thin"],
  );
});

// SIG-1780 (PR #809 OCR r4): when every window fulfills empty with no
// rejection, the result is [] so the exhausted path is preserved.
test("loadWindowedCatalog returns [] when all windows fulfill empty", async () => {
  const loader = async () => [];
  const catalog = await loadWindowedCatalog("rated", null, 1200, 0, new Set(), loader as never);
  assert.deepEqual(catalog, []);
});

// SIG-1780 (PR #809 OCR r7): zero requested windows is an invariant
// violation, not an empty pool — intentional change from the old path that
// returned [] (exhausted). Both current derivations always yield ≥1 window,
// so the stage runner throws loudly before any loader call; in the init
// effect that surfaces via the generic catch as loadError, instead of
// masquerading as an exhausted pool. Pinned here on the exported stage
// runner (loadWindowedCatalog computes windows internally and cannot
// produce an empty list today).
test("loadWindowStages throws on zero windows requested, without calling the loader", async () => {
  let calls = 0;
  const loader = async () => {
    calls += 1;
    return [];
  };
  await assert.rejects(
    loadWindowStages([], null, [], loader as never),
    (error: Error) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /no puzzle windows were requested/);
      return true;
    },
  );
  assert.equal(calls, 0);
});

// SIG-1179: a fully-seen pool yields no pick (the session surfaces the
// exhausted empty state) instead of silently repeating a seen puzzle.
test("pickPuzzle returns null when every puzzle is excluded", () => {
  const puzzles = [candidate("a", 1200), candidate("b", 1300)];
  assert.equal(pickPuzzle(puzzles, "rated", null, { rating: 1200 }, 0, new Set(["a", "b"])), null);
});

// SIG-1179: seen ids survive theme switches — exclusion is cross-theme: a
// puzzle seen while training theme A never reappears under theme B.
test("pickPuzzle excludes seen ids regardless of theme", () => {
  const dual = { ...template, id: "dual", rating: 1200, themes: ["pin", "fork"] as never };
  const otherFork = { ...candidate("other-fork", 1200), themes: ["fork"] as never };
  const puzzles = [dual, otherFork];
  withRandom(0, () => {
    // Training "fork" with "dual" already seen serves the other fork puzzle.
    const picked = pickPuzzle(puzzles, "rated", "fork", { rating: 1200 }, 0, new Set(["dual"]));
    assert.equal(picked?.id, "other-fork");
    // And once every fork puzzle is seen, nothing comes back (no repeat).
    const exhausted = pickPuzzle(
      puzzles,
      "rated",
      "fork",
      { rating: 1200 },
      0,
      new Set(["dual", "other-fork"]),
    );
    assert.equal(exhausted, null);
  });
});

test("capExcludeIds keeps the newest ids within the cap", () => {
  const exclude = new Set(["a", "b", "c", "d"]);
  assert.deepEqual(capExcludeIds(exclude, 2), ["c", "d"]);
  assert.deepEqual(capExcludeIds(exclude), ["a", "b", "c", "d"]);
  assert.deepEqual(capExcludeIds(new Set(), 2), []);
});

// SIG-1250: an unstamped clock records no time (null) instead of
// `Date.now() - 0`, a Unix timestamp. A stamped clock measures normally and a
// future stamp clamps to zero.
test("elapsedMs returns null for an unstamped clock", () => {
  assert.equal(elapsedMs(null, 1_793_479_702_000), null);
  assert.equal(elapsedMs(1_793_479_690_000, 1_793_479_702_000), 12_000);
  assert.equal(elapsedMs(1_793_479_702_000, 1_793_479_690_000), 0);
});

// SIG-1256: difficulty bands replace the rating windows and the rating target.
test("loadWindowedCatalog with a difficulty requests exactly the band, once when enough", async () => {
  const calls: Array<{ minRating?: number; maxRating?: number }> = [];
  const loader = async (options?: { minRating?: number; maxRating?: number }) => {
    calls.push({ minRating: options?.minRating, maxRating: options?.maxRating });
    return [1, 2, 3, 4, 5].map((n) => candidate(`p${n}`, 1900 + n));
  };
  await loadWindowedCatalog("rated", null, 1000, 0, new Set(), loader as never, "advanced");
  assert.deepEqual(calls, [{ minRating: 1800, maxRating: 3000 }]);
});

// SIG-1780: the difficulty band never widens — a thin band still makes exactly
// one call and returns what it got, never the parallel rating windows.
test("loadWindowedCatalog with a difficulty makes exactly one call even when thin", async () => {
  const calls: Array<{ minRating?: number; maxRating?: number }> = [];
  const loader = async (options?: { minRating?: number; maxRating?: number }) => {
    calls.push({ minRating: options?.minRating, maxRating: options?.maxRating });
    return [candidate("band-only", 1900)];
  };
  const catalog = await loadWindowedCatalog("rated", null, 1000, 0, new Set(), loader as never, "advanced");
  assert.deepEqual(calls, [{ minRating: 1800, maxRating: 3000 }]);
  assert.deepEqual(
    catalog.map((puzzle) => puzzle.id),
    ["band-only"],
  );
});

test("pickPuzzle with a difficulty targets the band midpoint and ignores out-of-band puzzles", () => {
  const puzzles = [candidate("low", 900), candidate("edge", 1810), candidate("mid", 2400)];
  withRandom(0, () => {
    assert.equal(pickPuzzle(puzzles, "rated", null, { rating: 900 }, 0, new Set(), "advanced")?.id, "mid");
    assert.equal(pickPuzzle(puzzles, "rated", null, { rating: 900 }, 0, new Set(["mid"]), "advanced")?.id, "edge");
    assert.equal(pickPuzzle(puzzles, "rated", null, { rating: 900 }, 0, new Set(["mid", "edge"]), "advanced"), null);
  });
});

test("buildScrubFrames and nextViewPly step backward and forward on solved multi-move puzzles", () => {
  const multi = PUZZLE_CATALOG.map(compilePuzzle).find((p) => p.uci.length >= 3);
  assert.ok(multi);
  const m0 = playUci(multi.fen, multi.uci[0]);
  const m1 = playUci(m0.fen, multi.uci[1]);
  const m2 = playUci(m1.fen, multi.uci[2]);
  const played = [
    { fen: m0.fen, last: { from: m0.from, to: m0.to } },
    { fen: m1.fen, last: { from: m1.from, to: m1.to } },
    { fen: m2.fen, last: { from: m2.from, to: m2.to } },
  ];

  // SIG-1759: this catalog puzzle carries an opponent-move intro, so the
  // timeline is [initial, solver-fen (highlighted), m0, m1, m2].
  assert.ok(multi.initialFen && multi.lastMove);
  const frames = buildScrubFrames(multi, played, "solved", 3);
  assert.equal(frames.length, 5);
  assert.deepEqual(frames[0], { fen: multi.initialFen, last: null });
  assert.deepEqual(frames[1], {
    fen: multi.fen,
    last: { from: multi.lastMove.from, to: multi.lastMove.to },
  });
  assert.equal(frames[4]?.fen, m2.fen);

  assert.equal(
    nextViewPly({ currentViewPly: null, status: "playing", ply: 1, frameCount: 5, delta: -1, baseIndex: 1 }),
    null,
  );
  const back1 = nextViewPly({ currentViewPly: null, status: "solved", ply: 3, frameCount: 5, delta: -1, baseIndex: 1 });
  assert.equal(back1, 3);
  const back2 = nextViewPly({ currentViewPly: back1, status: "solved", ply: 3, frameCount: 5, delta: -1, baseIndex: 1 });
  assert.equal(back2, 2);
  const back3 = nextViewPly({ currentViewPly: back2, status: "solved", ply: 3, frameCount: 5, delta: -1, baseIndex: 1 });
  assert.equal(back3, 1);
  const back4 = nextViewPly({ currentViewPly: back3, status: "solved", ply: 3, frameCount: 5, delta: -1, baseIndex: 1 });
  assert.equal(back4, 0);
  const clampedStart = nextViewPly({ currentViewPly: back4, status: "solved", ply: 3, frameCount: 5, delta: -1, baseIndex: 1 });
  assert.equal(clampedStart, 0);

  const forward1 = nextViewPly({ currentViewPly: clampedStart, status: "solved", ply: 3, frameCount: 5, delta: 1, baseIndex: 1 });
  assert.equal(forward1, 1);
  const clampedEnd = nextViewPly({ currentViewPly: 4, status: "solved", ply: 3, frameCount: 5, delta: 1, baseIndex: 1 });
  assert.equal(clampedEnd, 4);
});

test("buildScrubFrames without an opponent intro keeps the solver frame first (SIG-1759)", () => {
  const raw = PUZZLE_CATALOG.find((p) => p.id === "double-rook-back-rank");
  assert.ok(raw);
  const bare = compilePuzzle({ ...raw, initialFen: undefined, lastMove: undefined });
  assert.equal(bare.lastMove, null);
  const frames = buildScrubFrames(bare, [], "solved", 0);
  assert.deepEqual(frames, [{ fen: bare.fen, last: null }]);
});

test("buildScrubFrames reveals remaining solution moves on failure and anchors at the miss ply", () => {
  const multi = PUZZLE_CATALOG.map(compilePuzzle).find((p) => p.uci.length === 3);
  assert.ok(multi);
  const m0 = playUci(multi.fen, multi.uci[0]);
  const m1 = playUci(m0.fen, multi.uci[1]);
  const played = [
    { fen: m0.fen, last: { from: m0.from, to: m0.to } },
    { fen: m1.fen, last: { from: m1.from, to: m1.to } },
  ];

  // Failed on ply 2: frames should include the SIG-1759 intro pair, m0, m1,
  // and revealed m2. The anchor lands on the missed ply's frame (index 3 =
  // ply 2 + baseIndex 1), so stepping in still reaches the solution end.
  const frames = buildScrubFrames(multi, played, "failed", 2);
  assert.equal(frames.length, 5);
  assert.equal(frames[4]?.fen, multi.endFen);

  const stepIntoSolution = nextViewPly({ currentViewPly: null, status: "failed", ply: 2, frameCount: 5, delta: 1, baseIndex: 1 });
  assert.equal(stepIntoSolution, 4);
  const stepBackToMiss = nextViewPly({
    currentViewPly: stepIntoSolution,
    status: "failed",
    ply: 2,
    frameCount: 5,
    delta: -1,
    baseIndex: 1,
  });
  assert.equal(stepBackToMiss, 3);
  const stepEarlier = nextViewPly({ currentViewPly: null, status: "failed", ply: 2, frameCount: 5, delta: -1, baseIndex: 1 });
  assert.equal(stepEarlier, 2);
});
