import assert from "node:assert/strict";
import test from "node:test";
import { getCourseStyleGuide } from "../../src/lib/courses/ai-chapter/style-guide.ts";
import {
  compareLeningradStyle,
  formatSideBySideComparison,
} from "./compare-style.mjs";

test("compareLeningradStyle runs with a fake fetch and produces 10 side-by-side rows", async () => {
  const seenStyleFlags = [];
  const fakeFetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body ?? "{}"));
    const messages = body.messages;
    const hasGuide = messages.some(
      (m) => m.role === "system" && m.content.includes(getCourseStyleGuide("pt-br").split("\n")[0]),
    );
    const hasExamples = messages.some(
      (m) => m.role === "user" && m.content.startsWith("<style-examples>"),
    );
    seenStyleFlags.push({ hasGuide, hasExamples });

    const packMsg = messages.find((m) => m.content.startsWith("<chapter-pack>"));
    assert.ok(packMsg, "<chapter-pack> message not found");
    const payload = JSON.parse(
      packMsg.content.replace(/^<chapter-pack>\n/, "").replace(/\n<\/chapter-pack>$/, ""),
    );
    const out = Object.fromEntries(
      payload.nodes.map((n) => [
        n.id,
        hasGuide
          ? `Com estilo para ${n.move?.label ?? "root"}.`
          : `Sem estilo para ${n.move?.label ?? "root"}.`,
      ]),
    );
    return new Response(
      JSON.stringify({ choices: [{ message: { content: JSON.stringify(out) }, finish_reason: "stop" }] }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };

  const syntheticExamples = [
    { language: "pt-br", kind: "study_welcome", side: "black", text: "Estudo sintético de abertura." },
    { language: "pt-br", kind: "our_move", side: "black", text: "Jogamos de forma ativa no centro." },
    { language: "pt-br", kind: "trap", side: "black", text: "Esse lance natural é um erro grave." },
  ];

  const comparison = await compareLeningradStyle({
    language: "pt-br",
    config: { baseUrl: "https://fake.test/v1", apiKey: "fake", model: "fake-model" },
    styleExamples: syntheticExamples,
    fetchProvider: fakeFetch,
    limit: 10,
  });

  assert.equal(comparison.baselineOk, true);
  assert.equal(comparison.styledOk, true);
  assert.equal(comparison.rows.length, 10);
  assert.deepEqual(seenStyleFlags, [
    { hasGuide: false, hasExamples: false },
    { hasGuide: true, hasExamples: true },
  ]);

  const rendered = formatSideBySideComparison(comparison);
  assert.match(rendered, /WITHOUT STYLE: Sem estilo para root\./);
  assert.match(rendered, /WITH STYLE:\s+Com estilo para root\./);
});
