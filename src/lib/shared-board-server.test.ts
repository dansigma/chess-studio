import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { mockSupabaseModules, type FakeSupabaseState } from "@/src/test-utils/route-test.ts";

// The loader binds to `createPublicServerSupabase` at import time, so the
// mock modules must be registered before importing it (holder pattern).
const state: FakeSupabaseState = {};
mockSupabaseModules(state);
const { loadSharedBoardSnapshot } = await import("./shared-board-server.ts");

const TOKEN = "a".repeat(64);
const snapshot = { title: "Prep", pgn: "1. e4 *", orientation: "white" as const };

function publicClient(result: { data: unknown; error: unknown }, calls: unknown[][]) {
  return {
    rpc(name: string, args: { p_token_hash: string }) {
      calls.push(["rpc", name, args]);
      return { maybeSingle: async () => result };
    },
  };
}

test("malformed token is not_found without querying Supabase", async () => {
  const calls: unknown[][] = [];
  state.public = publicClient({ data: snapshot, error: null }, calls);
  assert.deepEqual(await loadSharedBoardSnapshot("bad-token"), { status: "not_found" });
  assert.deepEqual(calls, []);
});

test("unconfigured Supabase is unavailable (callers fall back to the client fetch)", async () => {
  state.public = undefined;
  assert.deepEqual(await loadSharedBoardSnapshot(TOKEN), { status: "unavailable" });
});

test("RPC error is unavailable, never not_found", async () => {
  const calls: unknown[][] = [];
  state.public = publicClient({ data: null, error: { message: "boom" } }, calls);
  assert.deepEqual(await loadSharedBoardSnapshot(TOKEN), { status: "unavailable" });
});

test("unknown, revoked and expired tokens collapse to not_found (404)", async () => {
  const calls: unknown[][] = [];
  state.public = publicClient({ data: null, error: null }, calls);
  assert.deepEqual(await loadSharedBoardSnapshot(TOKEN), { status: "not_found" });
  const hash = createHash("sha256").update(TOKEN).digest("hex");
  assert.deepEqual(calls, [["rpc", "shared_board_by_token", { p_token_hash: hash }]]);
});

test("live token resolves the snapshot through the token RPC", async () => {
  const calls: unknown[][] = [];
  state.public = publicClient({ data: snapshot, error: null }, calls);
  assert.deepEqual(await loadSharedBoardSnapshot(TOKEN), { status: "ok", snapshot });
});

// OCR (SIG-1724): the RPC row is normalized, never trusted by cast. A row
// off the snapshot contract is `not_found` (immutable rows never heal),
// while a well-formed row still resolves (covered above).
test("off-contract RPC rows are not_found, never a cast snapshot", async () => {
  const malformed: unknown[] = [
    { title: 42, pgn: "1. e4 *", orientation: "white" },
    { title: "Prep", pgn: null, orientation: "white" },
    { title: "Prep", pgn: "1. e4 *", orientation: "White" },
    { title: "Prep", pgn: "1. e4 *", orientation: null },
    { pgn: "1. e4 *", orientation: "white" },
  ];
  for (const row of malformed) {
    const calls: unknown[][] = [];
    state.public = publicClient({ data: row, error: null }, calls);
    assert.deepEqual(await loadSharedBoardSnapshot(TOKEN), { status: "not_found" }, JSON.stringify(row));
  }
});
