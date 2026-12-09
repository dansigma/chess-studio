import assert from "node:assert/strict";
import test from "node:test";
import { assertStringTablesAligned } from "../test-utils/i18n.ts";
import { TABLES, tAskMaster } from "./ask-master-strings.ts";

test("Ask the Master string tables are aligned across locales", () => {
  assertStringTablesAligned(TABLES.en, TABLES["pt-br"]);
  for (const table of Object.values(TABLES)) {
    for (const value of Object.values(table)) assert.ok(value.trim());
  }
  assert.equal(tAskMaster("pt-br", "remaining", { count: 3 }), "3 perguntas restantes hoje");
  assert.equal(tAskMaster("en", "remainingOne", { count: 1 }), "1 question left today");
  assert.equal(
    tAskMaster("en", "conversationLimit"),
    "You have reached the limit of saved conversations. Delete an old conversation to start a new one.",
  );
  assert.equal(
    tAskMaster("pt-br", "conversationLimit"),
    "Você atingiu o limite de conversas salvas. Exclua uma conversa antiga para começar uma nova.",
  );
});
