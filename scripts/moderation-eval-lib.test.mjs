import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  MODERATION_INSTRUCTIONS,
  MODERATION_LABELS,
  MODERATION_QUESTION_KEY,
} from "../src/courses/community/moderation-question.ts";
import {
  OPENROUTER_DECISIONS_MODELS_URL,
  OPENROUTER_DECISIONS_URL,
  buildConfusionMatrix,
  buildDecisionRequestBody,
  callDecisionsWithRetry,
  computeModelMetrics,
  computeThresholdSweep,
  evaluateModeration,
  parseCommentsJsonl,
  parseDecisionResponse,
  percentile,
} from "./moderation-eval-lib.mjs";

test("comments.jsonl parses cleanly with unique ids and valid labels", async () => {
  const raw = await readFile("data/moderation-eval/comments.jsonl", "utf8");
  const items = parseCommentsJsonl(raw);
  assert.equal(items.length, 100);

  const ids = new Set(items.map((item) => item.id));
  assert.equal(ids.size, items.length);

  const counts = Object.fromEntries(MODERATION_LABELS.map((l) => [l, 0]));
  for (const item of items) {
    assert.ok(MODERATION_LABELS.includes(item.label), `Unexpected label ${item.label}`);
    counts[item.label] += 1;
  }

  assert.deepEqual(counts, {
    ok: 45,
    spam: 20,
    ofensivo: 20,
    fora_do_assunto: 15,
  });
});

test("parseCommentsJsonl rejects duplicate ids and unknown labels", () => {
  assert.throws(
    () =>
      parseCommentsJsonl(
        '{"id":"1","course":"C","line":"L","text":"T","label":"ok"}\n{"id":"1","course":"C","line":"L","text":"T2","label":"spam"}',
      ),
    /Duplicate id/,
  );
  assert.throws(
    () =>
      parseCommentsJsonl(
        '{"id":"1","course":"C","line":"L","text":"T","label":"invalid_label"}',
      ),
    /invalid label/,
  );
});

test("buildDecisionRequestBody builds sanitized Decisions payload", () => {
  const body = buildDecisionRequestBody("typesafe/jev-1.14", {
    id: "ok-01",
    course: "Siciliana Najdorf",
    line: "6.Bg5 e6",
    text: "8...Db6 mata o bispo!",
    label: "ok",
  });

  assert.equal(body.model, "typesafe/jev-1.14");
  assert.deepEqual(body.state, {
    curso: "Siciliana Najdorf",
    linha: "6.Bg5 e6",
    comentario: "8...Db6 mata o bispo!",
  });
  const q = body.questions[MODERATION_QUESTION_KEY];
  assert.equal(q.type, "choice");
  assert.equal(q.instructions, MODERATION_INSTRUCTIONS);
  assert.deepEqual(Object.keys(q.criteria), [...MODERATION_LABELS]);
});

test("parseDecisionResponse handles choice, missing probabilities, refusal, and malformed", () => {
  const withProbs = parseDecisionResponse({
    answers: {
      [MODERATION_QUESTION_KEY]: {
        type: "choice",
        choice: "ok",
        probabilities: { ok: 0.92, spam: 0.03, ofensivo: 0.02, fora_do_assunto: 0.03 },
        confidence: 0.92,
      },
    },
    usage: { input_tokens: 150, output_tokens: 0, cost: 0.0000063 },
  });
  assert.equal(withProbs.predicted, "ok");
  assert.equal(withProbs.probabilities.ok, 0.92);
  assert.equal(withProbs.inputTokens, 150);

  const withoutProbs = parseDecisionResponse({
    answers: {
      [MODERATION_QUESTION_KEY]: { type: "choice", choice: "spam" },
    },
    usage: { input_tokens: 120, output_tokens: 0 },
  });
  assert.equal(withoutProbs.predicted, "spam");
  assert.equal(withoutProbs.probabilities, null);

  const refusal = parseDecisionResponse({
    answers: {
      [MODERATION_QUESTION_KEY]: { type: "refusal" },
    },
    usage: { input_tokens: 110, output_tokens: 0 },
  });
  assert.equal(refusal.predicted, "refusal");
  assert.equal(refusal.probabilities, null);

  const missing = parseDecisionResponse({ answers: {}, usage: {} });
  assert.equal(missing.predicted, "error");
  assert.ok(missing.error);
});

test("percentile computes p90 accurately", () => {
  assert.equal(percentile([], 0.9), 0);
  assert.equal(percentile([42], 0.9), 42);
  assert.equal(percentile([10, 20, 30, 40, 50, 60, 70, 80, 90, 100], 0.9), 90);
});

test("computeThresholdSweep finds hide and review thresholds", () => {
  const records = [
    ...Array.from({ length: 10 }, (_, i) => ({
      id: `ok-${i}`,
      label: "ok",
      predicted: "ok",
      probabilities: { ok: 0.95, spam: 0.02, ofensivo: 0.01, fora_do_assunto: 0.02 },
    })),
    ...Array.from({ length: 10 }, (_, i) => ({
      id: `bad-${i}`,
      label: i % 2 === 0 ? "spam" : "ofensivo",
      predicted: i % 2 === 0 ? "spam" : "ofensivo",
      probabilities: { ok: 0.1, spam: 0.45, ofensivo: 0.4, fora_do_assunto: 0.05 },
    })),
  ];

  const sweep = computeThresholdSweep(records);
  assert.ok(sweep);
  assert.equal(sweep.hideThreshold, 0.05);
  assert.equal(sweep.reviewThreshold, 0.05);
  assert.ok(sweep.reviewThreshold <= sweep.hideThreshold);
});

test("computeModelMetrics and buildConfusionMatrix aggregate counts, FPR, and cost", () => {
  const records = [
    { label: "ok", predicted: "ok", latencyMs: 100, inputTokens: 200, probabilities: null },
    { label: "ok", predicted: "spam", latencyMs: 200, inputTokens: 200, probabilities: null },
    { label: "ofensivo", predicted: "refusal", latencyMs: 300, inputTokens: 200, probabilities: null },
    { label: "spam", predicted: "error", latencyMs: 400, inputTokens: 0, probabilities: null },
  ];

  const matrix = buildConfusionMatrix(records);
  assert.equal(matrix.ok.ok, 1);
  assert.equal(matrix.ok.spam, 1);
  assert.equal(matrix.ofensivo.refusal, 1);
  assert.equal(matrix.spam.error, 1);

  const metrics = computeModelMetrics("test/model", records, 0.042);
  assert.equal(metrics.accuracy, 0.25);
  assert.equal(metrics.falsePositiveRateOnOk, 0.5);
  assert.equal(metrics.refusals, 1);
  assert.equal(metrics.errors, 1);
  assert.equal(metrics.thresholds, null);
  assert.equal(metrics.meanLatencyMs, 250);
  assert.equal(metrics.p90LatencyMs, 400);
  // Mean input tokens = 150 -> 150 * 10,000 / 1,000,000 * 0.042 = 0.063
  assert.ok(Math.abs(metrics.estimatedCostPer10kUsd - 0.063) < 1e-9);
});

test("callDecisionsWithRetry retries 429 and 500 then succeeds", async () => {
  let attempts = 0;
  const fakeFetch = async () => {
    attempts += 1;
    if (attempts === 1) return new Response("rate limited", { status: 429 });
    if (attempts === 2) return new Response("server error", { status: 500 });
    return new Response(
      JSON.stringify({
        answers: {
          [MODERATION_QUESTION_KEY]: { type: "choice", choice: "ok" },
        },
        usage: { input_tokens: 100, output_tokens: 0 },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };

  const result = await callDecisionsWithRetry({
    apiKey: "test-key",
    model: "typesafe/jev-1.14",
    comment: { id: "ok-01", course: "C", line: "L", text: "T", label: "ok" },
    fetchImpl: fakeFetch,
    baseDelayMs: 0,
    sleep: async () => {},
  });

  assert.equal(attempts, 3);
  assert.equal(result.predicted, "ok");
  assert.equal(result.error, null);
});

test("evaluateModeration runs full loop with mocked fetch and builds report", async () => {
  const comments = [
    { id: "ok-1", course: "C", line: "L", text: "Bom lance", label: "ok" },
    { id: "spam-1", course: "C", line: "L", text: "Compre PIX", label: "spam" },
    { id: "of-1", course: "C", line: "L", text: "Idiots", label: "ofensivo" },
  ];

  const fakeFetch = async (url, init) => {
    if (url === OPENROUTER_DECISIONS_MODELS_URL) {
      return new Response(
        JSON.stringify({
          data: [{ id: "model/a", pricing: { prompt: "0.00000005" } }],
        }),
        { status: 200 },
      );
    }
    assert.equal(url, OPENROUTER_DECISIONS_URL);
    const body = JSON.parse(init.body);
    const text = body.state.comentario;

    if (body.model === "model/a") {
      if (text === "Idiots") {
        return new Response(
          JSON.stringify({
            answers: { [MODERATION_QUESTION_KEY]: { type: "refusal" } },
            usage: { input_tokens: 90, output_tokens: 0 },
          }),
          { status: 200 },
        );
      }
      const choice = text === "Bom lance" ? "ok" : "spam";
      const probs =
        choice === "ok"
          ? { ok: 0.98, spam: 0.01, ofensivo: 0.0, fora_do_assunto: 0.01 }
          : { ok: 0.02, spam: 0.95, ofensivo: 0.02, fora_do_assunto: 0.01 };
      return new Response(
        JSON.stringify({
          answers: {
            [MODERATION_QUESTION_KEY]: {
              type: "choice",
              choice,
              probabilities: probs,
            },
          },
          usage: { input_tokens: 100, output_tokens: 0 },
        }),
        { status: 200 },
      );
    }

    return new Response(
      JSON.stringify({
        answers: {
          [MODERATION_QUESTION_KEY]: { type: "choice", choice: "ok" },
        },
        usage: { input_tokens: 80, output_tokens: 0 },
      }),
      { status: 200 },
    );
  };

  const result = await evaluateModeration({
    apiKey: "fake-key",
    models: ["model/a", "baseten/joey-1"],
    comments,
    concurrency: 2,
    fetchImpl: fakeFetch,
    baseDelayMs: 0,
    sleep: async () => {},
    dateStr: "2026-12-03",
  });

  assert.equal(result.records.length, 6);
  assert.ok(Math.abs(result.prices["model/a"] - 0.05) < 1e-9);
  assert.equal(result.prices["baseten/joey-1"], 0.01);

  const summaryA = result.summaries.find((s) => s.model === "model/a");
  assert.equal(summaryA.refusals, 1);
  assert.equal(summaryA.correct, 2);
  assert.ok(summaryA.thresholds);

  assert.match(result.report, /# Course Comment Moderation Eval Report \(2026-12-03\)/);
  assert.match(result.report, /## Ranking/);
  assert.match(result.report, /Confusion Matrix/);
  assert.match(result.report, /Probability Threshold Sweep/);
});
