import { answerStatus } from "@/src/lib/ask-master/answer-status";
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
  process.env = { ...originalEnv, ...config, ASK_MASTER_USER_DAILY_LIMIT: "4", ASK_MASTER_SITE_DAILY_LIMIT: "50" };
  userId = crypto.randomUUID();
  auth.mock.resetCalls();
  auth.mock.mockImplementation(async () => ({ data: { user: { id: userId } } }));
  quotaRpc.mock.resetCalls();
  quotaRpc.mock.mockImplementation(() => ({
    single: async () => ({ data: { allowed: true, reason: null, remaining: 3 } }),
  }));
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

test("returns 503 when upstream rejects the request, logging the provider's reason", async (t) => {
  const log = t.mock.method(console, "error", () => {});
  mockFetch(t, () => new Response("private upstream error", { status: 500 }));
  const response = await post();
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: "upstream" });
  assert.equal(log.mock.callCount(), 1);
  assert.match(String(log.mock.calls[0].arguments[1]), /HTTP 500.*private upstream error/);
});

test("returns 503 when fetching upstream fails", async (t) => {
  mockFetch(t, () => { throw new TypeError("fetch failed"); });
  const response = await post();
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: "upstream" });
});

test("consumes quota for the verified user and buffers split SSE deltas", async (t) => {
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
  upstream.enqueue(encoder.encode(event(" central") + "data: [DONE]\n\n" + event("ignored")));
  assert.equal(decoder.decode((await reader.read()).value), answerStatus.checking);
  assert.equal(decoder.decode((await reader.read()).value), "Peão central");
  assert.equal((await reader.read()).done, true);
});

const statuses = answerStatus.analyzing + answerStatus.checking;
const fen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const delta = (content: string) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;

test("awaits the session save and submits only the new turn for each answer", async (t) => {
  const saved: unknown[] = [];
  const gate = Promise.withResolvers<void>();
  const saving = Promise.withResolvers<void>();
  const rpc = mock.fn(async (name: string, args: Record<string, unknown>) => {
    assert.equal(name, "save_ask_master_conversation_turn");
    saved.push(args);
    saving.resolve();
    await gate.promise;
    return { error: null };
  });
  state.server = { auth: { getUser: auth }, rpc };
  mockFetch(t, () => new Response(delta("Peão") + delta(" central") + "data: [DONE]\n\n"));

  const body = { ...input, fen, gameTitle: "Game" };
  const response = await post(JSON.stringify(body));
  let closed = false;
  const reading = response.text().then((answer) => {
    closed = true;
    return answer;
  });
  await saving.promise;
  await new Promise(setImmediate);
  assert.equal(closed, false);
  gate.resolve();
  assert.equal(await reading, statuses + "Peão central");

  const followUp = await post(JSON.stringify({
    ...body,
    question: "E depois?",
    history: [{ role: "user", text: "Qual é o plano?" }, { role: "assistant", text: "Peão central" }],
  }));
  assert.equal(await followUp.text(), statuses + "Peão central");
  const { bookKey } = await import("@/src/chess/opening-book.ts");
  const args = {
    p_id: input.conversationId,
    p_position_key: bookKey(fen).toString(),
    p_fen: fen,
    p_game_title: "Game",
    p_question: "Qual é o plano?",
    p_answer: "Peão central",
    p_model: config.ASK_MASTER_MODEL,
  };
  assert.deepEqual(saved, [args, { ...args, p_question: "E depois?" }]);
});

test("persists citation rows and the XD release in the assistant message", async (t) => {
  const insert = mock.fn(async (row: { user_id: string; messages: unknown[] }) => {
    assert.equal(row.user_id, userId);
    return { error: null };
  });
  state.server = {
    auth: { getUser: auth },
    from(table: string) {
      assert.equal(table, "ask_master_conversations");
      return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null }) }) }), insert };
    },
  };
  mockFetch(t, () => new Response(delta("See {{game:42}}.") + "data: [DONE]\n\n"));
  const xdGames = [{ id: "42", white: "White", black: "Black", year: 2025 }];
  const response = await post(JSON.stringify({ ...input, xdRelease: 4, context: { fen, xdGames } }));
  assert.equal(await response.text(), statuses + "See {{game:42}}.");
  const saved = insert.mock.calls[0].arguments[0];
  assert.deepEqual(saved.messages, [
    { role: "user", text: "Qual é o plano?" },
    { role: "assistant", text: "See {{game:42}}.", source: { currentFen: fen, xdRelease: 4, xdGames } },
  ]);
});

test("skips saving without a valid FEN, on stream error, truncation, or cancellation", async (t) => {
  const rpc = mock.fn(async () => ({ error: null }));
  state.server = { auth: { getUser: auth }, rpc };
  let stream = delta("Answer") + "data: [DONE]\n\n";
  mockFetch(t, () => new Response(stream));

  for (const position of [undefined, "invalid"]) {
    assert.equal(await (await post(JSON.stringify({ ...input, fen: position }))).text(), statuses + "Answer");
  }

  const body = JSON.stringify({ ...input, fen });
  stream = delta("Partial") + 'data: {"error":{"message":"failed"}}\n\n';
  await assert.rejects((await post(body)).text(), /Upstream stream failed/);
  // A stream without a finish signal is still shown, but not saved.
  t.mock.method(console, "error", () => {});
  stream = delta("Partial");
  assert.equal(await (await post(body)).text(), statuses + "Partial");

  stream = delta("Answer") + "data: [DONE]\n\n";
  await (await post(body)).body!.cancel();
  assert.equal(rpc.mock.callCount(), 0);
});

test("logs a failed save and still returns the complete answer", async (t) => {
  const log = t.mock.method(console, "error", () => {});
  state.server = { auth: { getUser: auth }, rpc: async () => ({ error: { code: "42501" } }) };
  mockFetch(t, () => new Response(delta("Answer") + "data: [DONE]\n\n"));
  assert.equal(await (await post(JSON.stringify({ ...input, fen }))).text(), statuses + "Answer");
  assert.equal(log.mock.callCount(), 1);
});

test("saves with the board FEN the widget sends inside context", async (t) => {
  const saved: Array<Record<string, unknown>> = [];
  const rpc = mock.fn(async (_name: string, args: Record<string, unknown>) => {
    saved.push(args);
    return { error: null };
  });
  state.server = { auth: { getUser: auth }, rpc };
  mockFetch(t, () => new Response(delta("Answer") + "data: [DONE]\n\n"));

  assert.equal(await (await post(JSON.stringify({ ...input, context: { fen, moves: [] } }))).text(), statuses + "Answer");
  assert.equal(saved.length, 1);
  assert.equal(saved[0].p_fen, fen);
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
  assert.equal(await response.text(), statuses + "A central pawn.");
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
    assert.equal(await response.text(), statuses + "Resposta");
  });
}

test("shows and saves an accurate answer without reserving a repair", async (t) => {
  const rpc = mock.fn(async () => ({ error: null }));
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
  assert.equal(await response.text(), statuses + answer);
  assert.equal(quotaRpc.mock.callCount(), 1);
  assert.equal(calls, 1);
  assert.equal(rpc.mock.callCount(), 1);
});

for (const allowed of [true, false]) {
  test(`filters false claims and illegal lines with repair quota allowed=${allowed}`, async (t) => {
    const saved: unknown[] = [];
    state.server = {
      auth: { getUser: auth },
      rpc: async (_name: string, args: Record<string, unknown>) => {
        saved.push(args.p_answer);
        return { error: null };
      },
    };
    quotaRpc.mock.mockImplementation((name) => name === "record_ask_master_model_request"
      ? { data: allowed }
      : { single: async () => ({ data: { allowed: true, reason: null, remaining: 3 } }) });
    const falseClaim = '<claims>[{"type":"attacks","piece":"Bc1","target":"h6"}]</claims>';
    const draft = "Bc1 attacks h6. Develop a knight. [[1.Bh6]]" + falseClaim;
    const repair = "The bishop on c1 attacks h6. Control the center. [[1.e4]] [[1.Bh6]]" + falseClaim;
    const gate = Promise.withResolvers<void>();
    let calls = 0;
    mockFetch(t, async (_url, init) => {
      calls++;
      const { messages } = JSON.parse(String(init?.body));
      if (messages.at(-1).role === "user" && messages.at(-2).role === "assistant") {
        assert.equal(messages.at(-2).content, draft);
        assert.match(messages.at(-1).content, /Attacked squares:/);
        assert.match(messages.at(-1).content, /1\.Bh6/);
        await gate.promise;
        return new Response(delta(repair) + "data: [DONE]\n\n");
      }
      return new Response(delta(draft) + "data: [DONE]\n\n");
    });
    const reader = (await post(JSON.stringify({ ...input, fen }))).body!.getReader();
    const decoder = new TextDecoder();
    assert.equal(decoder.decode((await reader.read()).value), answerStatus.analyzing);
    assert.equal(decoder.decode((await reader.read()).value), answerStatus.checking);
    gate.resolve();
    const expected = allowed ? "Control the center. [[1.e4]]" : "Develop a knight.";
    assert.equal(decoder.decode((await reader.read()).value), expected);
    assert.equal((await reader.read()).done, true);
    assert.equal(calls, allowed ? 2 : 1);
    assert.equal(quotaRpc.mock.callCount(), 2);
    assert.deepEqual(quotaRpc.mock.calls[1].arguments, ["record_ask_master_model_request", { p_site_limit: 50 }]);
    assert.deepEqual(saved, [expected]);
  });
}

test("repairs a false file claim within the repair budget", async (t) => {
  const rpc = mock.fn(async () => ({ error: null }));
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
  assert.equal(await response.text(), statuses + answer);
  assert.equal(requests.length, 2);
  assert.match(String(requests[1]), /d-file is closed \(pawns on d2 and d7\)/);
  assert.equal(rpc.mock.callCount(), 1);
});

test("sends copied style-example phrasing to regeneration for explain answers (SIG-1675)", async (t) => {
  const exampleText = "Controlamos o centro com calma e sem pressa nenhuma aqui.";
  state.server = { auth: { getUser: auth }, rpc: async () => ({ error: null }) };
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
  assert.equal(await response.text(), statuses + "Desenvolva o centro e avance com calma.");
  assert.equal(calls, 2);
  assert.equal(quotaRpc.mock.callCount(), 2);
});

test("strips a false file claim when the draft already took longer than the repair budget", async (t) => {
  state.server = { auth: { getUser: auth }, rpc: async () => ({ error: null }) };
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
  assert.equal(await response.text(), statuses + "Controle o centro.");
  assert.equal(calls, 1);
  assert.equal(quotaRpc.mock.calls.some(({ arguments: [name] }) => name === "record_ask_master_model_request"), false);
});

const evalContext = { fen, moves: [], engine: [{ san: ["e4"], eval: "+0.10" }], lichess: [], xd: [] };

test("sends failed evaluation sentences and legal-move reasons to the repair call", async (t) => {
  state.server = { auth: { getUser: auth }, rpc: async () => ({ error: null }) };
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
  assert.equal(await response.text(), statuses + repair);
  assert.equal(calls, 2);
});

test("strips failed evaluation sentences and illegal-line sentences when no repair is reserved", async (t) => {
  state.server = { auth: { getUser: auth }, rpc: async () => ({ error: null }) };
  quotaRpc.mock.mockImplementation((name) => name === "record_ask_master_model_request"
    ? { data: false }
    : { single: async () => ({ data: { allowed: true, reason: null, remaining: 3 } }) });
  let calls = 0;
  mockFetch(t, () => {
    calls++;
    return new Response(delta("White is winning. Develop a knight. [[1.e5]]") + "data: [DONE]\n\n");
  });
  const response = await post(JSON.stringify({ ...input, fen, context: evalContext }));
  assert.equal(await response.text(), statuses + "Develop a knight.");
  assert.equal(calls, 1);
});
