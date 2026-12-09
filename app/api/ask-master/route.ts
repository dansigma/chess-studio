import { getRequestExecutionContext } from "vinext/shims/request-context";
import { auditAnswer, extractClaims, replayAnswerPosition, stripCopiedExampleRun, stripFalse, stripUnknownGames } from "@/src/lib/ask-master/audit";
import { findCopiedExampleRun } from "@/src/lib/courses/ai-chapter/comments-checker";
import { loadCourseCommentExamples, selectStyleExamplesForPosition } from "@/src/lib/courses/ai-chapter/style-examples";
import { isSiteLocale } from "@/src/i18n/locale";
import { citationSource, CONVERSATION_ID, conversationPositionKey, isConversationQuotaError, saveConversationAnswer, saveConversationQuestion } from "@/src/lib/ask-master/conversations";
import { DEFAULT_ASK_MASTER_LEVEL, isAskMasterLevel } from "@/src/lib/ask-master/level";
import { isAskMasterIntent } from "@/src/lib/ask-master/intent";
import { buildMessages, type PromptInput } from "@/src/lib/ask-master/prompt";
import { askMasterProviderConfig, streamChat } from "@/src/lib/ask-master/provider";
import { askMasterLimitsForUser, consumeQuestion, recordModelRequest, refundQuestion } from "@/src/lib/ask-master/quota";
import { deferBackgroundWork } from "@/src/lib/players/online-index";
import { createRouteLimiter, rateLimitKey } from "@/src/lib/rate-limit";
import { readCapped } from "@/src/lib/read-capped";
import { createServiceSupabase } from "@/src/lib/supabase/admin";
import { createServerSupabase } from "@/src/lib/supabase/server";

const limiter = createRouteLimiter({ limit: 10, windowMs: 60_000, bindingName: "RL_AUTH" });
const MAX_CONTEXT_BYTES = 16 * 1024;
// A reasoning model takes 30–100 s per answer; a repair call would double that,
// so past this budget the server only filters the false parts.
const REPAIR_BUDGET_MS = 30_000;
// Context, question and history together stay well under this.
const MAX_BODY_BYTES = 64 * 1024;

type ChatInput = PromptInput & { conversationId: string; fen?: string; gameTitle?: string; xdRelease?: unknown };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isHistoryTurn(value: unknown): value is NonNullable<PromptInput["history"]>[number] {
  return isRecord(value) &&
    (value.role === "user" || value.role === "assistant") &&
    typeof value.text === "string" && value.text.length <= 4000;
}

async function readInput(request: Request): Promise<ChatInput | null> {
  try {
    const body: unknown = JSON.parse(await readCapped(request, MAX_BODY_BYTES));
    if (!isRecord(body)) return null;

    const { conversationId, locale, question, history, context, fen, gameTitle, xdRelease, level = DEFAULT_ASK_MASTER_LEVEL, intent = "free" } = body;
    if (typeof conversationId !== "string" || conversationId.length !== 36 || !CONVERSATION_ID.test(conversationId)) return null;
    if (!isSiteLocale(locale) || !isAskMasterLevel(level) || !isAskMasterIntent(intent) || typeof question !== "string") return null;
    const trimmed = question.trim();
    if (!trimmed || trimmed.length > 1000) return null;
    if (history !== undefined &&
      (!Array.isArray(history) || history.length > 6 || !history.every(isHistoryTurn))) return null;
    if (context !== undefined &&
      new TextEncoder().encode(JSON.stringify(context)).byteLength > MAX_CONTEXT_BYTES) return null;

    if (fen !== undefined && (typeof fen !== "string" || fen.length > 100)) return null;
    if (gameTitle !== undefined && (typeof gameTitle !== "string" || gameTitle.length > 120)) return null;

    return { conversationId, locale, question: trimmed, history, context, fen, gameTitle, xdRelease, level, intent };
  } catch {
    return null;
  }
}

export async function POST(request: Request): Promise<Response> {
  const config = askMasterProviderConfig();
  if (!config) return Response.json({ error: "unavailable" }, { status: 503 });

  const input = await readInput(request);
  if (!input) return Response.json({ error: "invalid_body" }, { status: 400 });

  const supabase = await createServerSupabase();
  if (!supabase) return Response.json({ error: "unavailable" }, { status: 503 });
  const { data, error } = await supabase.auth.getUser();
  if (error || !data?.user) return Response.json({ error: "unauthorized" }, { status: 401 });

  const userId = data.user.id;
  const burst = await limiter.checkAsync(rateLimitKey("ask-master", userId));
  if (!burst.ok) {
    return Response.json({ error: "rate_limit" }, {
      status: 429,
      headers: { "Retry-After": String(burst.retryAfterSeconds) },
    });
  }

  const service = createServiceSupabase();
  if (!service) return Response.json({ error: "unavailable" }, { status: 503 });
  // SIG-1725 follow-up: admins get the higher admin daily limit (for testing);
  // role resolution fails closed to the regular limit. The site limit inside
  // `limits` still applies to everyone.
  const limits = await askMasterLimitsForUser(supabase, data.user);
  // The reservation lands on today's UTC counter; capture the day now so a
  // failure noticed after midnight refunds the day that was charged (SIG-1725).
  const quotaDay = new Date().toISOString().slice(0, 10);
  const quota = await consumeQuestion(service, { userId, ...limits });
  if (!quota.allowed) {
    if (quota.reason === "user_limit" || quota.reason === "site_limit") {
      return Response.json({ error: "quota", reason: quota.reason }, { status: 429 });
    }
    return Response.json({ error: "unavailable" }, { status: 503 });
  }

  const { gameTitle, conversationId, question } = input;
  // The widget sends the board inside `context` ({ fen, moves }); a top-level
  // `fen` wins when both are present.
  const contextFen = isRecord(input.context) && typeof input.context.fen === "string" &&
    input.context.fen.length <= 100 ? input.context.fen : undefined;
  const fen = input.fen ?? contextFen;
  const positionKey = fen ? conversationPositionKey(fen) : null;
  const source = citationSource(input.context, input.xdRelease);
  // SIG-1725: save the question to history before generating, so it (and the
  // answer appended later) survives the user leaving mid-generation. When
  // the save fails the answer can only be delivered to a connected client,
  // so no background completion is attempted for this request.
  let persisted = false;
  if (fen && positionKey) {
    try {
      await saveConversationQuestion(supabase, {
        id: conversationId, userId, positionKey, fen, gameTitle, question, model: config.model, source,
      });
      persisted = true;
    } catch (error) {
      // SIG-1733: at the saved-conversation cap a new conversation cannot be
      // persisted. Refuse before generation with the typed quota reason the
      // widget maps to a localized notice, and refund the reservation so
      // the question is not charged. Other save failures keep the SIG-1725
      // behavior below (answer delivered to a connected client only).
      if (isConversationQuotaError(error)) {
        await refundQuestion(service, { userId, day: quotaDay });
        return Response.json({ error: "quota", reason: "conversation_limit" }, { status: 429 });
      }
      console.error("ask-master: question save failed", error instanceof Error ? error.message : error);
    }
  }
  // SIG-1725: background completion is only safe when this request actually
  // has a Worker execution context to register the generation with. Without
  // one (Node dev, tests) a detached generation could die unregistered — no
  // save and no refund — so decide up front and otherwise stay on the
  // connected-client path (abort on disconnect, refund via onFailure). The
  // probe registers an already-resolved promise to learn whether waitUntil
  // is usable before committing to the background mode.
  const executionCtx = persisted ? getRequestExecutionContext() : null;
  let canBackground = false;
  if (executionCtx) {
    try {
      executionCtx.waitUntil(Promise.resolve());
      canBackground = true;
    } catch {
      canBackground = false;
    }
  }
  // SIG-1675: course voice excerpts for "explain" only, read server-side with
  // the service-role client (the table stays admin-only) and failing soft.
  let styleExamples: ReturnType<typeof selectStyleExamplesForPosition> = [];
  if (input.intent === "explain" && fen) {
    try {
      styleExamples = selectStyleExamplesForPosition({
        fen,
        language: input.locale,
        examples: await loadCourseCommentExamples(service, input.locale),
      });
    } catch (error) {
      console.error("ask-master: style examples skipped", error);
    }
  }
  const styleExampleTexts = styleExamples.map((example) => example.text);
  let messages: ReturnType<typeof buildMessages>;
  try {
    messages = buildMessages({ ...input, styleExamples });
  } catch (error) {
    // Nothing was generated, so the reservation must not stand (SIG-1725).
    console.error("ask-master: prompt build failed", error instanceof Error ? error.message : error);
    await refundQuestion(service, { userId, day: quotaDay });
    return Response.json({ error: "unavailable" }, { status: 503 });
  }
  const verifyClaims = async (draft: string, signal: AbortSignal, elapsedMs: number): Promise<string> => {
    const position = replayAnswerPosition(fen ?? "", input.context);
    const { body, claims } = extractClaims(draft);
    const audit = auditAnswer(body, claims, position, input.context);
    const copied = styleExampleTexts.length ? findCopiedExampleRun(body, styleExampleTexts) : null;
    if (audit.ok && !copied) return body;

    signal.throwIfAborted();
    // A slow (reasoning) model would need another minute or more to repair the
    // draft; past this budget, filter the false parts instead.
    if (elapsedMs < REPAIR_BUDGET_MS && await recordModelRequest(service, limits.siteLimit)) {
      signal.throwIfAborted();
      try {
        const response = await streamChat(config, {
          conversationId,
          logTiming: false,
          signal,
          messages: [
            ...messages,
            { role: "assistant", content: draft },
            {
              role: "user",
              content: `Rewrite your full answer in the same language and format. Correct or remove these false claims and false evaluation sentences and replace or omit the illegal or unverified lines. Unverified lines do not follow any engine line: use the engine lines from the position data instead. Illegal line reasons list the legal moves of the position where each line breaks; pick from those moves.${copied ? " Also rewrite any copied style-example run in your own words, without borrowing phrasing from the examples." : ""} Include the complete <claims> block for the revised answer. Audit data: ${JSON.stringify({
                falseClaims: audit.falseClaims, falseEvalSentences: audit.falseEvalSentences, illegalLines: audit.illegalLineReasons, unverifiedLines: audit.unverifiedLines,
                ...(copied ? { copiedExample: `copies ${copied.wordCount} consecutive words from a style example ("${copied.matchedPhrase}")` } : {}),
              })}`,
            },
          ],
        });
        if (response.ok) {
          const revised = extractClaims(await response.text());
          if (revised.body) {
            const stripped = stripFalse(revised.body, auditAnswer(revised.body, revised.claims, position, input.context));
            const revisedCopy = styleExampleTexts.length ? findCopiedExampleRun(stripped, styleExampleTexts) : null;
            return revisedCopy ? stripCopiedExampleRun(stripped, revisedCopy.matchedPhrase) : stripped;
          }
        }
      } catch {
        // A failed correction leaves the original draft subject to filtering.
      }
    }
    const stripped = stripFalse(body, audit);
    return copied ? stripCopiedExampleRun(stripped, copied.matchedPhrase) : stripped;
  };

  return streamChat(config, {
    conversationId,
    messages,
    async verify(draft, signal, { elapsedMs }) {
      return stripUnknownGames(await verifyClaims(draft, signal, elapsedMs), input.context);
    },
    // SIG-1725: only when the question was persisted AND background
    // registration is available (canBackground, decided above) may generation
    // finish after a disconnect — then the answer is appended to history and
    // the quota reservation stands. Otherwise a disconnect aborts upstream
    // and refunds via onFailure; a connected client still receives the
    // answer and onComplete below still appends it to history.
    signal: canBackground ? new AbortController().signal : request.signal,
    continueAfterCancel: canBackground,
    background: canBackground ? (task) => { void deferBackgroundWork(() => task); } : undefined,
    onComplete: persisted && fen && positionKey ? (answer) => saveConversationAnswer(supabase, {
      id: conversationId, userId, positionKey, fen, gameTitle, question, answer, model: config.model, source,
    }) : undefined,
    onFailure: () => refundQuestion(service, { userId, day: quotaDay }),
  });
}
