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

export async function saveConversationTurn(supabase: SessionClient, turn: {
  id: string;
  userId: string;
  positionKey: string;
  fen: string;
  gameTitle?: string;
  question: string;
  answer: string;
  model: string;
  source?: CitationSource;
}) {
  if (turn.source) {
    // Use the existing JSONB column and row policies. Compare the previous
    // update timestamp so a concurrent append (including via the RPC) can retry.
    const messages: Json[] = [
      { role: "user", text: turn.question },
      { role: "assistant", text: turn.answer, source: { ...turn.source, currentFen: turn.fen } },
    ];
    for (let attempt = 0; attempt < 5; attempt++) {
      const { data, error } = await supabase.from("ask_master_conversations")
        .select("messages, updated_at").eq("id", turn.id).maybeSingle();
      if (error) throw error;
      if (!data) {
        const { error: insertError } = await supabase.from("ask_master_conversations").insert({
          id: turn.id, user_id: turn.userId, position_key: turn.positionKey, fen: turn.fen,
          game_title: turn.gameTitle ?? null, messages, model: turn.model,
        });
        if (!insertError) return;
        if (insertError.code !== "23505") throw insertError;
      } else if (Array.isArray(data.messages)) {
        const { data: updated, error: updateError } = await supabase.from("ask_master_conversations")
          .update({ messages: [...data.messages, ...messages], model: turn.model, updated_at: new Date(Math.max(Date.now(), Date.parse(data.updated_at) + 1)).toISOString() })
          .eq("id", turn.id).eq("updated_at", data.updated_at).select("id").maybeSingle();
        if (updateError) throw updateError;
        if (updated) return;
      }
    }
    throw new Error("Conversation changed during save");
  }
  const { error } = await supabase.rpc("save_ask_master_conversation_turn", {
    p_id: turn.id,
    p_position_key: turn.positionKey,
    p_fen: turn.fen,
    p_game_title: turn.gameTitle ?? null,
    p_question: turn.question,
    p_answer: turn.answer,
    p_model: turn.model,
  });
  if (error) throw error;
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
