import assert from "node:assert/strict";
import test from "node:test";
import { Chess } from "chess.js";
import { bookKey } from "@/src/chess/opening-book.ts";
import { conversationPositionKey, isConversationQuotaError, saveConversationAnswer, saveConversationQuestion, summarizeConversation } from "./conversations.ts";

test("matches the book key across transpositions and different move clocks", () => {
  const first = new Chess();
  const second = new Chess();
  for (const move of ["Nf3", "d5", "d4", "Nf6"]) first.move(move);
  for (const move of ["d4", "Nf6", "Nf3", "d5"]) second.move(move);
  assert.notEqual(first.fen(), second.fen());
  const expected = bookKey(first.fen()).toString();
  assert.equal(conversationPositionKey(first.fen()), expected);
  assert.equal(conversationPositionKey(second.fen()), expected);
  assert.equal(conversationPositionKey("invalid"), null);
});

const meta = {
  id: "be637361-9949-46af-a7ee-05aa6914da73",
  userId: "11111111-1111-4111-8111-111111111111",
  positionKey: "42",
  fen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
  gameTitle: "Game",
  model: "model",
};

test("saveConversationQuestion submits only the user turn through the RPC", async () => {
  const calls: Array<[string, unknown]> = [];
  const client = {
    rpc: async (name: string, args: unknown) => {
      calls.push([name, args]);
      return { data: undefined, error: null };
    },
  } as unknown as Parameters<typeof saveConversationQuestion>[0];
  await saveConversationQuestion(client, { ...meta, question: "Qual é o plano?" });
  assert.deepEqual(calls, [["save_ask_master_question", {
    p_id: meta.id,
    p_position_key: "42",
    p_fen: meta.fen,
    p_game_title: "Game",
    p_question: "Qual é o plano?",
    p_model: "model",
  }]]);
});

test("isConversationQuotaError recognizes only the SIG-1733 conversation cap token", async () => {
  assert.equal(isConversationQuotaError({ code: "P0001", message: "quota_ask_master_conversations" }), true);
  assert.equal(isConversationQuotaError(new Error("quota_ask_master_conversations")), true);
  assert.equal(isConversationQuotaError({ code: "42501", message: "denied" }), false);
  assert.equal(isConversationQuotaError(new Error("denied")), false);
  assert.equal(isConversationQuotaError(null), false);
  assert.equal(isConversationQuotaError(undefined), false);

  // The token reaches the route unchanged from a refused question save, so
  // the route can refund instead of charging for an unsaved conversation.
  const atCap = {
    rpc: async () => ({ data: undefined, error: { code: "P0001", message: "quota_ask_master_conversations" } }),
  } as unknown as Parameters<typeof saveConversationQuestion>[0];
  await assert.rejects(
    saveConversationQuestion(atCap, { ...meta, question: "Q?" }),
    (error: unknown) => isConversationQuotaError(error),
  );
});

test("saveConversationAnswer throws when the RPC reports the answer was not appended", async () => {
  const refused = {
    rpc: async () => ({ data: false, error: null }),
  } as unknown as Parameters<typeof saveConversationAnswer>[0];
  await assert.rejects(
    saveConversationAnswer(refused, { ...meta, question: "Q?", answer: "A." }),
    /not appended/,
  );
  const failing = {
    rpc: async () => ({ data: true, error: { message: "denied" } }),
  } as unknown as Parameters<typeof saveConversationAnswer>[0];
  await assert.rejects(saveConversationAnswer(failing, { ...meta, question: "Q?", answer: "A." }));
});

function directPathClient(initial: unknown[] | null) {
  let stored: { messages: unknown[] } | null = initial ? { messages: initial } : null;
  let updates = 0;
  const client = {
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
        insert: async (row: { messages: unknown[] }) => {
          stored = row;
          return { error: null };
        },
        update: (row: { messages: unknown[] }) => ({
          eq: () => ({
            eq: () => ({
              select: () => ({
                maybeSingle: async () => {
                  updates++;
                  stored = row;
                  return { data: { id: meta.id } };
                },
              }),
            }),
          }),
        }),
      };
    },
  } as unknown as Parameters<typeof saveConversationQuestion>[0];
  return { client, stored: () => stored?.messages, updates: () => updates };
}

const source = { xdRelease: 4, xdGames: [{ id: "42", white: "W", black: "B", year: 2025 }] };

test("direct path inserts the question, then appends the sourced answer", async () => {
  const { client, stored } = directPathClient(null);
  await saveConversationQuestion(client, { ...meta, question: "Q?", source });
  assert.deepEqual(stored(), [{ role: "user", text: "Q?" }]);
  await saveConversationAnswer(client, { ...meta, question: "Q?", answer: "A.", source });
  assert.deepEqual(stored(), [
    { role: "user", text: "Q?" },
    { role: "assistant", text: "A.", source: { ...source, currentFen: meta.fen } },
  ]);
});

test("direct path refuses an answer for a conversation that was never saved", async () => {
  const { client } = directPathClient(null);
  await assert.rejects(
    saveConversationAnswer(client, { ...meta, question: "Q?", answer: "A.", source }),
    /not found/,
  );
});

test("direct path is idempotent when the turn is already the last message", async () => {
  const messages = [
    { role: "user", text: "Q?" },
    { role: "assistant", text: "A.", source: { ...source, currentFen: meta.fen } },
  ];
  const { client, stored, updates } = directPathClient(messages);
  await saveConversationAnswer(client, { ...meta, question: "Q?", answer: "A.", source });
  assert.equal(updates(), 0);
  assert.deepEqual(stored(), messages);
});

test("summarizes stored messages and handles empty history", () => {
  const row = { id: "id", updated_at: "date", game_title: null, model: "model", position_key: "42" };
  const messages = [
    { role: "assistant", text: "Earlier answer" },
    { role: "user", text: "First question" },
    { role: "user", text: "Second question" },
  ];
  assert.deepEqual(summarizeConversation({ ...row, messages }), {
    id: "id", updatedAt: "date", gameTitle: null, model: "model", positionKey: "42",
    firstQuestion: "First question", messageCount: 3,
  });
  assert.equal(summarizeConversation({ ...row, messages: [] }).firstQuestion, null);
});
