import assert from "node:assert/strict";
import test from "node:test";
import { completeChat, providerErrorDetail, streamChat } from "./provider.ts";

test("sends a streaming chat request to the configured provider", async () => {
  const messages = [{ role: "user" as const, content: "What is the plan?" }];
  const conversationId = "be637361-9949-46af-a7ee-05aa6914da73";
  const fakeFetch: typeof fetch = async (url, init) => {
    assert.equal(url, "https://provider.test/v1/chat/completions");
    assert.equal(init?.method, "POST");
    assert.deepEqual(init?.headers, {
      Authorization: "Bearer secret",
      "Content-Type": "application/json",
      "User-Agent": "xadrez-digital-ask-master/1.0",
      "x-opencode-session": conversationId,
      "HTTP-Referer": "https://xadrez.digital",
      "X-Title": "Xadrez Digital",
    });
    assert.deepEqual(JSON.parse(String(init?.body)), { model: "configured-model", messages, stream: true });
    // Workers rejects "error"; anything but "follow"/"manual" fails every call at runtime.
    assert.equal(init?.redirect, "manual");
    return new Response('data: {"choices":[{"delta":{"content":"Control the center."}}]}\n\ndata: [DONE]\n\n');
  };
  const response = await streamChat(
    { baseUrl: "https://provider.test/v1/", apiKey: "secret", model: "configured-model" },
    { conversationId, messages, signal: new AbortController().signal },
    fakeFetch,
  );
  assert.equal(response.status, 200);
  assert.equal(await response.text(), "Control the center.");
});

test("skips a malformed event line instead of failing the answer", async () => {
  const fakeFetch: typeof fetch = async () => new Response(
    'data: {"choices":[{"delta":{"content":"Develop "}}]}\n\ndata: {not json\n\ndata: {"choices":[{"delta":{"content":"pieces."}}]}\n\ndata: [DONE]\n\n',
  );
  const response = await streamChat(
    { baseUrl: "https://provider.test/v1", apiKey: "secret", model: "m" },
    { conversationId: "be637361-9949-46af-a7ee-05aa6914da73", messages: [], signal: new AbortController().signal },
    fakeFetch,
  );
  assert.equal(await response.text(), "Develop pieces.");
});

test("a reasoning model that thinks for more than 60 s before answering is not cut off", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const encoder = new TextEncoder();
  let push!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({ start(controller) { push = controller; } });
  let aborted = false;
  const fakeFetch: typeof fetch = async (_url, init) => {
    init?.signal?.addEventListener("abort", () => { aborted = true; });
    return new Response(body);
  };
  const pending = streamChat(
    { baseUrl: "https://provider.test/v1", apiKey: "secret", model: "m" },
    { conversationId: "be637361-9949-46af-a7ee-05aa6914da73", messages: [], signal: new AbortController().signal },
    fakeFetch,
  );
  push.enqueue(encoder.encode('data: {"choices":[{"delta":{"reasoning_content":"thinking..."}}]}\n\n'));
  await new Promise<void>((resolve) => setImmediate(resolve));
  t.mock.timers.tick(61_000);
  push.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"Play c5."}}]}\n\ndata: [DONE]\n\n'));
  push.close();
  const response = await pending;
  assert.equal(aborted, false);
  assert.equal(response.status, 200);
  assert.equal(await response.text(), "Play c5.");
});

test("with verify, the response starts at once and status frames keep it alive while the model thinks", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  const encoder = new TextEncoder();
  let push!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({ start(controller) { push = controller; } });
  const response = await streamChat(
    { baseUrl: "https://provider.test/v1", apiKey: "secret", model: "m" },
    {
      conversationId: "be637361-9949-46af-a7ee-05aa6914da73", messages: [], signal: new AbortController().signal,
      verify: async (text) => text,
    },
    async () => new Response(body),
  );
  assert.equal(response.status, 200);
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  assert.equal(decoder.decode((await reader.read()).value), "\0status:analyzing\n");
  push.enqueue(encoder.encode('data: {"choices":[{"delta":{"reasoning_content":"thinking"}}]}\n\n'));
  t.mock.timers.tick(10_000);
  assert.equal(decoder.decode((await reader.read()).value), "\0status:analyzing\n");
  push.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"Play c5."},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'));
  push.close();
  let rest = "";
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) rest += decoder.decode(chunk.value);
  // The draft streams provisionally as it is generated; the checking frame
  // follows once generation finishes and verification starts. Verification
  // kept the text, so no replace frame is needed.
  assert.equal(rest, "Play c5.\0status:checking\n");
});

test("extra request options are merged into the body without overriding model, messages or stream", async () => {
  const { parseRequestOptions } = await import("./provider.ts");
  assert.deepEqual(parseRequestOptions('{"thinking":{"type":"disabled"},"model":"x","stream":false}'), { thinking: { type: "disabled" } });
  assert.equal(parseRequestOptions(""), undefined);
  assert.equal(parseRequestOptions("[1]"), undefined);
  assert.equal(parseRequestOptions("{bad"), undefined);
  let sent: Record<string, unknown> = {};
  await streamChat(
    { baseUrl: "https://provider.test/v1", apiKey: "secret", model: "m", options: { thinking: { type: "disabled" } } },
    { conversationId: "be637361-9949-46af-a7ee-05aa6914da73", messages: [], signal: new AbortController().signal },
    async (_url, init) => {
      sent = JSON.parse(String(init?.body));
      return new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n');
    },
  );
  assert.deepEqual(sent, { thinking: { type: "disabled" }, model: "m", messages: [], stream: true });
});

test("completeChat retries once without response_format when the provider rejects JSON mode with 400", async () => {
  const bodies: Array<Record<string, unknown>> = [];
  const fakeFetch = (async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    bodies.push(body);
    if (body.response_format) {
      return new Response(JSON.stringify({ error: { message: "response_format is not supported" } }), { status: 400 });
    }
    return Response.json({ choices: [{ message: { content: "{\"a\":\"ok\"}" }, finish_reason: "stop" }] });
  }) as typeof fetch;
  const result = await completeChat(
    { baseUrl: "https://provider.test/v1", apiKey: "k", model: "m" },
    { messages: [{ role: "user", content: "hi" }], responseFormat: { type: "json_object" } },
    fakeFetch,
  );
  assert.deepEqual(result, { ok: true, content: "{\"a\":\"ok\"}", finishReason: "stop", usage: null });
  assert.equal(bodies.length, 2);
  assert.deepEqual(bodies[0].response_format, { type: "json_object" });
  assert.equal("response_format" in bodies[1], false);
});

test("completeChat reports the provider's error message on HTTP errors", async () => {
  const fakeFetch = (async () =>
    new Response(JSON.stringify({ error: { message: "model `x` not found\n  check the id" } }), { status: 404 })) as typeof fetch;
  const result = await completeChat(
    { baseUrl: "https://provider.test/v1", apiKey: "k", model: "x" },
    { messages: [{ role: "user", content: "hi" }], responseFormat: { type: "json_object" } },
    fakeFetch,
  );
  assert.equal(result.ok, false);
  assert.equal(result.ok === false && result.message, "Provider returned HTTP 404: model `x` not found check the id");
});

test("completeChat surfaces OpenAI-compatible usage and provider cost", async () => {
  const withUsage = (async () =>
    Response.json({
      choices: [{ message: { content: "{\"a\":\"ok\"}" }, finish_reason: "stop" }],
      usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150 },
      cost: 0.0042,
    })) as typeof fetch;
  const result = await completeChat(
    { baseUrl: "https://provider.test/v1", apiKey: "k", model: "m" },
    { messages: [{ role: "user", content: "hi" }] },
    withUsage,
  );
  assert.deepEqual(result.ok === true ? result.usage : null, {
    promptTokens: 120,
    completionTokens: 30,
    totalTokens: 150,
    cost: 0.0042,
  });

  // OpenRouter-style cost nested in usage, and total derived when absent.
  const { parseProviderUsage } = await import("./provider.ts");
  assert.deepEqual(parseProviderUsage({ usage: { input_tokens: 10, output_tokens: 5, cost: 0.001 } }), {
    promptTokens: 10,
    completionTokens: 5,
    totalTokens: 15,
    cost: 0.001,
  });
  assert.equal(parseProviderUsage({ choices: [] }), null);
  assert.equal(parseProviderUsage({ usage: { prompt_tokens: "many", total_tokens: -1 } })?.promptTokens, null);
});

test("streamChat logs the provider's HTTP error detail and keeps the generic 503", async (t) => {
  const errors: unknown[][] = [];
  t.mock.method(console, "error", (...args: unknown[]) => { errors.push(args); });
  const response = await streamChat(
    { baseUrl: "https://provider.test/v1", apiKey: "k", model: "x" },
    { conversationId: "be637361-9949-46af-a7ee-05aa6914da73", messages: [{ role: "user", content: "hi" }], signal: new AbortController().signal },
    async () => new Response(JSON.stringify({ error: { message: "model `x` not found" } }), { status: 404 }),
  );
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: "upstream" });
  assert.equal(errors.length, 1);
  const logged = errors[0].map(String).join(" ");
  assert.match(logged, /HTTP 404/);
  assert.match(logged, /model `x` not found/);
});

test("providerErrorDetail falls back to raw text and truncates long bodies", async () => {
  assert.equal(await providerErrorDetail(new Response("Bad Request", { status: 400 })), "Bad Request");
  const long = await providerErrorDetail(new Response("x".repeat(500), { status: 400 }));
  assert.equal(long.length, 301);
});

const sse = (content: string) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;
const config = { baseUrl: "https://provider.test/v1", apiKey: "k", model: "m" };
const conversationId = "be637361-9949-46af-a7ee-05aa6914da73";

function controllableUpstream() {
  const encoder = new TextEncoder();
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({ start(c) { controller = c; } });
  let aborted = false;
  const fakeFetch: typeof fetch = async (_url, init) => {
    init?.signal?.addEventListener("abort", () => {
      aborted = true;
      try { controller.error(new Error("aborted")); } catch { /* already closed */ }
    });
    return new Response(body);
  };
  return { push: (text: string) => controller.enqueue(encoder.encode(text)), close: () => controller.close(), fakeFetch, aborted: () => aborted };
}

test("streams deltas to the reader before the upstream stream finishes", async () => {
  const upstream = controllableUpstream();
  const pending = streamChat(config, { conversationId, messages: [], signal: new AbortController().signal }, upstream.fakeFetch);
  upstream.push(sse("Play "));
  const response = await pending;
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  assert.equal(decoder.decode((await reader.read()).value), "Play ");
  upstream.push(sse("c5.") + "data: [DONE]\n\n");
  upstream.close();
  let rest = "";
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) rest += decoder.decode(chunk.value);
  assert.equal(rest, "c5.");
});

test("verify mode streams the draft provisionally, then replaces it when verification changes the text", async () => {
  const upstream = controllableUpstream();
  const completed: string[] = [];
  const failures: string[] = [];
  const response = await streamChat(config, {
    conversationId, messages: [], signal: new AbortController().signal,
    verify: async () => "Verified.",
    onComplete: async (text) => { completed.push(text); },
    onFailure: () => { failures.push("failed"); },
  }, upstream.fakeFetch);
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  upstream.push(sse("Draft."));
  // Provisional text arrives before the upstream stream even ends.
  assert.equal(decoder.decode((await reader.read()).value), "\0status:analyzing\n");
  assert.equal(decoder.decode((await reader.read()).value), "Draft.");
  upstream.push("data: [DONE]\n\n");
  upstream.close();
  let rest = "";
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) rest += decoder.decode(chunk.value);
  assert.equal(rest, "\0status:checking\n\0replace\nVerified.");
  assert.deepEqual(completed, ["Verified."]);
  assert.deepEqual(failures, []);
});

test("with continueAfterCancel generation finishes and completes after the client disconnects", async () => {
  const upstream = controllableUpstream();
  const completed: string[] = [];
  const failures: string[] = [];
  let task!: Promise<unknown>;
  const response = await streamChat(config, {
    conversationId, messages: [], signal: new AbortController().signal,
    verify: async (text) => text,
    continueAfterCancel: true,
    background: (pending) => { task = pending; },
    onComplete: async (text) => { completed.push(text); },
    onFailure: () => { failures.push("failed"); },
  }, upstream.fakeFetch);
  upstream.push(sse("Play "));
  await response.body!.cancel();
  assert.equal(upstream.aborted(), false);
  upstream.push(sse("c5.") + 'data: {"choices":[{"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
  upstream.close();
  await task;
  assert.deepEqual(completed, ["Play c5."]);
  assert.deepEqual(failures, []);
});

test("a client cancel without continueAfterCancel aborts upstream and reports failure once", async () => {
  const upstream = controllableUpstream();
  const failures: string[] = [];
  let task!: Promise<unknown>;
  const response = await streamChat(config, {
    conversationId, messages: [], signal: new AbortController().signal,
    verify: async (text) => text,
    background: (pending) => { task = pending; },
    onFailure: () => { failures.push("failed"); },
  }, upstream.fakeFetch);
  upstream.push(sse("Play "));
  await response.body!.cancel();
  await task;
  assert.equal(upstream.aborted(), true);
  assert.deepEqual(failures, ["failed"]);
});

test("an unfinished verify stream fails instead of presenting the truncated draft as the answer", async (t) => {
  t.mock.method(console, "error", () => {});
  const completed: string[] = [];
  const failures: string[] = [];
  const response = await streamChat(config, {
    conversationId, messages: [], signal: new AbortController().signal,
    verify: async (text) => text,
    onComplete: async (text) => { completed.push(text); },
    onFailure: () => { failures.push("failed"); },
  }, async () => new Response(sse("Partial")));
  await assert.rejects(response.text(), /Upstream stream failed/);
  assert.deepEqual(completed, []);
  assert.deepEqual(failures, ["failed"]);
});

test("a mid-stream provider error reports failure once and errors the response stream", async (t) => {
  t.mock.method(console, "error", () => {});
  const failures: string[] = [];
  const response = await streamChat(config, {
    conversationId, messages: [], signal: new AbortController().signal,
    onFailure: () => { failures.push("failed"); },
  }, async () => new Response(sse("Play ") + 'data: {"error":{"message":"boom"}}\n\n'));
  await assert.rejects(response.text(), /Upstream stream failed/);
  assert.deepEqual(failures, ["failed"]);
});

test("logs time-to-first-token and total latency, unless logTiming is off", async (t) => {
  const info = t.mock.method(console, "info", () => {});
  const ok = await streamChat(config, { conversationId, messages: [], signal: new AbortController().signal }, async () => new Response(sse("Play c5.") + "data: [DONE]\n\n"));
  assert.equal(await ok.text(), "Play c5.");
  assert.equal(info.mock.callCount(), 1);
  assert.match(String(info.mock.calls[0].arguments[1]), new RegExp(`conversationId=${conversationId} model=m ttftMs=\\d+ totalMs=\\d+ ok=true`));

  const silent = await streamChat(config, { conversationId, messages: [], signal: new AbortController().signal, logTiming: false }, async () => new Response(sse("Play c5.") + "data: [DONE]\n\n"));
  assert.equal(await silent.text(), "Play c5.");
  assert.equal(info.mock.callCount(), 1);
});
