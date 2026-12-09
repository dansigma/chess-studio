import "server-only";
import { answerReplaceFrame, answerStatus } from "./answer-status";
import type { ChatMessage } from "./prompt";

export type ProviderConfig = { baseUrl: string; apiKey: string; model: string; options?: Record<string, unknown> };

export function providerCompletionsUrl(baseUrl: string): string {
  return `${baseUrl.replace(/\/+$/, "")}/chat/completions`;
}

export function buildProviderHeaders(
  apiKey: string,
  extra?: { userAgent?: string; sessionId?: string },
): Record<string, string> {
  return {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
    "User-Agent": extra?.userAgent ?? "xadrez-digital-ask-master/1.0",
    ...(extra?.sessionId ? { "x-opencode-session": extra.sessionId } : {}),
    "HTTP-Referer": "https://xadrez.digital",
    "X-Title": "Xadrez Digital",
  };
}

/**
 * Extra request-body fields for the provider, as a JSON object in
 * ASK_MASTER_REQUEST_OPTIONS, e.g. `{"thinking":{"type":"disabled"}}` to turn
 * off DeepSeek reasoning (about 100 s → 8 s per answer). Invalid JSON, a
 * non-object, or fields that would override model/messages/stream are ignored.
 */
export function parseRequestOptions(
  raw: string | undefined, name = "ASK_MASTER_REQUEST_OPTIONS",
): Record<string, unknown> | undefined {
  if (!raw?.trim()) return undefined;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("not an object");
    // The request body always sets these itself.
    return Object.fromEntries(Object.entries(value).filter(([key]) => !["model", "messages", "stream"].includes(key)));
  } catch {
    console.error(`ask-master: ${name} is not a JSON object; ignored`);
    return undefined;
  }
}

export function askMasterProviderConfig(): ProviderConfig | null {
  const baseUrl = process.env.ASK_MASTER_BASE_URL?.trim();
  const apiKey = process.env.ASK_MASTER_API_KEY?.trim();
  const model = process.env.ASK_MASTER_MODEL?.trim();
  const options = parseRequestOptions(process.env.ASK_MASTER_REQUEST_OPTIONS);
  return baseUrl && apiKey && model ? { baseUrl, apiKey, model, ...(options ? { options } : {}) } : null;
}

async function* sseLines(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      pending += decoder.decode(value, { stream: !done });
      const lines = pending.split(/\r\n|\n|\r(?!$)/);
      pending = lines.pop() ?? "";
      yield* lines;
      if (done) {
        if (pending) yield pending;
        return;
      }
    }
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

async function* textDeltas(body: ReadableStream<Uint8Array>): AsyncGenerator<string, boolean> {
  let finished = false;
  for await (const line of sseLines(body)) {
    if (!line.startsWith("data:")) continue;
    const data = line.slice(5).trim();
    if (data === "[DONE]") return true;
    if (!data) continue;
    let event;
    try {
      event = JSON.parse(data);
    } catch {
      continue; // A malformed event line is skipped, not fatal.
    }
    if (event?.error) throw new Error("Upstream stream failed");
    const choice = event?.choices?.[0];
    if (typeof choice?.finish_reason === "string") finished = true;
    const content = choice?.delta?.content;
    if (typeof content === "string" && content) yield content;
  }
  return finished;
}

/**
 * How far into `draft` may be streamed provisionally: everything except a
 * trailing `<claims>…` block (stripped before delivery) and a suffix that
 * could still grow into that opening tag.
 */
function provisionalSafeEnd(draft: string): number {
  const claims = draft.indexOf("<claims>");
  if (claims !== -1) return claims;
  const tag = "<claims>";
  const longest = Math.min(tag.length - 1, draft.length);
  for (let length = longest; length > 0; length--) {
    if (draft.endsWith(tag.slice(0, length))) return draft.length - length;
  }
  return draft.length;
}

export async function streamChat(
  config: ProviderConfig,
  { conversationId, messages, signal, verify, onComplete, onFailure, continueAfterCancel = false, logTiming = true, background }: {
    conversationId: string;
    messages: ChatMessage[];
    signal: AbortSignal;
    verify?: (text: string, signal: AbortSignal, info: { elapsedMs: number }) => Promise<string>;
    onComplete?: (text: string) => Promise<void>;
    /**
     * Called exactly once when no complete answer is delivered (failure,
     * empty or unfinished answer, or a save that failed after the client
     * left), so the caller can undo the quota reservation. Never called
     * when the answer reached the client or was saved to history.
     */
    onFailure?: () => Promise<unknown> | void;
    /**
     * Keep generating after the client disconnects (stream cancel) instead
     * of aborting upstream. The caller registers `background` with the
     * platform's waitUntil so the work outlives the response; delivery then
     * means "saved via onComplete".
     */
    continueAfterCancel?: boolean;
    /** Log time-to-first-token and total latency once per call (SIG-1725). */
    logTiming?: boolean;
    /** Receives the generation task promise, which never rejects. */
    background?: (task: Promise<unknown>) => void;
  },
  fetchProvider: typeof fetch = fetch,
): Promise<Response> {
  const startedAt = Date.now();
  const upstream = new AbortController();
  // 60 s for the provider to accept the request (response headers), 4 min for
  // the whole answer. Reasoning models stream "reasoning_content" before any
  // answer text, often for more than a minute, so the 60 s limit must not wait
  // for the first answer token.
  const firstByte = setTimeout(() => upstream.abort(), 60_000);
  const upstreamSignal = AbortSignal.any([upstream.signal, signal, AbortSignal.timeout(240_000)]);
  // Set once the HTTP error detail below has been logged, so the outer catch
  // does not log the same failure again without it.
  let httpErrorLogged = false;
  let firstTokenAt: number | null = null;
  let timingLogged = false;
  const logTimingLine = (ok: boolean) => {
    if (!logTiming || timingLogged) return;
    timingLogged = true;
    console.info(
      "ask-master: timing",
      `conversationId=${conversationId} model=${config.model} ` +
      `ttftMs=${firstTokenAt === null ? "null" : firstTokenAt - startedAt} ` +
      `totalMs=${Date.now() - startedAt} ok=${ok}`,
    );
  };
  let failureNotified = false;
  const notifyFailure = async () => {
    if (failureNotified) return;
    failureNotified = true;
    try {
      await onFailure?.();
    } catch {
      console.error("ask-master: failure hook failed");
    }
  };
  try {
    const response = await fetchProvider(providerCompletionsUrl(config.baseUrl), {
      method: "POST",
      headers: buildProviderHeaders(config.apiKey, { sessionId: conversationId }),
      body: JSON.stringify({ ...config.options, model: config.model, messages, stream: true }),
      signal: upstreamSignal,
      // Workers only accepts "follow" or "manual" here; "error" makes every
      // request fail before it leaves the edge (Invalid redirect value).
      // A redirect is not expected from the provider, so "manual" keeps the
      // response and lets the !response.ok check below turn it into a 503.
      redirect: "manual",
    });

    if (!response.ok || !response.body) {
      // Log the provider's own reason for an HTTP error (as `completeChat`
      // does) for diagnosis; the user-facing response stays the generic 503.
      const detail = response.ok ? "" : await providerErrorDetail(response);
      console.error(
        "ask-master: provider request failed",
        `Upstream response failed (HTTP ${response.status})${detail ? `: ${detail}` : ""}`,
      );
      httpErrorLogged = true;
      throw new Error("Upstream response failed");
    }
    clearTimeout(firstByte);
    const deltas = textDeltas(response.body);
    // Without status frames (no verify) wait for the first delta, so an early
    // stream failure can still return a 503. With verify, answer at once: the
    // status frames below keep the connection alive while a reasoning model
    // thinks for a minute or more before writing.
    const first = verify ? null : await deltas.next();
    if (first?.done) throw new Error("Upstream returned no answer");
    const encoder = new TextEncoder();
    const requestSignal = AbortSignal.any([signal, upstream.signal]);
    let keepAlive: ReturnType<typeof setInterval> | undefined;
    let lastStatus = answerStatus.analyzing;
    let clientGone = false;
    let cancelAborted = false;
    const stopKeepAlive = () => clearInterval(keepAlive);
    let streamController: ReadableStreamDefaultController<Uint8Array> | undefined;

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        streamController = controller;
        if (!verify) return;
        controller.enqueue(encoder.encode(answerStatus.analyzing));
        // Unknown or repeated status frames are ignored by the client; they only
        // keep proxies and mobile browsers from dropping an idle connection.
        keepAlive = setInterval(() => {
          try {
            controller.enqueue(encoder.encode(lastStatus));
          } catch {
            stopKeepAlive();
          }
        }, 10_000);
      },
      cancel() {
        clientGone = true;
        stopKeepAlive();
        // Default: the caller went away, so stop spending on the answer.
        // With continueAfterCancel the generation task keeps running (the
        // route registered it with waitUntil) and delivers via onComplete.
        if (!continueAfterCancel) {
          cancelAborted = true;
          upstream.abort();
        }
      },
    });

    // Generation runs as its own task, not from ReadableStream pull(): pull
    // stops being called once the client disconnects, but the answer must
    // still finish (and be saved) in that case (SIG-1725).
    const task = (async () => {
      const send = (chunk: string) => {
        if (clientGone || !chunk) return;
        try {
          streamController?.enqueue(encoder.encode(chunk));
        } catch {
          clientGone = true;
          stopKeepAlive();
        }
      };
      try {
        let draft = "";
        let emitted = "";
        const handleDelta = (delta: string) => {
          firstTokenAt ??= Date.now();
          draft += delta;
          if (verify) {
            // Stream the draft as generated, holding back only the claims
            // tail. If verification changes the text, the replace frame
            // below swaps it for the verified answer before delivery ends.
            const end = provisionalSafeEnd(draft);
            if (end > emitted.length) {
              send(draft.slice(emitted.length, end));
              emitted = draft.slice(0, end);
            }
          } else {
            send(delta);
            emitted = draft;
          }
        };
        if (first && !first.done) handleDelta(first.value as string);
        let finished = false;
        for (;;) {
          const next = await deltas.next();
          if (next.done) {
            finished = next.value;
            break;
          }
          handleDelta(next.value);
        }
        // Some proxies close the stream without [DONE] or finish_reason. In
        // verify mode the provisional draft has already streamed, so closing
        // normally would present the truncated draft as the final answer:
        // fail the stream instead (the client discards the partial text and
        // shows its error state, and onFailure refunds). Without verify the
        // previous leniency stands — a partial answer is shown but, as
        // before, only a properly finished one is saved/completed.
        if (!finished) {
          console.error("ask-master: provider stream ended without a finish signal");
          if (verify) throw new Error("Upstream stream ended without a finish signal");
        }
        upstreamSignal.throwIfAborted();

        let answer = draft;
        if (!answer.trim()) throw new Error("Upstream returned no answer");
        if (verify) {
          lastStatus = answerStatus.checking;
          send(lastStatus);
          answer = await verify(answer, requestSignal, { elapsedMs: Date.now() - startedAt });
        }
        stopKeepAlive();
        requestSignal.throwIfAborted();

        let saved = false;
        if (finished && onComplete && answer.trim()) {
          try {
            await onComplete(answer);
            saved = true;
          } catch {
            console.error("Ask the Master conversation save failed");
          }
        }
        requestSignal.throwIfAborted();

        // Deliver the final text to a connected client: in verify mode that
        // is a replace frame when verification changed the streamed draft;
        // otherwise the deltas already sent are the answer.
        if (!clientGone) {
          if (verify && answer !== emitted) {
            send(answerReplaceFrame);
            send(answer);
          }
          try {
            streamController?.close();
          } catch {
            // Already closed by a racing cancel.
          }
        }
        const delivered = Boolean(finished && answer.trim() && (saved || !clientGone));
        logTimingLine(delivered);
        if (!delivered) await notifyFailure();
      } catch (cause) {
        stopKeepAlive();
        // A deliberate client cancel aborted upstream itself; that is not a
        // provider failure worth logging as one.
        if (!cancelAborted) {
          console.error("ask-master: provider stream failed", cause instanceof Error ? cause.message : cause);
        }
        upstream.abort();
        if (!clientGone) {
          try {
            streamController?.error(new Error("Upstream stream failed"));
          } catch {
            // Already closed.
          }
        }
        logTimingLine(false);
        await notifyFailure();
      }
    })();
    if (background) {
      try {
        background(task);
      } catch {
        // Registration is best-effort; the task already runs on its own.
      }
    }
    return new Response(stream, {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  } catch (cause) {
    if (!httpErrorLogged) {
      console.error("ask-master: provider request failed", cause instanceof Error ? cause.message : cause);
    }
    clearTimeout(firstByte);
    upstream.abort();
    logTimingLine(false);
    await notifyFailure();
    return Response.json({ error: "upstream" }, { status: 503 });
  }
}

/**
 * Token/cost usage reported by an OpenAI-compatible provider for one
 * completion. Every field is null when the provider did not report it;
 * `cost` is the provider-reported cost (top-level `cost` or `usage.cost`,
 * e.g. OpenRouter) when present. Never invented here.
 */
export type ProviderUsage = {
  promptTokens: number | null;
  completionTokens: number | null;
  totalTokens: number | null;
  cost: number | null;
};

function usageNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

/**
 * Extract usage from a provider completion payload. Accepts both the
 * OpenAI field names (`prompt_tokens`/`completion_tokens`/`total_tokens`)
 * and the Anthropic-style aliases (`input_tokens`/`output_tokens`).
 * Returns null when the payload carries neither usage nor a cost.
 */
export function parseProviderUsage(payload: unknown): ProviderUsage | null {
  if (typeof payload !== "object" || payload === null) return null;
  const record = payload as Record<string, unknown>;
  const usage = typeof record.usage === "object" && record.usage !== null
    ? record.usage as Record<string, unknown>
    : null;
  const promptTokens = usageNumber(usage?.prompt_tokens) ?? usageNumber(usage?.input_tokens);
  const completionTokens = usageNumber(usage?.completion_tokens) ?? usageNumber(usage?.output_tokens);
  const totalTokens = usageNumber(usage?.total_tokens)
    ?? (promptTokens !== null && completionTokens !== null ? promptTokens + completionTokens : null);
  const cost = usageNumber(record.cost) ?? usageNumber(usage?.cost);
  if (!usage && cost === null) return null;
  return { promptTokens, completionTokens, totalTokens, cost };
}

export type CompleteChatResult =
  | { ok: true; content: string; finishReason: string | null; usage: ProviderUsage | null }
  | {
      ok: false;
      code: "upstream_http" | "upstream_network" | "upstream_timeout" | "upstream_invalid" | "upstream_empty";
      status?: number;
      message: string;
    };

const PROVIDER_ERROR_DETAIL_MAX = 300;

/**
 * Short, single-line reason from a failed provider response (`error.message`
 * when the body is JSON, else the raw text), so admins can see why a call was
 * rejected. Never throws.
 */
export async function providerErrorDetail(response: Response): Promise<string> {
  let text: string;
  try {
    text = await response.text();
  } catch {
    return "";
  }
  let detail = text;
  try {
    const parsed = JSON.parse(text) as { error?: { message?: unknown } | string; message?: unknown };
    let candidate: unknown = parsed.message;
    if (typeof parsed.error === "string") candidate = parsed.error;
    else if (parsed.error?.message !== undefined) candidate = parsed.error.message;
    if (typeof candidate === "string" && candidate.trim()) detail = candidate;
  } catch {
    // not JSON: keep the raw text
  }
  detail = detail.replace(/\s+/g, " ").trim();
  return detail.length > PROVIDER_ERROR_DETAIL_MAX ? `${detail.slice(0, PROVIDER_ERROR_DETAIL_MAX)}…` : detail;
}

export const DEFAULT_COMPLETE_CHAT_TIMEOUT_MS = 180_000;

/**
 * Non-streaming OpenAI-compatible chat completion helper shared by server-side
 * JSON workflows (e.g. AI chapter comment generation).
 */
export async function completeChat(
  config: ProviderConfig,
  {
    messages,
    signal,
    responseFormat,
    timeoutMs = DEFAULT_COMPLETE_CHAT_TIMEOUT_MS,
    userAgent = "xadrez-digital-ai-chapter/1.0",
    sessionId,
  }: {
    messages: ChatMessage[];
    signal?: AbortSignal;
    responseFormat?: Record<string, unknown>;
    timeoutMs?: number;
    userAgent?: string;
    /**
     * Sent as `x-opencode-session`. OpenCode Go rejects requests without it
     * (HTTP 400); calls that share a session reuse the provider's prompt
     * cache. A random id is used when none is given.
     */
    sessionId?: string;
  },
  fetchProvider: typeof fetch = fetch,
): Promise<CompleteChatResult> {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;

  const session = sessionId ?? crypto.randomUUID();
  const send = (format: Record<string, unknown> | undefined) =>
    fetchProvider(providerCompletionsUrl(config.baseUrl), {
      method: "POST",
      headers: buildProviderHeaders(config.apiKey, { userAgent, sessionId: session }),
      body: JSON.stringify({
        ...config.options,
        // The caller's explicit format wins over env request options: the
        // chapter writer parses JSON and must get JSON mode.
        ...(format ? { response_format: format } : {}),
        model: config.model,
        messages,
        stream: false,
      }),
      signal: combinedSignal,
      redirect: "manual",
    });

  let response: Response;
  try {
    response = await send(responseFormat);
    // Some OpenAI-compatible providers/models reject `response_format` with a
    // 400. The callers parse JSON from plain text too (fences stripped), so
    // retry once without JSON mode before giving up.
    if (response.status === 400 && responseFormat) {
      await response.body?.cancel().catch(() => undefined);
      response = await send(undefined);
    }
  } catch (cause) {
    if (timeoutSignal.aborted) {
      return { ok: false, code: "upstream_timeout", message: `Provider request timed out after ${timeoutMs}ms` };
    }
    const detail = cause instanceof Error ? cause.message : String(cause);
    return { ok: false, code: "upstream_network", message: `Provider request failed: ${detail}` };
  }

  if (!response.ok) {
    const detail = await providerErrorDetail(response);
    return {
      ok: false,
      code: "upstream_http",
      status: response.status,
      message: `Provider returned HTTP ${response.status}${detail ? `: ${detail}` : ""}`,
    };
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    return { ok: false, code: "upstream_invalid", message: "Provider returned non-JSON response body" };
  }

  if (typeof payload !== "object" || payload === null) {
    return { ok: false, code: "upstream_invalid", message: "Provider returned unexpected payload" };
  }
  const errorObj = (payload as { error?: unknown }).error;
  if (errorObj) {
    const errMsg = typeof errorObj === "object" && errorObj !== null && typeof (errorObj as { message?: unknown }).message === "string"
      ? (errorObj as { message: string }).message
      : "Provider returned an error object";
    return { ok: false, code: "upstream_http", message: errMsg };
  }

  const choice = (payload as { choices?: Array<{ message?: { content?: unknown }; finish_reason?: unknown }> }).choices?.[0];
  const content = choice?.message?.content;
  const finishReason = typeof choice?.finish_reason === "string" ? choice.finish_reason : null;
  if (typeof content !== "string" || !content.trim()) {
    return { ok: false, code: "upstream_empty", message: "Provider returned an empty completion" };
  }

  return { ok: true, content, finishReason, usage: parseProviderUsage(payload) };
}
