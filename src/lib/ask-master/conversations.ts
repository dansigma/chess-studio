import { validateFen } from "chess.js";
import { bookKey } from "@/src/chess/opening-book";
import type { createServerSupabase } from "@/src/lib/supabase/server";
import { XD_LEGACY_RELEASE } from "@/src/lib/xd-database/manifest";
import type { Database, Json } from "@/src/lib/supabase/database.types";

type SessionClient = NonNullable<Awaited<ReturnType<typeof createServerSupabase>>>;
type ConversationRow = Database["public"]["Tables"]["ask_master_conversations"]["Row"];

export const CONVERSATION_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Unsigned 64-bit book key as decimal text; null for an unusable FEN. */
export function conversationPositionKey(fen: string): string | null {
  try {
    return validateFen(fen).ok ? bookKey(fen).toString() : null;
  } catch {
    return null;
  }
}

export function isPositionKeyList(value: unknown): value is string[] {
  return Array.isArray(value) && value.length >= 1 && value.length <= 300 &&
    value.every((key) => typeof key === "string" && key.length >= 1 && key.length <= 20 && !/[^0-9]/.test(key));
}

export function summarizeConversation(row: Pick<ConversationRow,
  "id" | "updated_at" | "game_title" | "messages" | "model" | "position_key"
>) {
  const messages = Array.isArray(row.messages) ? row.messages : [];
  const first = messages.find((message): message is { role: "user"; text: string } =>
    message !== null && typeof message === "object" && !Array.isArray(message) &&
    message.role === "user" && typeof message.text === "string",
  );
  return {
    id: row.id,
    updatedAt: row.updated_at,
    gameTitle: row.game_title,
    firstQuestion: first?.text ?? null,
    messageCount: messages.length,
    model: row.model,
    positionKey: row.position_key,
  };
}

type CitationGame = { id: string; white: string; black: string; year: number | null };
type CitationSource = { xdRelease: number; xdGames: CitationGame[] };

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function citationSource(context: unknown, release: unknown): CitationSource | undefined {
  const { xdGames } = record(context);
  const xdRelease = typeof release === "number" && Number.isSafeInteger(release) && release > 0 ? release : undefined;
  const games = (Array.isArray(xdGames) ? xdGames.slice(0, 8) : []).flatMap((value): CitationGame[] => {
    const { id, white, black, year } = record(value);
    return typeof id === "string" && /^\d{1,16}$/.test(id) && typeof white === "string" && typeof black === "string"
      ? [{ id, white, black, year: typeof year === "number" && Number.isSafeInteger(year) ? year : null }] : [];
  });
  return xdRelease !== undefined || games.length ? { xdRelease: xdRelease ?? XD_LEGACY_RELEASE, xdGames: games } : undefined;
}

type ConversationTurnMeta = {
  id: string;
  userId: string;
  positionKey: string;
  fen: string;
  gameTitle?: string;
  model: string;
  source?: CitationSource;
};

/**
 * Direct-table append used when the assistant turn carries citation sources:
 * it uses the existing JSONB column and row policies (the RPC cannot store a
 * source). The previous `updated_at` is compared so a concurrent append can
 * retry. With `mustExist` a missing row is an error (an answer must never
 * create a conversation on its own); otherwise the append inserts the row.
 * Re-appending the message the conversation already ends with is a no-op, so
 * a retried save stays idempotent like the RPC path.
 */
async function appendConversationMessages(
  supabase: SessionClient,
  meta: ConversationTurnMeta,
  messages: Json[],
  { mustExist }: { mustExist: boolean },
) {
  const first = messages[0] as { role: string; text: string };
  for (let attempt = 0; attempt < 5; attempt++) {
    const { data, error } = await supabase.from("ask_master_conversations")
      .select("messages, updated_at").eq("id", meta.id).maybeSingle();
    if (error) throw error;
    if (!data) {
      if (mustExist) throw new Error("Conversation not found for answer save");
      const { error: insertError } = await supabase.from("ask_master_conversations").insert({
        id: meta.id, user_id: meta.userId, position_key: meta.positionKey, fen: meta.fen,
        game_title: meta.gameTitle ?? null, messages, model: meta.model,
      });
      if (!insertError) return;
      if (insertError.code !== "23505") throw insertError;
    } else if (Array.isArray(data.messages)) {
      const last = data.messages.at(-1);
      if (last !== null && typeof last === "object" && !Array.isArray(last) &&
        last.role === first.role && last.text === first.text) return;
      const { data: updated, error: updateError } = await supabase.from("ask_master_conversations")
        .update({ messages: [...data.messages, ...messages], model: meta.model, updated_at: new Date(Math.max(Date.now(), Date.parse(data.updated_at) + 1)).toISOString() })
        .eq("id", meta.id).eq("updated_at", data.updated_at).select("id").maybeSingle();
      if (updateError) throw updateError;
      if (updated) return;
    }
  }
  throw new Error("Conversation changed during save");
}

/**
 * SIG-1733: starting a new conversation at the per-user saved-conversation
 * cap raises the typed database token. Appends to an existing conversation
 * never raise it (the quota trigger skips existing primary keys), so the
 * route can refuse only the new conversation and refund the question.
 */
export function isConversationQuotaError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : record(error).message;
  return typeof message === "string" && message.includes("quota_ask_master_conversations");
}

/**
 * Saves the user turn as soon as the question is sent, before generation
 * starts, so the question is in history even if the user leaves mid-answer
 * (SIG-1725). The assistant turn follows via `saveConversationAnswer`.
 */
export async function saveConversationQuestion(
  supabase: SessionClient,
  meta: ConversationTurnMeta & { question: string },
) {
  if (meta.source) {
    await appendConversationMessages(
      supabase, meta, [{ role: "user", text: meta.question }], { mustExist: false },
    );
    return;
  }
  const { error } = await supabase.rpc("save_ask_master_question", {
    p_id: meta.id,
    p_position_key: meta.positionKey,
    p_fen: meta.fen,
    p_game_title: meta.gameTitle ?? null,
    p_question: meta.question,
    p_model: meta.model,
  });
  if (error) throw error;
}

/**
 * Appends the assistant turn answered to `question`. Idempotent: when the
 * conversation no longer ends with that question (already answered, or the
 * question was never saved) the RPC reports false and this throws, so the
 * caller treats the answer as not delivered to history.
 */
export async function saveConversationAnswer(
  supabase: SessionClient,
  meta: ConversationTurnMeta & { question: string; answer: string },
) {
  const assistant: Json = meta.source
    ? { role: "assistant", text: meta.answer, source: { ...meta.source, currentFen: meta.fen } }
    : { role: "assistant", text: meta.answer };
  if (meta.source) {
    await appendConversationMessages(supabase, meta, [assistant], { mustExist: true });
    return;
  }
  const { data, error } = await supabase.rpc("save_ask_master_answer", {
    p_id: meta.id,
    p_question: meta.question,
    p_answer: meta.answer,
    p_model: meta.model,
  });
  if (error) throw error;
  if (data !== true) throw new Error("Conversation answer was not appended");
}

export async function listConversations(supabase: SessionClient, userId: string, positionKeys: string[]) {
  const { data, error } = await supabase.from("ask_master_conversations")
    .select("id, updated_at, game_title, messages, model, position_key")
    .eq("user_id", userId)
    .in("position_key", [...new Set(positionKeys)])
    .order("updated_at", { ascending: false })
    .limit(100);
  if (error) throw error;
  return data.map(summarizeConversation);
}

export async function getConversation(supabase: SessionClient, userId: string, id: string) {
  const { data, error } = await supabase.from("ask_master_conversations")
    .select("id, messages, position_key, game_title, fen")
    .eq("user_id", userId)
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;

  const messages = (Array.isArray(data.messages) ? data.messages : []).flatMap<{ role: "user"; text: string } | { role: "assistant"; text: string; source: { currentFen: string; xdRelease?: number; xdGames?: CitationGame[] } }>((message) => {
    if (!message || typeof message !== "object" || Array.isArray(message)) return [];
    const { role, text } = message;
    if (typeof text !== "string") return [];
    if (role === "user") return [{ role, text }];
    if (role !== "assistant") return [];
    const storedSource = record(message.source);
    const source = citationSource(storedSource, storedSource.xdRelease);
    const currentFen = typeof storedSource.currentFen === "string" ? storedSource.currentFen : data.fen;
    return [{ role, text, source: { currentFen, ...source } }];
  });
  return { id: data.id, messages, positionKey: data.position_key, gameTitle: data.game_title };
}

export async function deleteConversation(supabase: SessionClient, userId: string, id: string) {
  const { data, error } = await supabase.from("ask_master_conversations")
    .delete()
    .eq("user_id", userId)
    .eq("id", id)
    .select("id");
  if (error) throw error;
  return data.length > 0;
}
