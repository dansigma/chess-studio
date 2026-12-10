import assert from "node:assert/strict";
import test, { afterEach, beforeEach, mock } from "node:test";
import {
  jsonResponse,
  mockFetch,
  mockSupabaseModules,
  setCloudflareEnv,
  type FakeSupabaseState,
} from "@/src/test-utils/route-test.ts";
import { OPENROUTER_DECISIONS_URL } from "@/src/courses/community/moderation.ts";

const state: FakeSupabaseState = {};
mockSupabaseModules(state);
const { GET, PUT } = await import("./route.ts");

const auth = mock.fn<
  () => Promise<{ data: { user: { id: string; user_metadata?: Record<string, unknown> } | null }; error: unknown }>
>();
const selectProfile = mock.fn<() => Promise<{ data: { display_name: string } | null; error: unknown }>>();
const upsertProfile = mock.fn<
  (row: Record<string, unknown>, opts: Record<string, unknown>) => Promise<{ error: unknown }>
>();
const limit = mock.fn<(input: { key: string }) => Promise<{ success: boolean }>>();

let userId: string;
const originalEnv = process.env;

beforeEach(() => {
  process.env = {
    ...originalEnv,
    OPENROUTER_API_KEY: "or-test-key",
    COMMENT_MODERATION_MODEL: "microsoft/microsoft-decision-1",
    COMMENT_MODERATION_HIDE: "0.85",
  };
  userId = crypto.randomUUID();
  auth.mock.resetCalls();
  auth.mock.mockImplementation(async () => ({
    data: { user: { id: userId, user_metadata: { display_name: "  Danilo Alves  " } } },
    error: null,
  }));

  selectProfile.mock.resetCalls();
  selectProfile.mock.mockImplementation(async () => ({ data: null, error: null }));

  upsertProfile.mock.resetCalls();
  upsertProfile.mock.mockImplementation(async () => ({ error: null }));

  limit.mock.resetCalls();
  limit.mock.mockImplementation(async () => ({ success: true }));

  state.server = {
    auth: { getUser: auth },
    from(table: string) {
      if (table === "public_profiles") {
        return {
          select() {
            return {
              eq() {
                return { maybeSingle: selectProfile };
              },
            };
          },
        };
      }
      throw new Error(`Unexpected server table: ${table}`);
    },
  };
  state.service = {
    from(table: string) {
      if (table === "public_profiles") {
        return { upsert: upsertProfile };
      }
      throw new Error(`Unexpected service table: ${table}`);
    },
  };
  setCloudflareEnv({ RL_AUTH: { limit } });
});

afterEach(() => {
  process.env = originalEnv;
  setCloudflareEnv({});
});

function put(body: unknown) {
  return PUT(
    new Request("https://app.test/api/public-profile", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
}

test("GET returns 401 without authenticated session", async () => {
  auth.mock.mockImplementation(async () => ({ data: { user: null }, error: null }));
  const res = await GET();
  assert.equal(res.status, 401);
});

test("GET returns current displayName and first-word suggestion from user_metadata", async () => {
  selectProfile.mock.mockImplementation(async () => ({ data: { display_name: "GM Danilo" }, error: null }));
  const res = await GET();
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), {
    displayName: "GM Danilo",
    suggestion: "Danilo",
  });
});

test("PUT returns 401 without authenticated session", async () => {
  auth.mock.mockImplementation(async () => ({ data: { user: null }, error: null }));
  const res = await put({ displayName: "Magnus" });
  assert.equal(res.status, 401);
  assert.equal(upsertProfile.mock.callCount(), 0);
});

test("PUT returns 400 invalid when name is too short, too long, or malformed", async () => {
  for (const invalid of ["not-json", {}, { displayName: "A" }, { displayName: "   A  " }, { displayName: "x".repeat(25) }]) {
    const res = await put(invalid);
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { ok: false, reason: "invalid" });
  }
  assert.equal(auth.mock.callCount(), 0);
});

test("PUT returns 429 when rate limited", async () => {
  limit.mock.mockImplementation(async () => ({ success: false }));
  const res = await put({ displayName: "Magnus" });
  assert.equal(res.status, 429);
  assert.deepEqual(await res.json(), { ok: false, reason: "rate_limited" });
});

test("PUT refuses offensive/advertising name when model score meets hide threshold", async (t) => {
  mockFetch(t, (url) => {
    if (url === OPENROUTER_DECISIONS_URL) {
      return jsonResponse({
        model: "microsoft/microsoft-decision-1",
        answers: {
          nome: {
            type: "choice",
            choice: "propaganda",
            probabilities: { ok: 0.05, ofensivo: 0.10, propaganda: 0.85 },
          },
        },
      });
    }
    return null;
  });

  const res = await put({ displayName: "CompreCursos.com" });
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { ok: false, reason: "rejected" });
  assert.equal(upsertProfile.mock.callCount(), 0);
});

test("PUT accepts and upserts when model errors (fail open)", async (t) => {
  mockFetch(t, (url) => {
    if (url === OPENROUTER_DECISIONS_URL) {
      return jsonResponse({ error: "upstream down" }, 502);
    }
    return null;
  });

  const res = await put({ displayName: "  GM  Capablanca  " });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, displayName: "GM Capablanca" });
  assert.equal(upsertProfile.mock.callCount(), 1);
  const [row] = upsertProfile.mock.calls[0].arguments;
  assert.equal(row.user_id, userId);
  assert.equal(row.display_name, "GM Capablanca");
});

test("PUT is disabled without OPENROUTER_API_KEY and upserts without fetching", async (t) => {
  delete process.env.OPENROUTER_API_KEY;
  let fetched = false;
  mockFetch(t, () => {
    fetched = true;
    return null;
  });

  const res = await put({ displayName: "Tal" });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, displayName: "Tal" });
  assert.equal(fetched, false);
  assert.equal(upsertProfile.mock.callCount(), 1);
});

test("PUT moderation request asks OpenRouter for zero data retention", async (t) => {
  let capturedBody: string | undefined;
  mockFetch(t, (url, init) => {
    if (url === OPENROUTER_DECISIONS_URL) {
      capturedBody = String(init?.body);
      return jsonResponse({
        model: "microsoft/microsoft-decision-1",
        answers: {
          nome: {
            type: "choice",
            choice: "ok",
            probabilities: { ok: 0.99, ofensivo: 0.01, propaganda: 0.0 },
          },
        },
      });
    }
    return null;
  });

  const res = await put({ displayName: "Capablanca" });
  assert.equal(res.status, 200);
  assert.ok(capturedBody, "expected an OpenRouter request body");
  const body = JSON.parse(capturedBody);
  assert.deepEqual(body.provider, { zdr: true });
});
