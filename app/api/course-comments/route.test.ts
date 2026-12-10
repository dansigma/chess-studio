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
const { POST } = await import("./route.ts");

const COURSE_ID = "16620000-0000-4000-8000-000000000101";
const VARIATION_ID = "line-1";

const auth = mock.fn<() => Promise<{ data: { user: { id: string } | null }; error: unknown }>>();
const userRpc = mock.fn<(name: string, args: Record<string, unknown>) => Promise<{ data: boolean; error: unknown }>>();
const insertComment = mock.fn<(row: Record<string, unknown>) => Promise<{ error: { code?: string; message?: string } | null }>>();
const selectPublicProfile = mock.fn<() => Promise<{ data: { display_name: string } | null; error: unknown }>>();
const limit = mock.fn<(input: { key: string }) => Promise<{ success: boolean }>>();

let userId: string;
const originalEnv = process.env;

beforeEach(() => {
  process.env = {
    ...originalEnv,
    OPENROUTER_API_KEY: "or-test-key",
    COMMENT_MODERATION_MODEL: "microsoft/microsoft-decision-1",
    COMMENT_MODERATION_HIDE: "0.85",
    COMMENT_MODERATION_REVIEW: "0.40",
  };
  userId = crypto.randomUUID();
  auth.mock.resetCalls();
  auth.mock.mockImplementation(async () => ({ data: { user: { id: userId } }, error: null }));

  userRpc.mock.resetCalls();
  userRpc.mock.mockImplementation(async () => ({ data: true, error: null }));

  insertComment.mock.resetCalls();
  insertComment.mock.mockImplementation(async () => ({ error: null }));

  selectPublicProfile.mock.resetCalls();
  selectPublicProfile.mock.mockImplementation(async () => ({ data: { display_name: "GM Test" }, error: null }));

  limit.mock.resetCalls();
  limit.mock.mockImplementation(async () => ({ success: true }));

  state.server = {
    auth: { getUser: auth },
    rpc: userRpc,
  };
  state.service = {
    from(table: string) {
      if (table === "courses") {
        return {
          select() {
            return {
              eq() {
                return {
                  async maybeSingle() {
                    return {
                      data: {
                        title: "Siciliana Najdorf",
                        outline: [
                          {
                            id: "ch1",
                            title: "Capitulo 1",
                            variations: [{ id: VARIATION_ID, title: "6. Bg5 e6" }],
                          },
                        ],
                      },
                    };
                  },
                };
              },
            };
          },
        };
      }
      if (table === "course_comments") {
        return { insert: insertComment };
      }
      if (table === "public_profiles") {
        return {
          select() {
            return {
              eq() {
                return { maybeSingle: selectPublicProfile };
              },
            };
          },
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
  };
  setCloudflareEnv({ RL_AUTH: { limit } });
});

afterEach(() => {
  process.env = originalEnv;
  setCloudflareEnv({});
});

function post(body: unknown = {
  courseId: COURSE_ID,
  variationId: VARIATION_ID,
  body: "Mata o bispo em f7!",
  isPrivate: false,
}) {
  return POST(
    new Request("https://app.test/api/course-comments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
}

test("returns 400 on invalid request body", async () => {
  for (const invalid of [
    "not-json",
    { courseId: "not-a-uuid", variationId: VARIATION_ID, body: "ok", isPrivate: false },
    { courseId: COURSE_ID, variationId: "", body: "ok", isPrivate: false },
    { courseId: COURSE_ID, variationId: VARIATION_ID, body: "   ", isPrivate: false },
    { courseId: COURSE_ID, variationId: VARIATION_ID, body: "ok", isPrivate: "no" },
  ]) {
    const res = await post(invalid);
    assert.equal(res.status, 400);
  }
  assert.equal(auth.mock.callCount(), 0);
});

test("returns 401 without authenticated session", async () => {
  auth.mock.mockImplementation(async () => ({ data: { user: null }, error: null }));
  const res = await post();
  assert.equal(res.status, 401);
  assert.equal(limit.mock.callCount(), 0);
});

test("returns 429 when rate limited", async () => {
  limit.mock.mockImplementation(async () => ({ success: false }));
  const res = await post();
  assert.equal(res.status, 429);
  assert.deepEqual(await res.json(), { ok: false, reason: "rate_limited" });
});

test("returns 403 when user cannot access course", async () => {
  userRpc.mock.mockImplementation(async (name) => ({
    data: name === "can_access_course" ? false : true,
    error: null,
  }));
  const res = await post();
  assert.equal(res.status, 403);
  assert.equal(insertComment.mock.callCount(), 0);
});

test("returns 404 when variation does not exist in course", async () => {
  userRpc.mock.mockImplementation(async (name) => ({
    data: name === "course_has_line" ? false : true,
    error: null,
  }));
  const res = await post();
  assert.equal(res.status, 404);
  assert.equal(insertComment.mock.callCount(), 0);
});

test("private note skips moderation and inserts immediately", async (t) => {
  let fetchCalls = 0;
  mockFetch(t, () => {
    fetchCalls += 1;
    return null;
  });

  const res = await post({
    courseId: COURSE_ID,
    variationId: VARIATION_ID,
    body: "Minha nota privada",
    isPrivate: true,
  });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, held: false });
  assert.equal(fetchCalls, 0);
  assert.equal(insertComment.mock.callCount(), 1);
  const inserted = insertComment.mock.calls[0].arguments[0];
  assert.equal(inserted.user_id, userId);
  assert.equal(inserted.is_private, true);
  assert.equal(inserted.hidden, false);
  assert.equal(inserted.needs_review, false);
  assert.equal(inserted.moderation_label, null);
});

test("public comment above hide threshold is held (hidden=true, hidden_reason='model', held=true)", async (t) => {
  mockFetch(t, (url) => {
    if (url === OPENROUTER_DECISIONS_URL) {
      return jsonResponse({
        model: "microsoft/microsoft-decision-1",
        answers: {
          moderacao: {
            type: "choice",
            choice: "spam",
            probabilities: { ok: 0.02, spam: 0.96, ofensivo: 0.02, fora_do_assunto: 0 },
          },
        },
      });
    }
    return null;
  });

  const res = await post({
    courseId: COURSE_ID,
    variationId: VARIATION_ID,
    body: "Compre moedas agora!",
    isPrivate: false,
  });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, held: true });
  const inserted = insertComment.mock.calls[0].arguments[0];
  assert.equal(inserted.hidden, true);
  assert.equal(inserted.hidden_reason, "model");
  assert.equal(inserted.needs_review, false);
  assert.equal(inserted.moderation_label, "spam");
  assert.equal(inserted.moderation_model, "microsoft/microsoft-decision-1");
});

test("public comment on model error publishes with needs_review=true and held=false", async (t) => {
  mockFetch(t, (url) => {
    if (url === OPENROUTER_DECISIONS_URL) {
      return new Response("bad gateway", { status: 502 });
    }
    return null;
  });

  const res = await post();
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, held: false });
  const inserted = insertComment.mock.calls[0].arguments[0];
  assert.equal(inserted.hidden, false);
  assert.equal(inserted.hidden_reason, null);
  assert.equal(inserted.needs_review, true);
});

test("maps database trigger errors to 400 with typed reason", async (t) => {
  mockFetch(t, (url) => {
    if (url === OPENROUTER_DECISIONS_URL) {
      return jsonResponse({
        model: "microsoft/microsoft-decision-1",
        answers: {
          moderacao: {
            type: "choice",
            choice: "ok",
            probabilities: { ok: 0.99, spam: 0, ofensivo: 0.01, fora_do_assunto: 0 },
          },
        },
      });
    }
    return null;
  });

  insertComment.mock.mockImplementation(async () => ({
    error: { code: "P0001", message: "links_not_allowed" },
  }));

  const res = await post();
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { ok: false, reason: "links_not_allowed" });

  insertComment.mock.mockImplementation(async () => ({
    error: { code: "P0001", message: "rate_limited" },
  }));

  const rateRes = await post();
  assert.equal(rateRes.status, 400);
  assert.deepEqual(await rateRes.json(), { ok: false, reason: "rate_limited" });
});

test("public comment without a public display name returns 400 needs_name", async () => {
  selectPublicProfile.mock.mockImplementation(async () => ({ data: null, error: null }));
  const res = await post();
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { ok: false, reason: "needs_name" });
  assert.equal(insertComment.mock.callCount(), 0);
});

test("private note succeeds even without a public display name", async () => {
  selectPublicProfile.mock.mockImplementation(async () => ({ data: null, error: null }));
  const res = await post({
    courseId: COURSE_ID,
    variationId: VARIATION_ID,
    body: "Minha nota privada",
    isPrivate: true,
  });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, held: false });
  assert.equal(insertComment.mock.callCount(), 1);
});

test("public comment moderation request asks OpenRouter for zero data retention", async (t) => {
  let capturedBody: string | undefined;
  mockFetch(t, (url, init) => {
    if (url === OPENROUTER_DECISIONS_URL) {
      capturedBody = String(init?.body);
      return jsonResponse({
        model: "microsoft/microsoft-decision-1",
        answers: {
          moderacao: {
            type: "choice",
            choice: "ok",
            probabilities: { ok: 0.99, spam: 0, ofensivo: 0.01, fora_do_assunto: 0 },
          },
        },
      });
    }
    return null;
  });

  const res = await post();
  assert.equal(res.status, 200);
  assert.ok(capturedBody, "expected an OpenRouter request body");
  const body = JSON.parse(capturedBody);
  assert.deepEqual(body.provider, { zdr: true });
});
