import assert from "node:assert/strict";
import test from "node:test";
import { deserializeWorkspace } from "./workspace.ts";
import {
  aggregateLlmCalls,
  emptyChapterRunMetrics,
  isChapterRunMetrics,
  recordLlmCall,
  recordStageMs,
  recordValidationSummary,
} from "./run-metrics.ts";

const usageA = { promptTokens: 100, completionTokens: 40, totalTokens: 140, cost: 0.01 };
const usageB = { promptTokens: 250, completionTokens: 60, totalTokens: 310, cost: 0.02 };

test("aggregateLlmCalls sums attempted calls and ignores parts that were never attempted", () => {
  assert.equal(aggregateLlmCalls([]), null);
  assert.equal(aggregateLlmCalls([undefined, undefined]), null);
  assert.deepEqual(aggregateLlmCalls([usageA, undefined, usageB]), {
    promptTokens: 350,
    completionTokens: 100,
    totalTokens: 450,
    cost: 0.03,
  });
});

test("aggregateLlmCalls returns null totals when any attempted call reported no usage or no cost", () => {
  const missingUsage = aggregateLlmCalls([usageA, null]);
  assert.deepEqual(missingUsage, { promptTokens: null, completionTokens: null, totalTokens: null, cost: null });
  const missingCost = aggregateLlmCalls([usageA, { promptTokens: 10, completionTokens: 5, totalTokens: 15, cost: null }]);
  assert.equal(missingCost?.promptTokens, 110);
  assert.equal(missingCost?.cost, null);
});

test("recordLlmCall accumulates calls, tokens and cost across trunk, branches and regeneration", () => {
  let metrics = emptyChapterRunMetrics("2026-12-06T00:00:00.000Z");
  metrics = recordLlmCall(metrics, usageA);
  metrics = recordLlmCall(metrics, usageB);
  assert.equal(metrics.llmCalls, 2);
  assert.equal(metrics.promptTokens, 350);
  assert.equal(metrics.completionTokens, 100);
  assert.equal(metrics.totalTokens, 450);
  assert.ok(Math.abs((metrics.cost ?? 0) - 0.03) < 1e-9);
});

test("recordLlmCall poisons totals to null after a call without usage, and counting continues", () => {
  let metrics = recordLlmCall(emptyChapterRunMetrics(), usageA);
  metrics = recordLlmCall(metrics, null);
  metrics = recordLlmCall(metrics, usageB);
  assert.equal(metrics.llmCalls, 3);
  assert.equal(metrics.promptTokens, null);
  assert.equal(metrics.cost, null);
});

test("recordStageMs sets fresh stage times and adds on retries", () => {
  let metrics = emptyChapterRunMetrics();
  metrics = recordStageMs(metrics, "tree", 120.4, "set");
  metrics = recordStageMs(metrics, "writing", 300);
  metrics = recordStageMs(metrics, "writing", 45.6);
  assert.equal(metrics.stagesMs.tree, 120);
  assert.equal(metrics.stagesMs.writing, 346);
  assert.equal(metrics.stagesMs.regeneration, null);
});

test("recordValidationSummary derives failed and still-failing counts from the checker report", () => {
  const metrics = recordValidationSummary(emptyChapterRunMetrics(), {
    passed: 18,
    regenerated: 1,
    flagged: 1,
    total: 20,
  });
  assert.deepEqual(metrics.validation, {
    passed: 18,
    regenerated: 1,
    failed: 2,
    stillFailing: 1,
    total: 20,
  });
});

test("isChapterRunMetrics accepts recorded metrics and rejects malformed shapes", () => {
  const metrics = recordLlmCall(emptyChapterRunMetrics("2026-12-06T00:00:00.000Z"), usageA);
  assert.equal(isChapterRunMetrics(metrics), true);
  assert.equal(isChapterRunMetrics(null), false);
  assert.equal(isChapterRunMetrics({ llmCalls: 1 }), false);
  assert.equal(isChapterRunMetrics({ ...metrics, cost: "free" }), false);
  assert.equal(isChapterRunMetrics({ ...metrics, stagesMs: { ...metrics.stagesMs, tree: "soon" } }), false);
});

test("workspaces saved before run metrics existed still deserialize (optional field)", () => {
  const legacy = {
    version: 1,
    key: "k",
    updatedAt: "2026-12-05T12:00:00.000Z",
    course: {
      mode: "existing",
      courseId: "course-123",
      title: "Leningrad Dutch",
      color: "black",
      level: "beginner",
      language: "pt-br",
    },
    rootLine: "1. d4 f5",
    profile: "pratica",
    budget: "medium",
    chapterTitle: "Leningrad",
    stage: "ready",
    tree: null,
    pack: null,
    parts: [],
    comments: { root: "Setup." },
    validationReport: null,
  };
  const restored = deserializeWorkspace(JSON.stringify(legacy));
  assert.ok(restored);
  assert.equal(restored.runMetrics, undefined);
  const withMetrics = deserializeWorkspace(JSON.stringify({
    ...legacy,
    runMetrics: recordLlmCall(emptyChapterRunMetrics(), usageA),
  }));
  assert.equal(withMetrics?.runMetrics?.llmCalls, 1);
});
