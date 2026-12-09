// SIG-1734: POST /api/puzzles/attempt validates the played UCI moves
// against the puzzle solution and scores rating/XP server-side. Supabase
// boundaries are mocked through holder objects (see src/test-utils/
// route-test.ts): the cookie-session client supplies the user, the service
// client is a fake puzzle_progress table, and puzzle-store serves one
// table row while the built-in catalog stays real for the fallback path.
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { Chess } from "chess.js";
import { PUZZLE_CATALOG } from "@/src/puzzles/catalog.ts";
import { compilePuzzle, rate, type CompiledPuzzle } from "@/src/puzzles/engine.ts";
import { NextRequest } from "@/src/test-utils/stubs/next-server.ts";

let userSeq = 0;

const holder: {
  user: { id: string } | null;
  serviceAvailable: boolean;
  rowById: Record<string, unknown>;
  rowError: boolean;
  stored: { data: unknown } | null;
} = { user: { id: "user-0" }, serviceAvailable: true, rowById: {}, rowError: false, stored: null };

const fakeService = {
  from: () => ({
    select: () => ({
      eq: () => ({
        maybeSingle: async () => ({ data: holder.stored, error: null }),
      }),
    }),
    upsert: async (value: { data: unknown }) => {
      holder.stored = { data: value.data };
      return { error: null };
    },
  }),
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
  holder.stored = { data: { rating: 1200, xp: 0, solved: 0, failed: 0 } };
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

  const gaveUp = await postAttempt(attemptBody({ moves: [] }));
  assert.equal(gaveUp.status, 200);
  assert.equal(gaveUp.json.success, false);
  assert.equal((gaveUp.json.progress as { failed: number }).failed, 2);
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
