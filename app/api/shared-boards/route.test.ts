import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test, { afterEach, beforeEach, mock } from "node:test";
import { nextTestIp, mockSupabaseModules, setCloudflareEnv, type FakeSupabaseState } from "@/src/test-utils/route-test.ts";

const state: FakeSupabaseState = {};
mockSupabaseModules(state);
const { POST, GET } = await import("./route.ts");
const { DELETE } = await import("./[id]/route.ts");
const { GET: VIEW } = await import("./view/[token]/route.ts");

const url = "https://app.test/api/shared-boards";
const id = crypto.randomUUID();
const snapshot = { title: "Prep", pgn: "1. e4 *", orientation: "white" };
const createdAt = "2026-11-29T00:00:00Z";
const expiresAt = "2027-02-27T00:00:00Z";
let userId: string;
let count: number;
let insertError: { code: string; message: string } | null;
let calls: unknown[][];
let owned: boolean;
let storedHash: string;
let revokedAt: string | null;
let expired: boolean;
const allow = mock.fn<(input: { key: string }) => Promise<{ success: boolean }>>(async () => ({ success: true }));

beforeEach(() => {
  userId = crypto.randomUUID();
  count = 0;
  insertError = null;
  calls = [];
  owned = true;
  storedHash = "";
  revokedAt = null;
  expired = false;
  allow.mock.resetCalls();
  allow.mock.mockImplementation(async () => ({ success: true }));
  setCloudflareEnv({ RL_30_MIN: { limit: allow }, RL_60_MIN: { limit: allow } });
  state.server = {
    auth: { getUser: async () => ({ data: { user: { id: userId } } }) },
    from(table: string) {
      assert.equal(table, "shared_boards");
      const query = {
        select(columns: string, options?: unknown) {
          calls.push(["select", columns, options]);
          return this;
        },
        eq(column: string, value: string) {
          calls.push(["eq", column, value]);
          return this;
        },
        is(column: string, value: null) {
          calls.push(["is", column, value]);
          return this;
        },
        gt(column: string, value: string) {
          calls.push(["gt", column, value]);
          return { ...query, count, error: null };
        },
        order(column: string, options: unknown) {
          calls.push(["order", column, options]);
          const { title, orientation } = snapshot;
          return { data: [{ id, title, orientation, created_at: createdAt, expires_at: expiresAt }], error: null };
        },
        insert(row: { token_hash: string }) {
          calls.push(["insert", row]);
          storedHash = row.token_hash;
          return this;
        },
        single() {
          return { data: { id, expires_at: expiresAt }, error: insertError };
        },
        update(row: { revoked_at: string }) {
          calls.push(["update", row]);
          return {
            ...query,
            maybeSingle() {
              if (!owned || revokedAt) return { data: null };
              revokedAt = row.revoked_at;
              return { data: { id } };
            },
          };
        },
      };
      return query;
    },
  };
  state.public = {
    rpc(name: string, args: { p_token_hash: string }) {
      calls.push(["rpc", name, args]);
      return {
        maybeSingle: async () => ({
          data: args.p_token_hash === storedHash && !revokedAt && !expired ? snapshot : null,
          error: null,
        }),
      };
    },
  };
});

afterEach(() => setCloudflareEnv({}));

function create(body: unknown = snapshot) {
  return POST(new Request(url, { method: "POST", body: JSON.stringify(body) }));
}

function revoke(value = id) {
  return DELETE(new Request(`${url}/${value}`, { method: "DELETE" }), { params: Promise.resolve({ id: value }) });
}

function view(token: string, ip = nextTestIp()) {
  const request = new Request(`${url}/view/${token}`, { headers: { "cf-connecting-ip": ip } });
  return VIEW(request, { params: Promise.resolve({ token }) });
}

test("creates a snapshot and returns the raw token once, with only its hash sent to Supabase", async () => {
  const response = await create({ ...snapshot, owner_id: "ignored", expires_at: "ignored" });
  assert.equal(response.status, 201);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  const { token, ...link } = await response.json();
  assert.match(token, /^[0-9a-f]{64}$/);
  assert.deepEqual(link, { id, expiresAt });
  const hash = createHash("sha256").update(token).digest("hex");
  assert.deepEqual(calls, [
    ["select", "id", { count: "exact", head: true }],
    ["eq", "owner_id", userId],
    ["is", "revoked_at", null],
    ["gt", "expires_at", calls[3][2]],
    ["insert", { ...snapshot, owner_id: userId, token_hash: hash }],
    ["select", "id, expires_at", undefined],
  ]);
  assert.ok(Number.isFinite(Date.parse(String(calls[3][2]))));

  state.server = undefined;
  const publicResponse = await view(token);
  assert.equal(publicResponse.status, 200);
  assert.equal(publicResponse.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await publicResponse.json(), snapshot);
  assert.deepEqual(calls.at(-1), ["rpc", "shared_board_by_token", { p_token_hash: hash }]);
});

test("lists only live owner links, newest first, with metadata", async () => {
  const response = await GET();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  const { title, orientation } = snapshot;
  assert.deepEqual(await response.json(), { links: [{ id, title, orientation, createdAt, expiresAt }] });
  assert.deepEqual(calls, [
    ["select", "id, title, orientation, created_at, expires_at", undefined],
    ["eq", "owner_id", userId],
    ["is", "revoked_at", null],
    ["gt", "expires_at", calls[3][2]],
    ["order", "created_at", { ascending: false }],
  ]);
  assert.ok(Number.isFinite(Date.parse(String(calls[3][2]))));
});

test("revokes only an owned link and returns 404 for a revoked or unowned link", async () => {
  const { token } = await (await create()).json();
  calls = [];
  assert.equal((await revoke()).status, 204);
  assert.deepEqual(calls, [
    ["update", { revoked_at: revokedAt }],
    ["eq", "owner_id", userId],
    ["eq", "id", id],
    ["is", "revoked_at", null],
    ["select", "id", undefined],
  ]);
  assert.ok(revokedAt);
  assert.equal((await view(token)).status, 404);
  assert.equal((await revoke()).status, 404);
  owned = false;
  revokedAt = null;
  assert.equal((await revoke()).status, 404);
  assert.equal((await revoke(id + "\n")).status, 400);
});

test("returns 404 for expired, unknown and malformed tokens", async () => {
  const { token } = await (await create()).json();
  expired = true;
  assert.equal((await view(token)).status, 404);
  assert.equal((await view("a".repeat(64))).status, 404);
  calls = [];
  assert.equal((await view("bad-token")).status, 404);
  assert.deepEqual(calls, []);
});

test("rejects invalid JSON, invalid fields and oversized PGN before querying Supabase", async () => {
  assert.equal((await POST(new Request(url, { method: "POST", body: "{" }))).status, 400);
  assert.equal((await create({ ...snapshot, orientation: "invalid" })).status, 400);
  assert.equal((await create({ ...snapshot, pgn: "é".repeat(1_000_001) })).status, 413);
  assert.deepEqual(calls, []);
});

test("rejects creation at quota and maps a concurrent database quota rejection", async () => {
  count = 50;
  const atQuota = await create();
  assert.equal(atQuota.status, 409);
  assert.deepEqual(await atQuota.json(), { error: "quota_shared_boards" });
  assert.ok(!calls.some(([method]) => method === "insert"));

  count = 49;
  insertError = { code: "P0001", message: "quota_shared_boards" };
  assert.equal((await create()).status, 409);
});

test("owner routes require authentication", async () => {
  state.server = { auth: { getUser: async () => ({ data: { user: null } }) } };
  assert.equal((await create()).status, 401);
  assert.equal((await GET()).status, 401);
  assert.equal((await revoke()).status, 401);
  assert.equal(allow.mock.callCount(), 0);
});

test("rate limits creation per owner and public reads per IP", async () => {
  allow.mock.mockImplementation(async () => ({ success: false }));
  const ip = nextTestIp();
  for (const response of [await create(), await view("a".repeat(64), ip)]) {
    assert.equal(response.status, 429);
    assert.equal(response.headers.get("Retry-After"), "60");
  }
  assert.deepEqual(allow.mock.calls.map(({ arguments: args }) => args), [
    [{ key: `shared-boards-create:${userId}` }],
    [{ key: `shared-boards-view:${ip}` }],
  ]);
  assert.deepEqual(calls, []);
});
