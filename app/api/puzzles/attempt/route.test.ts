// SIG-1734: POST /api/puzzles/attempt validates the played UCI moves
// against the puzzle solution and scores rating/XP server-side. Supabase
// boundaries are mocked through holder objects (see src/test-utils/
// route-test.ts): the cookie-session client supplies the user, the service
// client fakes puzzle_progress (versioned rows for the optimistic-
// concurrency write) and puzzle_seen, and puzzle-store serves one table
// row while the built-in catalog stays real for the fallback path.
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { Chess } from "chess.js";
import { PUZZLE_CATALOG } from "@/src/puzzles/catalog.ts";
import { PUZZLES as SERVER_PUZZLES } from "@/src/puzzles/puzzle-data.ts";
import { compilePuzzle, dailyPuzzle, rate, type CompiledPuzzle } from "@/src/puzzles/engine.ts";
import { queryPuzzles } from "@/src/puzzles/query.ts";
import { NextRequest } from "@/src/test-utils/stubs/next-server.ts";

let userSeq = 0;

type StoredRow = { data: unknown; updated_at: string };

const holder: {
  user: { id: string } | null;
  serviceAvailable: boolean;
  rowById: Record<string, unknown>;
  rowError: boolean;
  stored: StoredRow | null;
  seen: Set<string>;
  seenError: boolean;
  onUpdate: (() => void) | null;
  onInsert: (() => void) | null;
  onSeenInsert: (() => void) | null;
  servedPool: CompiledPuzzle[] | null;
} = {
  user: { id: "user-0" },
  serviceAvailable: true,
  rowById: {},
  rowError: false,
  stored: null,
  seen: new Set(),
  seenError: false,
  onUpdate: null,
  onInsert: null,
  onSeenInsert: null,
  servedPool: null,
};

function storedRow(): { data: unknown; updated_at: string } | null {
  return holder.stored ? { data: holder.stored.data, updated_at: holder.stored.updated_at } : null;
}

function selectChain(read: () => unknown): unknown {
  return {
    maybeSingle: async () => ({ data: read(), error: null }),
    eq: () => selectChain(read),
  };
}

const fakeProgressTable = {
  select: () => selectChain(() => storedRow()),
  update: (value: { data: unknown; updated_at: string }) => ({
    eq: () => ({
      eq: (column: string, expectedUpdatedAt: string) => ({
        select: async () => {
          assert.equal(column, "updated_at");
          holder.onUpdate?.();
          if (holder.stored && holder.stored.updated_at === expectedUpdatedAt) {
            holder.stored = { data: value.data, updated_at: value.updated_at };
            return { data: [{ user_id: "user" }], error: null };
          }
          return { data: [], error: null };
        },
      }),
    }),
  }),
  insert: async (value: { user_id: string; data: unknown; updated_at: string }) => {
    holder.onInsert?.();
    if (holder.stored) {
      return { data: null, error: { code: "23505", message: "duplicate key value" } };
    }
    holder.stored = { data: value.data, updated_at: value.updated_at };
    return { data: null, error: null };
  },
};

const fakeSeenTable = {
  select: () => ({
    eq: () => ({
      eq: (column: string, puzzleId: string) => ({
        maybeSingle: async () => {
          assert.equal(column, "puzzle_id");
          return { data: holder.seen.has(puzzleId) ? { puzzle_id: puzzleId } : null, error: null };
        },
      }),
    }),
  }),
  insert: async (value: { user_id: string; puzzle_id: string }) => {
    holder.onSeenInsert?.();
    if (holder.seenError) {
      return { data: null, error: { code: "42501", message: "permission denied" } };
    }
    if (holder.seen.has(value.puzzle_id)) {
      return { data: null, error: { code: "23505", message: "duplicate key value" } };
    }
    holder.seen.add(value.puzzle_id);
    return { data: null, error: null };
  },
};

const fakeService = {
  from: (table: string) => (table === "puzzle_seen" ? fakeSeenTable : fakeProgressTable),
};

mock.module("@/src/lib/supabase/server.ts", {
  namedExports: {
    createServerSupabase: async () => ({
      auth: { getUser: async () => ({ data: { user: holder.user } }) },
    }),
  },
});

mock.module("@/src/lib/supabase/admin.ts", {
  namedExports: {
    createServiceSupabase: () => (holder.serviceAvailable ? fakeService : null),
  },
});

// The attempt route resolves the daily over the pool the shared served-
// catalog loader returns for GET /api/puzzles. Default: the real built-in
// catalog path; a test can swap in a table-served pool instead.
mock.module("@/src/puzzles/served-catalog.ts", {
  namedExports: {
    queryTableFirst: async (opts: unknown) => {
      if (holder.servedPool) {
        return { items: holder.servedPool, total: holder.servedPool.length };
      }
      return queryPuzzles(SERVER_PUZZLES, opts as never);
    },
  },
});

mock.module("@/src/puzzles/puzzle-store.ts", {
  namedExports: {
    fetchPuzzleRowById: async (id: string) => {
      if (holder.rowError) {
        throw new Error("database unavailable");
      }
      return holder.rowById[id] ?? null;
    },
  },
});

const { POST } = await import("./route.ts");

const PUZZLES = PUZZLE_CATALOG.map(compilePuzzle);
// Not mate-themed: a legal alternative could also be mate there, which
// judgeMove (and the server) rightly accepts as correct.
const onePly = PUZZLES.find((puzzle) => puzzle.uci.length === 1 && !puzzle.themes.includes("mate"));
assert.ok(onePly);
const rawOnePly = PUZZLE_CATALOG.find((puzzle) => puzzle.id === onePly.id);
assert.ok(rawOnePly);

function solverMoves(puzzle: CompiledPuzzle): string[] {
  return puzzle.uci.filter((_, index) => index % 2 === 0);
}

function wrongFirstMove(puzzle: CompiledPuzzle): string {
  const chess = new Chess(puzzle.fen);
  const move = chess
    .moves({ verbose: true })
    .find((item) => `${item.from}${item.to}${item.promotion ?? ""}` !== puzzle.uci[0]);
  assert.ok(move);
  return `${move.from}${move.to}${move.promotion ?? ""}`;
}

function reset(): void {
  userSeq += 1;
  holder.user = { id: `user-${userSeq}` };
  holder.serviceAvailable = true;
  holder.rowById = {};
  holder.rowError = false;
  holder.stored = { data: { rating: 1200, xp: 0, solved: 0, failed: 0 }, updated_at: "v1" };
  holder.seen = new Set();
  holder.seenError = false;
  holder.onUpdate = null;
  holder.onInsert = null;
  holder.onSeenInsert = null;
  holder.servedPool = null;
}

async function postAttempt(body: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
  const request = new NextRequest("http://app.test/api/puzzles/attempt", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const res = await POST(request as never);
  return { status: res.status, json: (await res.json()) as Record<string, unknown> };
}

function attemptBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    puzzleId: onePly!.id,
    mode: "rated",
    moves: solverMoves(onePly!),
    ms: 3000,
    hinted: false,
    unrated: false,
    sessionScore: 1,
    ...overrides,
  };
}

test("a solved rated attempt is scored from the stored progress", async () => {
  reset();
  holder.rowById = { [onePly!.id]: rawOnePly };
  const { status, json } = await postAttempt(attemptBody());
  assert.equal(status, 200);
  assert.equal(json.success, true);
  const progress = json.progress as { rating: number; xp: number; solved: number };
  assert.equal(progress.rating, rate(1200, onePly!.rating, true));
  assert.equal(progress.solved, 1);
  assert.ok(progress.xp > 0);
  assert.deepEqual(holder.stored?.data, progress, "the service write carries the scored progress");
});

test("the first attempt creates the progress row from empty progress", async () => {
  reset();
  holder.stored = null;
  holder.rowById = { [onePly!.id]: rawOnePly };
  const { status, json } = await postAttempt(attemptBody());
  assert.equal(status, 200);
  assert.equal((json.progress as { rating: number }).rating, rate(1200, onePly!.rating, true));
});

test("a wrong move fails and drops the rating; a give-up fails too", async () => {
  reset();
  holder.rowById = { [onePly!.id]: rawOnePly };
  const wrong = await postAttempt(attemptBody({ moves: [wrongFirstMove(onePly!)] }));
  assert.equal(wrong.status, 200);
  assert.equal(wrong.json.success, false);
  assert.equal((wrong.json.progress as { rating: number }).rating, rate(1200, onePly!.rating, false));
  assert.equal((wrong.json.progress as { failed: number }).failed, 1);

  // Fresh account state: the first attempt now counts as seen, so a second
  // attempt on the same puzzle would be a replay (covered below).
  reset();
  holder.rowById = { [onePly!.id]: rawOnePly };
  const gaveUp = await postAttempt(attemptBody({ moves: [] }));
  assert.equal(gaveUp.status, 200);
  assert.equal(gaveUp.json.success, false);
  assert.equal((gaveUp.json.progress as { failed: number }).failed, 1);
});

test("impossible move sequences are rejected and write nothing", async () => {
  reset();
  holder.rowById = { [onePly!.id]: rawOnePly };
  const before = JSON.stringify(holder.stored);
  for (const moves of [["e2e9"], ["a1a2"], [...solverMoves(onePly!), ...solverMoves(onePly!)]]) {
    const { status } = await postAttempt(attemptBody({ moves }));
    assert.equal(status, 400, JSON.stringify(moves));
  }
  assert.equal(JSON.stringify(holder.stored), before);
});

test("malformed bodies are rejected", async () => {
  reset();
  assert.equal((await postAttempt(attemptBody({ mode: "blitz" }))).status, 400);
  assert.equal((await postAttempt(attemptBody({ puzzleId: "bad id!" }))).status, 400);
  assert.equal((await postAttempt(attemptBody({ moves: "e2e4" }))).status, 400);
  assert.equal((await postAttempt(null)).status, 400);
});

test("catalog puzzles score when the table has no row", async () => {
  reset();
  const { status, json } = await postAttempt(attemptBody());
  assert.equal(status, 200);
  assert.equal(json.success, true);
});

test("unknown puzzles 404 and a table failure 503s", async () => {
  reset();
  assert.equal((await postAttempt(attemptBody({ puzzleId: "no-such-puzzle" }))).status, 404);
  holder.rowError = true;
  assert.equal((await postAttempt(attemptBody({ puzzleId: "no-such-puzzle" }))).status, 503);
});

test("anonymous callers are rejected and a missing service client 503s", async () => {
  reset();
  holder.user = null;
  assert.equal((await postAttempt(attemptBody())).status, 401);
  reset();
  holder.serviceAvailable = false;
  assert.equal((await postAttempt(attemptBody())).status, 503);
});

test("a repeat rated attempt on the same puzzle scores nothing (replay)", async () => {
  reset();
  holder.rowById = { [onePly!.id]: rawOnePly };
  const first = await postAttempt(attemptBody());
  assert.equal(first.status, 200);
  assert.equal(first.json.replay, false);
  assert.ok(holder.seen.has(onePly!.id), "the route records the attempt in puzzle_seen");

  const before = JSON.stringify(holder.stored);
  const second = await postAttempt(attemptBody());
  assert.equal(second.status, 200);
  assert.equal(second.json.replay, true);
  assert.equal(second.json.success, true, "the moves still solve; only the scoring is withheld");
  assert.equal((second.json.progress as { rating: number }).rating, rate(1200, onePly!.rating, true));
  assert.equal((second.json.progress as { solved: number }).solved, 1);
  assert.equal(JSON.stringify(holder.stored), before, "a replay writes nothing");
});

test("the seen ledger blocks a replay even after the capped history evicts the id", async () => {
  reset();
  holder.rowById = { [onePly!.id]: rawOnePly };
  const first = await postAttempt(attemptBody());
  assert.equal(first.status, 200);
  // Simulate the 20-entry history cap evicting the first attempt.
  (holder.stored!.data as { history: unknown[] }).history = [];

  const before = JSON.stringify(holder.stored);
  const second = await postAttempt(attemptBody());
  assert.equal(second.json.replay, true);
  assert.equal(JSON.stringify(holder.stored), before);
});

test("a pre-seeded seen row (honest client attempt) also blocks scoring", async () => {
  reset();
  holder.seen.add(onePly!.id);
  holder.rowById = { [onePly!.id]: rawOnePly };
  const before = JSON.stringify(holder.stored);
  const { status, json } = await postAttempt(attemptBody());
  assert.equal(status, 200);
  assert.equal(json.replay, true);
  assert.equal((json.progress as { rating: number }).rating, 1200);
  assert.equal(JSON.stringify(holder.stored), before);
});

test("daily and mistakes attempts are exempt from the replay guard", async () => {
  reset();
  // The trainer's daily pool is the server catalog (puzzle-data), not the
  // smaller client fallback catalog — compute the expected daily over it.
  const dailyExpected = dailyPuzzle(SERVER_PUZZLES, Date.now());
  assert.ok(dailyExpected);
  holder.seen.add(dailyExpected!.id);
  const daily = await postAttempt(
    attemptBody({ mode: "daily", puzzleId: dailyExpected!.id, moves: solverMoves(dailyExpected!) }),
  );
  assert.equal(daily.status, 200);
  assert.equal(daily.json.replay, false);
  assert.equal((daily.json.progress as { solved: number }).solved, 1);
  assert.ok((daily.json.progress as { xp: number }).xp > 0);

  reset();
  holder.seen.add(onePly!.id);
  holder.rowById = { [onePly!.id]: rawOnePly };
  const mistakes = await postAttempt(attemptBody({ mode: "mistakes" }));
  assert.equal(mistakes.status, 200);
  assert.equal(mistakes.json.replay, false);
  assert.equal((mistakes.json.progress as { rating: number }).rating, 1200);
  assert.equal(Object.keys((mistakes.json.progress as { days: object }).days).length, 1);
});

test("an inflated ms claim is capped before it feeds the time totals", async () => {
  reset();
  holder.rowById = { [onePly!.id]: rawOnePly };
  const { status, json } = await postAttempt(attemptBody({ ms: 3_600_000 }));
  assert.equal(status, 200);
  const progress = json.progress as {
    motifs: Record<string, { totalMs: number }>;
    days: Record<string, { ms: number }>;
  };
  const theme = onePly!.themes[0]!;
  assert.equal(progress.motifs[theme]?.totalMs, 600_000);
  assert.deepEqual(Object.values(progress.days).map((day) => day.ms), [600_000]);
});

test("a concurrent tab's seen record turns the CAS retry into a replay", async () => {
  reset();
  holder.rowById = { [onePly!.id]: rawOnePly };
  holder.onUpdate = () => {
    holder.onUpdate = null;
    holder.seen.add(onePly!.id);
    if (holder.stored) {
      holder.stored = { ...holder.stored, updated_at: "v2" };
    }
  };
  const { status, json } = await postAttempt(attemptBody());
  assert.equal(status, 200);
  assert.equal(json.replay, true);
  assert.equal((json.progress as { rating: number }).rating, 1200);
  assert.equal((json.progress as { solved: number }).solved, 0);
});

test("a duplicate seen insert (23505) is treated as already-seen success", async () => {
  reset();
  holder.rowById = { [onePly!.id]: rawOnePly };
  // The client records seen too: simulate its row landing between the
  // route's seen check and the route's own insert.
  holder.onSeenInsert = () => {
    holder.onSeenInsert = null;
    holder.seen.add(onePly!.id);
  };
  const { status, json } = await postAttempt(attemptBody());
  assert.equal(status, 200);
  assert.equal(json.replay, false);
  assert.equal((json.progress as { rating: number }).rating, rate(1200, onePly!.rating, true));
});

test("a failed seen-ledger write does not fail the scored attempt", async () => {
  reset();
  holder.seenError = true;
  holder.rowById = { [onePly!.id]: rawOnePly };
  const { status, json } = await postAttempt(attemptBody());
  assert.equal(status, 200);
  assert.equal((json.progress as { rating: number }).rating, rate(1200, onePly!.rating, true));
});

test("a concurrent progress write is retried from the fresh row, not overwritten", async () => {
  reset();
  holder.rowById = { [onePly!.id]: rawOnePly };
  let conflicts = 0;
  holder.onUpdate = () => {
    conflicts += 1;
    holder.onUpdate = null;
    holder.stored = { data: { rating: 1300, xp: 50, solved: 9, failed: 0 }, updated_at: "v2" };
  };
  const { status, json } = await postAttempt(attemptBody());
  assert.equal(status, 200);
  assert.equal(conflicts, 1, "the version guard rejected the first write");
  const progress = json.progress as { rating: number; solved: number; xp: number };
  assert.equal(progress.rating, rate(1300, onePly!.rating, true), "scored on top of the concurrent row");
  assert.equal(progress.solved, 10);
});

test("a first-row insert race retries against the row that appeared", async () => {
  reset();
  holder.stored = null;
  holder.rowById = { [onePly!.id]: rawOnePly };
  holder.onInsert = () => {
    holder.onInsert = null;
    holder.stored = { data: { rating: 1400, xp: 10, solved: 3, failed: 0 }, updated_at: "v1" };
  };
  const { status, json } = await postAttempt(attemptBody());
  assert.equal(status, 200);
  const progress = json.progress as { rating: number; solved: number };
  assert.equal(progress.rating, rate(1400, onePly!.rating, true));
  assert.equal(progress.solved, 4);
});

test("a daily claim on a non-daily puzzle is rejected", async () => {
  reset();
  holder.rowById = { [onePly!.id]: rawOnePly };
  const dailyExpected = dailyPuzzle(SERVER_PUZZLES, Date.now());
  assert.ok(dailyExpected);
  if (onePly!.id === dailyExpected!.id) {
    // Today's daily happens to be the fixture puzzle; use any other puzzle
    // as the mismatched daily claim instead.
    const other = PUZZLES.find((puzzle) => puzzle.id !== dailyExpected!.id);
    assert.ok(other);
    const mismatch = await postAttempt(
      attemptBody({ mode: "daily", puzzleId: other!.id, moves: solverMoves(other!) }),
    );
    assert.equal(mismatch.status, 400);
    return;
  }
  const { status } = await postAttempt(attemptBody({ mode: "daily" }));
  assert.equal(status, 400);
  assert.equal((holder.stored!.data as { solved?: number }).solved, 0, "nothing was scored");
});

test("an honest daily from the table-served catalog still scores", async () => {
  const tablePool = ["table-daily-a", "table-daily-b", "table-daily-c"].map((id) =>
    compilePuzzle({
      id,
      fen: "7k/5Q2/6K1/8/8/8/8/8 w - - 0 1",
      moves: ["Qf8#"],
      rating: 800,
      themes: ["mate", "mateIn1"],
    }),
  );
  const expected = dailyPuzzle(tablePool, Date.now());
  const builtinDaily = dailyPuzzle(SERVER_PUZZLES, Date.now());
  assert.ok(expected && builtinDaily);
  assert.notEqual(expected!.id, builtinDaily!.id, "the scenario needs the pools to disagree");

  reset();
  holder.servedPool = tablePool;
  holder.rowById = {
    [expected!.id]: {
      id: expected!.id,
      fen: "7k/5Q2/6K1/8/8/8/8/8 w - - 0 1",
      moves: ["Qf8#"],
      rating: 800,
      themes: ["mate", "mateIn1"],
    },
  };
  const honest = await postAttempt(
    attemptBody({ mode: "daily", puzzleId: expected!.id, moves: solverMoves(expected!) }),
  );
  assert.equal(honest.status, 200);
  assert.equal(honest.json.replay, false);
  assert.equal((honest.json.progress as { solved: number }).solved, 1);

  // While the table pool is the served catalog, the built-in daily is not
  // today's daily anymore.
  reset();
  holder.servedPool = tablePool;
  const builtin = await postAttempt(
    attemptBody({ mode: "daily", puzzleId: builtinDaily!.id, moves: solverMoves(builtinDaily!) }),
  );
  assert.equal(builtin.status, 400);
});

test("a forged rush sessionScore moves rushBest by at most one per attempt", async () => {
  reset();
  holder.rowById = { [onePly!.id]: rawOnePly };
  const first = await postAttempt(attemptBody({ mode: "rush", sessionScore: 10_000 }));
  assert.equal(first.status, 200);
  assert.equal((first.json.progress as { rushBest: number }).rushBest, 1);

  const other = PUZZLES.find((puzzle) => puzzle.id !== onePly!.id);
  assert.ok(other);
  const second = await postAttempt(
    attemptBody({ mode: "rush", puzzleId: other!.id, moves: solverMoves(other!), sessionScore: 10_000 }),
  );
  assert.equal(second.status, 200);
  assert.equal((second.json.progress as { rushBest: number }).rushBest, 2);
});

test("an oversized body is rejected with 413", async () => {
  reset();
  const { status } = await postAttempt(attemptBody({ pad: "x".repeat(16 * 1024) }));
  assert.equal(status, 413);
});

test("persistent version conflicts give up with 409 after the retries", async () => {
  reset();
  holder.rowById = { [onePly!.id]: rawOnePly };
  let version = 1;
  holder.onUpdate = () => {
    version += 1;
    if (holder.stored) {
      holder.stored = { ...holder.stored, updated_at: `v${version}` };
    }
  };
  const { status } = await postAttempt(attemptBody());
  assert.equal(status, 409);
  assert.ok(version > 1, "the route retried against fresh versions");
});
