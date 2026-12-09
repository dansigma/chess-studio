import { runWithExecutionContext } from "vinext/shims/request-context";
import { answerReplaceFrame, answerStatus } from "@/src/lib/ask-master/answer-status";
import assert from "node:assert/strict";
import test, { afterEach, beforeEach, mock } from "node:test";
import { mockFetch, mockSupabaseModules, setCloudflareEnv, type FakeSupabaseState } from "@/src/test-utils/route-test.ts";

const state: FakeSupabaseState = {};
mockSupabaseModules(state);
const { POST } = await import("./route.ts");

const config = {
  ASK_MASTER_BASE_URL: "https://provider.test/v1",
  ASK_MASTER_API_KEY: "secret",
  ASK_MASTER_MODEL: "model",
};
const input = {
  conversationId: "be637361-9949-46af-a7ee-05aa6914da73",
  question: "  Qual é o plano?  ",
  locale: "pt-br",
};
type QuotaRow = { allowed: boolean; reason: string | null; remaining: number };
const quotaRpc = mock.fn<(name: string, args: Record<string, unknown>) => {
  single?: () => Promise<{ data: QuotaRow }>;
  data?: boolean;
}>();
const auth = mock.fn<() => Promise<{ data: { user: { id: string } | null } }>>();
const limit = mock.fn<(input: { key: string }) => Promise<{ success: boolean }>>();
let userId: string;

const originalEnv = process.env;

beforeEach(() => {
  process.env = { ...originalEnv, ...config, ASK_MASTER_USER_DAILY_LIMIT: "4", ASK_MASTER_ADMIN_USER_DAILY_LIMIT: "9", ASK_MASTER_SITE_DAILY_LIMIT: "50" };
  userId = crypto.randomUUID();
  auth.mock.resetCalls();
  auth.mock.mockImplementation(async () => ({ data: { user: { id: userId } } }));
  quotaRpc.mock.resetCalls();
  quotaRpc.mock.mockImplementation((name) => name === "consume_ask_master_question"
    ? { single: async () => ({ data: { allowed: true, reason: null, remaining: 3 } }) }
    : { data: true });
  limit.mock.resetCalls();
  limit.mock.mockImplementation(async () => ({ success: true }));
  state.server = { auth: { getUser: auth } };
  state.service = { rpc: quotaRpc };
  setCloudflareEnv({ RL_AUTH: { limit } });
});

afterEach(() => {
  process.env = originalEnv;
  setCloudflareEnv({});
});

function post(body = JSON.stringify(input)) {
  return POST(new Request("https://app.test/api/ask-master", { method: "POST", body }));
}

for (const key of Object.keys(config)) {
  test(`returns 503 before validation when ${key} is missing`, async () => {
    delete process.env[key];
    const response = await post("!");
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: "unavailable" });
    assert.equal(auth.mock.callCount(), 0);
  });
}

test("rejects invalid request bodies before auth", async () => {
  for (const body of [
    "!",
    "null",
    ...[
      { conversationId: "invalid" },
      { conversationId: input.conversationId + "\n" },
      { locale: "es" },
      { level: null },
      { level: "expert" },
      { question: " " },
      { question: "x".repeat(1001) },
      { question: 1 },
      { intent: null },
      { intent: "other" },
      { intent: ["explain"] },
      { history: null },
      { history: Array(7).fill({ role: "user", text: "Hi" }) },
      { history: [{ role: "system", text: "Hi" }] },
      { history: [{ role: "assistant", text: "x".repeat(4001) }] },
      { context: "é".repeat(8192) },
      { fen: 1 },
      { fen: "x".repeat(101) },
      { gameTitle: null },
      { gameTitle: "x".repeat(121) },
    ].map((override) => JSON.stringify({ ...input, ...override })),
  ]) {
    assert.equal((await post(body)).status, 400, body.slice(0, 100));
  }
  assert.equal(auth.mock.callCount(), 0);
});

test("rejects visitors before the limiter or quota", async () => {
  auth.mock.mockImplementation(async () => ({ data: { user: null } }));
  assert.equal((await post()).status, 401);
  assert.equal(limit.mock.callCount(), 0);
  assert.equal(quotaRpc.mock.callCount(), 0);
});

test("returns 429 for the per-user burst limit before consuming quota", async () => {
  limit.mock.mockImplementation(async () => ({ success: false }));
  const response = await post();
  assert.equal(response.status, 429);
  assert.equal(response.headers.get("Retry-After"), "60");
  assert.deepEqual(limit.mock.calls[0].arguments, [{ key: `ask-master:${userId}` }]);
  assert.equal(quotaRpc.mock.callCount(), 0);
});

for (const reason of ["user_limit", "site_limit", "error"]) {
  test(`stops before the provider on quota result ${reason}`, async (t) => {
    let calls = 0;
    mockFetch(t, () => {
      calls++;
      return null;
    });
    quotaRpc.mock.mockImplementation(() => ({
      single: async () => ({ data: { allowed: false, reason, remaining: 0 } }),
    }));
    const response = await post();
    assert.equal(calls, 0);
    if (reason === "error") {
      assert.equal(response.status, 503);
    } else {
      assert.equal(response.status, 429);
      assert.deepEqual(await response.json(), { error: "quota", reason });
    }
  });
}

test("returns 503 when upstream rejects the request, logging the provider's reason and refunding the quota", async (t) => {
  const log = t.mock.method(console, "error", () => {});
  mockFetch(t, () => new Response("private upstream error", { status: 500 }));
  const response = await post();
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: "upstream" });
  assert.equal(log.mock.callCount(), 1);
  assert.match(String(log.mock.calls[0].arguments[1]), /HTTP 500.*private upstream error/);
  const refunds = quotaRpc.mock.calls.filter(({ arguments: [name] }) => name === "refund_ask_master_question");
  assert.equal(refunds.length, 1);
  assert.deepEqual(refunds[0].arguments, ["refund_ask_master_question", {
    p_user_id: userId, p_day: new Date().toISOString().slice(0, 10),
  }]);
});

test("returns 503 when fetching upstream fails, refunding the quota", async (t) => {
  mockFetch(t, () => { throw new TypeError("fetch failed"); });
  const response = await post();
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: "upstream" });
  assert.equal(quotaRpc.mock.calls.filter(({ arguments: [name] }) => name === "refund_ask_master_question").length, 1);
});

test("logs time-to-first-token and total latency per question", async (t) => {
  const info = t.mock.method(console, "info", () => {});
  mockFetch(t, () => new Response(delta("Answer") + "data: [DONE]\n\n"));
  assert.equal(await (await post()).text(), streamed("Answer", "Answer"));
  assert.equal(info.mock.callCount(), 1);
  const line = String(info.mock.calls[0].arguments[1]);
  assert.match(line, new RegExp(`conversationId=${input.conversationId}`));
  assert.match(line, /ttftMs=\d+ totalMs=\d+ ok=true/);
});

test("consumes quota for the verified user and streams split SSE deltas as they arrive", async (t) => {
  let upstream!: ReadableStreamDefaultController<Uint8Array>;
  const encoder = new TextEncoder();
  const event = (content: string) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\r\n\r\n`;
  mockFetch(t, (_url, init) => {
    const { messages } = JSON.parse(String(init?.body));
    assert.equal(messages.at(-1).content, "Qual é o plano?");
    assert.match(messages[0].content, /players rated 1600–2000/);
    return new Response(new ReadableStream<Uint8Array>({
      start(controller) {
        upstream = controller;
        const first = encoder.encode(": ping\r\n\r\n" + event("Peão"));
        const split = first.indexOf(0xc3) + 1;
        controller.enqueue(first.slice(0, split));
        controller.enqueue(first.slice(split));
      },
    }));
  });
  const response = await post();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Content-Type"), "text/plain; charset=utf-8");
  assert.deepEqual(quotaRpc.mock.calls[0].arguments, ["consume_ask_master_question", {
    p_user_id: userId, p_user_limit: 4, p_site_limit: 50,
  }]);

  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  assert.equal(decoder.decode((await reader.read()).value), answerStatus.analyzing);
  // The first delta reaches the reader before the upstream stream ends.
  assert.equal(decoder.decode((await reader.read()).value), "Peão");
  upstream.enqueue(encoder.encode(event(" central") + "data: [DONE]\n\n" + event("ignored")));
  assert.equal(decoder.decode((await reader.read()).value), " central");
  assert.equal(decoder.decode((await reader.read()).value), answerStatus.checking);
  assert.equal((await reader.read()).done, true);
});

/**
 * Bytes of a verified streamed answer (SIG-1725): the analyzing frame, the
 * provisionally streamed draft, the checking frame, and — only when
 * verification changed the text — a replace frame with the final answer.
 */
const streamed = (provisional: string, final: string) =>
  answerStatus.analyzing + provisional + answerStatus.checking +
  (final === provisional ? "" : answerReplaceFrame + final);
const fen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const delta = (content: string) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;

/** Server fake whose only table is `profiles`, answering `role` (SIG-1725). */
function serverWithProfileRole(role: string) {
  return {
    auth: { getUser: auth },
    from(table: string) {
      assert.equal(table, "profiles");
      return {
        select: () => ({
          eq: () => ({ maybeSingle: async () => ({ data: { role }, error: null }) }),
        }),
      };
    },
  };
}

test("consumes the admin daily limit for admin users, keeping the site limit (SIG-1725)", async (t) => {
  state.server = serverWithProfileRole("admin");
  mockFetch(t, () => new Response(delta("Answer") + "data: [DONE]\n\n"));
  const response = await post();
  assert.equal(response.status, 200);
  assert.equal(await response.text(), streamed("Answer", "Answer"));
  assert.deepEqual(quotaRpc.mock.calls[0].arguments, ["consume_ask_master_question", {
    p_user_id: userId, p_user_limit: 9, p_site_limit: 50,
  }]);
});

test("fails closed to the regular daily limit when role resolution throws (SIG-1725)", async (t) => {
  state.server = {
    auth: { getUser: auth },
    from() { throw new Error("profiles unavailable"); },
  };
  mockFetch(t, () => new Response(delta("Answer") + "data: [DONE]\n\n"));
  const response = await post();
  assert.equal(response.status, 200);
  assert.equal(await response.text(), streamed("Answer", "Answer"));
  assert.deepEqual(quotaRpc.mock.calls[0].arguments, ["consume_ask_master_question", {
    p_user_id: userId, p_user_limit: 4, p_site_limit: 50,
  }]);
});

test("saves the question before generating, then awaits the answer save for each turn", async (t) => {
  const savedQuestions: unknown[] = [];
  const savedAnswers: unknown[] = [];
  const gate = Promise.withResolvers<void>();
  const saving = Promise.withResolvers<void>();
  const rpc = mock.fn(async (name: string, args: Record<string, unknown>) => {
    if (name === "save_ask_master_question") {
      savedQuestions.push(args);
      return { error: null };
    }
    assert.equal(name, "save_ask_master_answer");
    savedAnswers.push(args);
    saving.resolve();
    await gate.promise;
    return { data: true, error: null };
  });
  state.server = { auth: { getUser: auth }, rpc };
  mockFetch(t, () => new Response(delta("Peão") + delta(" central") + "data: [DONE]\n\n"));

  const body = { ...input, fen, gameTitle: "Game" };
  const response = await post(JSON.stringify(body));
  // The question is already saved by the time the response starts streaming.
  assert.equal(savedQuestions.length, 1);
  let closed = false;
  const reading = response.text().then((answer) => {
    closed = true;
    return answer;
  });
  await saving.promise;
  await new Promise(setImmediate);
  assert.equal(closed, false);
  gate.resolve();
  assert.equal(await reading, streamed("Peão central", "Peão central"));

  const followUp = await post(JSON.stringify({
    ...body,
    question: "E depois?",
    history: [{ role: "user", text: "Qual é o plano?" }, { role: "assistant", text: "Peão central" }],
  }));
  assert.equal(await followUp.text(), streamed("Peão central", "Peão central"));
  const { bookKey } = await import("@/src/chess/opening-book.ts");
  const questionArgs = {
    p_id: input.conversationId,
    p_position_key: bookKey(fen).toString(),
    p_fen: fen,
    p_game_title: "Game",
    p_question: "Qual é o plano?",
    p_model: config.ASK_MASTER_MODEL,
  };
  const answerArgs = {
    p_id: input.conversationId,
    p_question: "Qual é o plano?",
    p_answer: "Peão central",
    p_model: config.ASK_MASTER_MODEL,
  };
  assert.deepEqual(savedQuestions, [questionArgs, { ...questionArgs, p_question: "E depois?" }]);
  assert.deepEqual(savedAnswers, [answerArgs, { ...answerArgs, p_question: "E depois?" }]);
});

test("persists citation rows and the XD release in the assistant message", async (t) => {
  let stored: { user_id: string; messages: unknown[] } | null = null;
  const insert = mock.fn(async (row: { user_id: string; messages: unknown[] }) => {
    assert.equal(row.user_id, userId);
    stored = row;
    return { error: null };
  });
  state.server = {
    auth: { getUser: auth },
    from(table: string) {
      assert.equal(table, "ask_master_conversations");
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: stored ? { messages: stored.messages, updated_at: "2026-01-01T00:00:00.000Z" } : null,
            }),
          }),
        }),
        insert,
        update: (row: { messages: unknown[] }) => ({
          eq: () => ({
            eq: () => ({
              select: () => ({
                maybeSingle: async () => {
                  stored = { user_id: userId, messages: row.messages };
                  return { data: { id: input.conversationId } };
                },
              }),
            }),
          }),
        }),
      };
    },
  };
  mockFetch(t, () => new Response(delta("See {{game:42}}.") + "data: [DONE]\n\n"));
  const xdGames = [{ id: "42", white: "White", black: "Black", year: 2025 }];
  const response = await post(JSON.stringify({ ...input, xdRelease: 4, context: { fen, xdGames } }));
  assert.equal(await response.text(), streamed("See {{game:42}}.", "See {{game:42}}."));
  const savedRow = stored as { user_id: string; messages: unknown[] } | null;
  assert.deepEqual(savedRow?.messages, [
    { role: "user", text: "Qual é o plano?" },
    { role: "assistant", text: "See {{game:42}}.", source: { currentFen: fen, xdRelease: 4, xdGames } },
  ]);
});

test("skips saving without a valid FEN, on stream error, truncation, or cancellation", async (t) => {
  const savedNames: string[] = [];
  const rpc = mock.fn(async (name: string) => {
    savedNames.push(name);
    return { data: true, error: null };
  });
  state.server = { auth: { getUser: auth }, rpc };
  let stream: string | ReadableStream<Uint8Array> = delta("Answer") + "data: [DONE]\n\n";
  let hangController: ReadableStreamDefaultController<Uint8Array> | undefined;
  mockFetch(t, (_url, init) => {
    if (typeof stream !== "string") {
      // A hanging upstream that honors the abort signal like a real fetch.
      init?.signal?.addEventListener("abort", () => hangController?.error(new Error("aborted")));
    }
    return new Response(stream);
  });

  for (const position of [undefined, "invalid"]) {
    assert.equal(await (await post(JSON.stringify({ ...input, fen: position }))).text(), streamed("Answer", "Answer"));
  }
  assert.deepEqual(savedNames, []);

  const body = JSON.stringify({ ...input, fen });
  stream = delta("Partial") + 'data: {"error":{"message":"failed"}}\n\n';
  await assert.rejects((await post(body)).text(), /Upstream stream failed/);
  // The question was saved on receipt; the failed answer is not, and the
  // quota reservation is refunded.
  assert.deepEqual(savedNames, ["save_ask_master_question"]);
  assert.equal(quotaRpc.mock.calls.filter(({ arguments: [name] }) => name === "refund_ask_master_question").length, 1);

  // A stream without a finish signal fails in verify mode: the provisional
  // partial must not be presented as the final answer, and it is neither
  // saved nor charged.
  t.mock.method(console, "error", () => {});
  stream = delta("Partial");
  await assert.rejects((await post(body)).text(), /Upstream stream failed/);
  assert.deepEqual(savedNames, ["save_ask_master_question", "save_ask_master_question"]);
  assert.equal(quotaRpc.mock.calls.filter(({ arguments: [name] }) => name === "refund_ask_master_question").length, 2);

  // Without a persisted conversation a disconnect aborts generation, so
  // nothing is saved and the reservation is refunded.
  const tasks: Promise<unknown>[] = [];
  stream = new ReadableStream<Uint8Array>({ start(controller) { hangController = controller; } });
  await runWithExecutionContext(
    { waitUntil: (promise: Promise<unknown>) => { tasks.push(promise); } } as never,
    async () => {
      await (await post(JSON.stringify(input))).body!.cancel();
    },
  );
  await Promise.all(tasks);
  assert.deepEqual(savedNames, ["save_ask_master_question", "save_ask_master_question"]);
  assert.equal(quotaRpc.mock.calls.filter(({ arguments: [name] }) => name === "refund_ask_master_question").length, 3);
});

test("finishes generation and saves the answer after the client disconnects, without refunding", async (t) => {
  const savedNames: string[] = [];
  const savedAnswers: Array<Record<string, unknown>> = [];
  const rpc = mock.fn(async (name: string, args: Record<string, unknown>) => {
    savedNames.push(name);
    if (name === "save_ask_master_answer") savedAnswers.push(args);
    return { data: true, error: null };
  });
  state.server = { auth: { getUser: auth }, rpc };
  const encoder = new TextEncoder();
  let upstream!: ReadableStreamDefaultController<Uint8Array>;
  mockFetch(t, () => new Response(new ReadableStream<Uint8Array>({
    start(controller) { upstream = controller; },
  })));
  const tasks: Promise<unknown>[] = [];
  await runWithExecutionContext(
    { waitUntil: (promise: Promise<unknown>) => { tasks.push(promise); } } as never,
    async () => {
      const response = await post(JSON.stringify({ ...input, fen }));
      assert.equal(response.status, 200);
      // The question reached history before any generation happened.
      assert.deepEqual(savedNames, ["save_ask_master_question"]);
      upstream.enqueue(encoder.encode(delta("Answer")));
      await response.body!.cancel();
      // Generation continues server-side after the disconnect.
      upstream.enqueue(encoder.encode("data: [DONE]\n\n"));
      upstream.close();
    },
  );
  await Promise.all(tasks);
  assert.deepEqual(savedNames, ["save_ask_master_question", "save_ask_master_answer"]);
  assert.deepEqual(savedAnswers, [{
    p_id: input.conversationId,
    p_question: "Qual é o plano?",
    p_answer: "Answer",
    p_model: config.ASK_MASTER_MODEL,
  }]);
  assert.equal(quotaRpc.mock.calls.some(({ arguments: [name] }) => name === "refund_ask_master_question"), false);
});

test("without an execution context a disconnect aborts generation, skips the answer save, and refunds", async (t) => {
  const savedNames: string[] = [];
  const rpc = mock.fn(async (name: string) => {
    savedNames.push(name);
    return { data: true, error: null };
  });
  state.server = { auth: { getUser: auth }, rpc };
  const encoder = new TextEncoder();
  let upstream!: ReadableStreamDefaultController<Uint8Array>;
  let aborted = false;
  mockFetch(t, (_url, init) => {
    init?.signal?.addEventListener("abort", () => {
      aborted = true;
      upstream.error(new Error("aborted"));
    });
    return new Response(new ReadableStream<Uint8Array>({
      start(controller) { upstream = controller; },
    }));
  });
  // Deliberately no runWithExecutionContext: without a Worker context the
  // route must not detach generation from the client signal (SIG-1725 review).
  const response = await post(JSON.stringify({ ...input, fen }));
  assert.equal(response.status, 200);
  assert.deepEqual(savedNames, ["save_ask_master_question"]);
  upstream.enqueue(encoder.encode(delta("Answer")));
  await response.body!.cancel();
  for (let i = 0; i < 50 && !quotaRpc.mock.calls.some(({ arguments: [name] }) => name === "refund_ask_master_question"); i++) {
    await new Promise(setImmediate);
  }
  assert.equal(aborted, true);
  assert.deepEqual(savedNames, ["save_ask_master_question"]);
  assert.equal(quotaRpc.mock.calls.filter(({ arguments: [name] }) => name === "refund_ask_master_question").length, 1);
});

test("logs a failed answer save and still returns the complete answer, without refunding", async (t) => {
  const log = t.mock.method(console, "error", () => {});
  const rpc = mock.fn(async (name: string) =>
    name === "save_ask_master_answer" ? { error: { code: "42501" } } : { data: true, error: null });
  state.server = { auth: { getUser: auth }, rpc };
  mockFetch(t, () => new Response(delta("Answer") + "data: [DONE]\n\n"));
  assert.equal(await (await post(JSON.stringify({ ...input, fen }))).text(), streamed("Answer", "Answer"));
  assert.equal(log.mock.callCount(), 1);
  assert.equal(quotaRpc.mock.calls.some(({ arguments: [name] }) => name === "refund_ask_master_question"), false);
});

test("still answers when the question save fails, without attempting the answer save", async (t) => {
  const log = t.mock.method(console, "error", () => {});
  const rpc = mock.fn(async (name: string) => {
    assert.equal(name, "save_ask_master_question");
    return { error: { code: "42501", message: "denied" } };
  });
  state.server = { auth: { getUser: auth }, rpc };
  mockFetch(t, () => new Response(delta("Answer") + "data: [DONE]\n\n"));
  assert.equal(await (await post(JSON.stringify({ ...input, fen }))).text(), streamed("Answer", "Answer"));
  assert.equal(rpc.mock.callCount(), 1);
  assert.match(String(log.mock.calls[0].arguments[0]), /question save failed/);
  assert.equal(quotaRpc.mock.calls.some(({ arguments: [name] }) => name === "refund_ask_master_question"), false);
});

test("refuses a new conversation at the SIG-1733 cap with a typed 429 and refunds the question", async (t) => {
  let upstreamCalls = 0;
  mockFetch(t, () => {
    upstreamCalls++;
    return new Response(delta("Answer") + "data: [DONE]\n\n");
  });
  const rpc = mock.fn(async (name: string) =>
    name === "save_ask_master_question"
      ? { data: undefined, error: { code: "P0001", message: "quota_ask_master_conversations" } }
      : { data: true, error: null });
  state.server = { auth: { getUser: auth }, rpc };
  const response = await post(JSON.stringify({ ...input, fen }));
  assert.equal(response.status, 429);
  assert.deepEqual(await response.json(), { error: "quota", reason: "conversation_limit" });
  // No generation happens and the reservation is refunded: not charged.
  assert.equal(upstreamCalls, 0);
  assert.equal(rpc.mock.callCount(), 1);
  const refunds = quotaRpc.mock.calls.filter(({ arguments: [name] }) => name === "refund_ask_master_question");
  assert.equal(refunds.length, 1);
  assert.deepEqual(refunds[0].arguments, ["refund_ask_master_question", {
    p_user_id: userId, p_day: new Date().toISOString().slice(0, 10),
  }]);
});

test("saves with the board FEN the widget sends inside context", async (t) => {
  const saved: Array<{ name: string; args: Record<string, unknown> }> = [];
  const rpc = mock.fn(async (name: string, args: Record<string, unknown>) => {
    saved.push({ name, args });
    return { data: true, error: null };
  });
  state.server = { auth: { getUser: auth }, rpc };
  mockFetch(t, () => new Response(delta("Answer") + "data: [DONE]\n\n"));

  assert.equal(await (await post(JSON.stringify({ ...input, context: { fen, moves: [] } }))).text(), streamed("Answer", "Answer"));
  assert.deepEqual(saved.map(({ name }) => name), ["save_ask_master_question", "save_ask_master_answer"]);
  assert.equal(saved[0].args.p_fen, fen);
  assert.equal(saved[1].args.p_answer, "Answer");
});

test("uses an explicit coaching level in the provider prompt", async (t) => {
  mockFetch(t, (_url, init) => {
    const { messages } = JSON.parse(String(init?.body));
    assert.match(messages[0].content, /players rated 2000\+/);
    const event = JSON.stringify({ choices: [{ delta: { content: "A central pawn." } }] });
    return new Response(`data: ${event}\n\ndata: [DONE]\n\n`);
  });
  const response = await post(JSON.stringify({ ...input, level: "2000+" }));
  assert.equal(response.status, 200);
  assert.equal(await response.text(), streamed("A central pawn.", "A central pawn."));
});

for (const [intent, heading] of [
  [undefined, "Na prática"],
  ["free", "Na prática"],
  ["explain", "Por que agir agora"],
  ["model-games", "Partidas modelo"],
  ["study-opening", "Por onde começar"],
] as const) {
  test(`uses the template for ${intent ?? "omitted"} intent`, async (t) => {
    mockFetch(t, (_url, init) => {
      assert.ok(JSON.parse(String(init?.body)).messages[0].content.includes(`### ${heading}`));
      const delta = { choices: [{ delta: { content: "Resposta" } }] };
      return new Response(`data: ${JSON.stringify(delta)}\n\ndata: [DONE]\n\n`);
    });
    const response = await post(JSON.stringify({ ...input, intent }));
    assert.equal(response.status, 200);
    assert.equal(await response.text(), streamed("Resposta", "Resposta"));
  });
}

test("shows and saves an accurate answer without reserving a repair", async (t) => {
  const rpc = mock.fn(async () => ({ data: true, error: null }));
  state.server = { auth: { getUser: auth }, rpc };
  let calls = 0;
  mockFetch(t, () => {
    calls++;
    return new Response(delta(
      'Nb1 attacks c3. [[1.Nc3]]<claims>[{"type":"attacks","piece":"Nb1","target":"c3"}]</claims>',
    ) + "data: [DONE]\n\n");
  });
  const response = await post(JSON.stringify({ ...input, context: { fen, moves: [] } }));
  const answer = "Nb1 attacks c3. [[1.Nc3]]";
  assert.equal(await response.text(), streamed(answer, answer));
  assert.equal(quotaRpc.mock.callCount(), 1);
  assert.equal(calls, 1);
  // One save for the question on receipt, one for the answer on completion.
  assert.equal(rpc.mock.callCount(), 2);
});

for (const allowed of [true, false]) {
  test(`filters false claims and illegal lines with repair quota allowed=${allowed}`, async (t) => {
    const saved: unknown[] = [];
    state.server = {
      auth: { getUser: auth },
      rpc: async (name: string, args: Record<string, unknown>) => {
        if (name === "save_ask_master_answer") saved.push(args.p_answer);
        return { data: true, error: null };
      },
    };
    quotaRpc.mock.mockImplementation((name) => name === "record_ask_master_model_request"
      ? { data: allowed }
      : { single: async () => ({ data: { allowed: true, reason: null, remaining: 3 } }) });
    const falseClaim = '<claims>[{"type":"attacks","piece":"Bc1","target":"h6"}]</claims>';
    const draft = "Bc1 attacks h6. Develop a knight. [[1.Bh6]]" + falseClaim;
    const repair = "The bishop on c1 attacks h6. Control the center. [[1.e4]] [[1.Bh6]]" + falseClaim;
    const gate = Promise.withResolvers<void>();
    const repairStarted = Promise.withResolvers<void>();
    let calls = 0;
    mockFetch(t, async (_url, init) => {
      calls++;
      const { messages } = JSON.parse(String(init?.body));
      if (messages.at(-1).role === "user" && messages.at(-2).role === "assistant") {
        assert.equal(messages.at(-2).content, draft);
        assert.match(messages.at(-1).content, /Attacked squares:/);
        assert.match(messages.at(-1).content, /1\.Bh6/);
        repairStarted.resolve();
        await gate.promise;
        return new Response(delta(repair) + "data: [DONE]\n\n");
      }
      return new Response(delta(draft) + "data: [DONE]\n\n");
    });
    const reading = (await post(JSON.stringify({ ...input, fen }))).text();
    if (allowed) await repairStarted.promise;
    gate.resolve();
    const expected = allowed ? "Control the center. [[1.e4]]" : "Develop a knight.";
    assert.equal(await reading, streamed("Bc1 attacks h6. Develop a knight. [[1.Bh6]]", expected));
    assert.equal(calls, allowed ? 2 : 1);
    assert.equal(quotaRpc.mock.callCount(), 2);
    assert.deepEqual(quotaRpc.mock.calls[1].arguments, ["record_ask_master_model_request", { p_site_limit: 50 }]);
    assert.deepEqual(saved, [expected]);
  });
}

test("repairs a false file claim within the repair budget", async (t) => {
  const rpc = mock.fn(async () => ({ data: true, error: null }));
  state.server = { auth: { getUser: auth }, rpc };
  quotaRpc.mock.mockImplementation((name) => name === "record_ask_master_model_request"
    ? { data: true }
    : { single: async () => ({ data: { allowed: true, reason: null, remaining: 3 } }) });
  t.mock.method(Date, "now", () => 1_000_000);

  const requests: unknown[] = [];
  const answer = "A coluna d está fechada.";
  mockFetch(t, (_url, init) => {
    const { messages } = JSON.parse(String(init?.body));
    requests.push(messages.at(-1).content);
    const output = requests.length === 1
      ? 'A coluna d está aberta.<claims>[{"type":"file","file":"d","state":"open"}]</claims>'
      : answer + '<claims>[{"type":"file","file":"d","state":"closed"}]</claims>';
    return new Response(delta(output) + "data: [DONE]\n\n");
  });

  const response = await post(JSON.stringify({ ...input, fen }));
  assert.equal(await response.text(), streamed("A coluna d está aberta.", answer));
  assert.equal(requests.length, 2);
  assert.match(String(requests[1]), /d-file is closed \(pawns on d2 and d7\)/);
  assert.equal(rpc.mock.callCount(), 2);
});

test("sends copied style-example phrasing to regeneration for explain answers (SIG-1675)", async (t) => {
  const exampleText = "Controlamos o centro com calma e sem pressa nenhuma aqui.";
  state.server = { auth: { getUser: auth }, rpc: async () => ({ data: true, error: null }) };
  state.service = {
    rpc: quotaRpc,
    from(table: string) {
      assert.equal(table, "course_comment_examples");
      return {
        select: () => ({
          eq: async (_column: string, value: string) => {
            assert.equal(value, "pt-br");
            return {
              data: [{ id: "ex-1", language: "pt-br", kind: "our_move", side: "white", text: exampleText }],
              error: null,
            };
          },
        }),
      };
    },
  };
  quotaRpc.mock.mockImplementation((name) => name === "record_ask_master_model_request"
    ? { data: true }
    : { single: async () => ({ data: { allowed: true, reason: null, remaining: 3 } }) });

  const draft = `${exampleText} Desenvolva o centro.<claims>[]</claims>`;
  const repair = "Desenvolva o centro e avance com calma.<claims>[]</claims>";
  let calls = 0;
  mockFetch(t, async (_url, init) => {
    calls++;
    const { messages } = JSON.parse(String(init?.body));
    if (calls === 1) {
      const examplesMessage = messages.find((message: { content: string }) => message.content.startsWith("<style-examples>"));
      assert.ok(examplesMessage, "explain prompt carries the style-examples block");
      assert.ok(examplesMessage.content.includes(exampleText));
      assert.equal(messages.at(-1).content, "Qual é o plano?");
    } else {
      assert.match(messages.at(-1).content, /copiedExample/);
      assert.match(messages.at(-1).content, /consecutive words from a style example/);
      assert.match(messages.at(-1).content, /Controlamos o centro com calma e sem pressa nenhuma/);
    }
    return new Response(delta(calls === 1 ? draft : repair) + "data: [DONE]\n\n");
  });

  const response = await post(JSON.stringify({ ...input, fen, intent: "explain" }));
  assert.equal(await response.text(), streamed(`${exampleText} Desenvolva o centro.`, "Desenvolva o centro e avance com calma."));
  assert.equal(calls, 2);
  assert.equal(quotaRpc.mock.callCount(), 2);
});

test("strips a false file claim when the draft already took longer than the repair budget", async (t) => {
  state.server = { auth: { getUser: auth }, rpc: async () => ({ data: true, error: null }) };
  quotaRpc.mock.resetCalls();
  let now = 1_000_000;
  t.mock.method(Date, "now", () => now);
  let calls = 0;
  mockFetch(t, () => {
    calls++;
    now += 70_000; // the slow draft
    return new Response(delta(
      'A coluna d está aberta. Controle o centro.<claims>[{"type":"file","file":"d","state":"open"}]</claims>',
    ) + "data: [DONE]\n\n");
  });
  const response = await post(JSON.stringify({ ...input, context: { fen, moves: [] } }));
  assert.equal(await response.text(), streamed("A coluna d está aberta. Controle o centro.", "Controle o centro."));
  assert.equal(calls, 1);
  assert.equal(quotaRpc.mock.calls.some(({ arguments: [name] }) => name === "record_ask_master_model_request"), false);
});

const evalContext = { fen, moves: [], engine: [{ san: ["e4"], eval: "+0.10" }], lichess: [], xd: [] };

test("sends failed evaluation sentences and legal-move reasons to the repair call", async (t) => {
  state.server = { auth: { getUser: auth }, rpc: async () => ({ data: true, error: null }) };
  quotaRpc.mock.mockImplementation((name) => name === "record_ask_master_model_request"
    ? { data: true }
    : { single: async () => ({ data: { allowed: true, reason: null, remaining: 3 } }) });
  const draft = "White is winning. Develop a knight. [[1.e5]]";
  const repair = "The position is equal. Develop a knight. [[1.e4]]";
  let calls = 0;
  mockFetch(t, async (_url, init) => {
    calls++;
    const { messages } = JSON.parse(String(init?.body));
    if (messages.at(-1).role === "user" && messages.at(-2).role === "assistant") {
      assert.equal(messages.at(-2).content, draft);
      const auditData = messages.at(-1).content;
      assert.match(auditData, /falseEvalSentences/);
      assert.match(auditData, /White is winning\./);
      assert.match(auditData, /\+0\.10/);
      assert.match(auditData, /1\.e5 is illegal here; legal moves here:.*e4/);
      return new Response(delta(repair) + "data: [DONE]\n\n");
    }
    return new Response(delta(draft) + "data: [DONE]\n\n");
  });
  const response = await post(JSON.stringify({ ...input, fen, context: evalContext }));
  assert.equal(await response.text(), streamed(draft, repair));
  assert.equal(calls, 2);
});

test("strips failed evaluation sentences and illegal-line sentences when no repair is reserved", async (t) => {
  state.server = { auth: { getUser: auth }, rpc: async () => ({ data: true, error: null }) };
  quotaRpc.mock.mockImplementation((name) => name === "record_ask_master_model_request"
    ? { data: false }
    : { single: async () => ({ data: { allowed: true, reason: null, remaining: 3 } }) });
  let calls = 0;
  mockFetch(t, () => {
    calls++;
    return new Response(delta("White is winning. Develop a knight. [[1.e5]]") + "data: [DONE]\n\n");
  });
  const response = await post(JSON.stringify({ ...input, fen, context: evalContext }));
  assert.equal(await response.text(), streamed("White is winning. Develop a knight. [[1.e5]]", "Develop a knight."));
  assert.equal(calls, 1);
});
