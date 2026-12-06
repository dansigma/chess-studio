// SIG-1673 (epic SIG-1666, step 7/7): per-run metrics for the AI chapter
// generator — wall time per pipeline stage, LLM call counts, token usage,
// cost, and the validation outcome. Pure helpers (no DOM, no server-only
// imports) so the generator view, the writer's server-side aggregation and
// unit tests all share one definition.
//
// Nullability contract: token totals and cost are null when unknown. A call
// that does not report usage (or a cost) poisons the aggregate to null —
// a partial sum would understate the run. The call count is always known.

/**
 * Wall-clock millisecond reading for stage timing. Kept behind a plain
 * module function so components can time async pipelines without calling
 * `performance.now()` during render scope.
 */
export function nowMs(): number {
  return performance.now();
}

export type LlmUsageInput = {
  promptTokens?: number | null;
  completionTokens?: number | null;
  totalTokens?: number | null;
  cost?: number | null;
} | null | undefined;

export type LlmUsageTotals = {
  promptTokens: number | null;
  completionTokens: number | null;
  totalTokens: number | null;
  cost: number | null;
};

function sumField(previous: number | null, callsSoFar: number, next: number | null | undefined): number | null {
  if (callsSoFar === 0) return next ?? null;
  if (previous === null || next === null || next === undefined) return null;
  return previous + next;
}

/**
 * Fold per-call usages into totals. `undefined` entries mean "no call was
 * attempted" (skipped parts) and are ignored; a `null` entry means a call
 * happened but reported nothing, which makes every total null. Returns null
 * when no call was attempted at all.
 */
export function aggregateLlmCalls(usages: readonly LlmUsageInput[]): LlmUsageTotals | null {
  const attempted = usages.filter((u) => u !== undefined);
  if (attempted.length === 0) return null;
  let totals: LlmUsageTotals = { promptTokens: 0, completionTokens: 0, totalTokens: 0, cost: 0 };
  let callsSoFar = 0;
  for (const usage of attempted) {
    totals = {
      promptTokens: sumField(totals.promptTokens, callsSoFar, usage?.promptTokens ?? null),
      completionTokens: sumField(totals.completionTokens, callsSoFar, usage?.completionTokens ?? null),
      totalTokens: sumField(totals.totalTokens, callsSoFar, usage?.totalTokens ?? null),
      cost: sumField(totals.cost, callsSoFar, usage?.cost ?? null),
    };
    callsSoFar += 1;
  }
  return totals;
}

export type ChapterRunStageMs = {
  tree: number | null;
  traps: number | null;
  writing: number | null;
  validation: number | null;
  regeneration: number | null;
};

export type ChapterValidationSummary = {
  /** Comments that passed on the first check. */
  passed: number;
  /** Comments that failed first but passed after one regeneration. */
  regenerated: number;
  /** Comments that failed the first check (regenerated + still failing). */
  failed: number;
  /** Comments still failing after regeneration (replaced by the minimal fallback). */
  stillFailing: number;
  total: number;
};

export type ChapterRunMetrics = {
  startedAt: string | null;
  finishedAt: string | null;
  stagesMs: ChapterRunStageMs;
  llmCalls: number;
  promptTokens: number | null;
  completionTokens: number | null;
  totalTokens: number | null;
  /** Provider-reported cost, or tokens × configured per-model price; null when unknown. */
  cost: number | null;
  validation: ChapterValidationSummary | null;
};

export function emptyChapterRunMetrics(startedAt: string | null = null): ChapterRunMetrics {
  return {
    startedAt,
    finishedAt: null,
    stagesMs: { tree: null, traps: null, writing: null, validation: null, regeneration: null },
    llmCalls: 0,
    promptTokens: null,
    completionTokens: null,
    totalTokens: null,
    cost: null,
    validation: null,
  };
}

/** Record one attempted LLM call (usage may be null when the provider reported none). */
export function recordLlmCall(metrics: ChapterRunMetrics, usage: LlmUsageInput): ChapterRunMetrics {
  const totals = aggregateLlmCalls([
    // Re-fold through the shared helper by seeding from the current totals:
    // with llmCalls > 0 a null aggregate stays null, exactly like a fresh fold.
    ...(metrics.llmCalls > 0
      ? [{
          promptTokens: metrics.promptTokens,
          completionTokens: metrics.completionTokens,
          totalTokens: metrics.totalTokens,
          cost: metrics.cost,
        }]
      : []),
    usage ?? null,
  ]);
  return {
    ...metrics,
    llmCalls: metrics.llmCalls + 1,
    promptTokens: totals?.promptTokens ?? null,
    completionTokens: totals?.completionTokens ?? null,
    totalTokens: totals?.totalTokens ?? null,
    cost: totals?.cost ?? null,
  };
}

/** Set (mode "set") or add to (mode "add") a stage's wall time in milliseconds. */
export function recordStageMs(
  metrics: ChapterRunMetrics,
  stage: keyof ChapterRunStageMs,
  ms: number,
  mode: "set" | "add" = "add",
): ChapterRunMetrics {
  const safeMs = Math.max(0, Math.round(ms));
  const previous = metrics.stagesMs[stage];
  const value = mode === "set" ? safeMs : (previous ?? 0) + safeMs;
  return { ...metrics, stagesMs: { ...metrics.stagesMs, [stage]: value } };
}

/** Record the checker outcome: passed / failed / regenerated / still failing. */
export function recordValidationSummary(
  metrics: ChapterRunMetrics,
  report: { passed: number; regenerated: number; flagged: number; total: number },
): ChapterRunMetrics {
  return {
    ...metrics,
    validation: {
      passed: report.passed,
      regenerated: report.regenerated,
      failed: report.regenerated + report.flagged,
      stillFailing: report.flagged,
      total: report.total,
    },
  };
}

export function finishChapterRunMetrics(metrics: ChapterRunMetrics, finishedAt: string): ChapterRunMetrics {
  return { ...metrics, finishedAt };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Structural guard for metrics restored from a saved workspace. */
export function isChapterRunMetrics(value: unknown): value is ChapterRunMetrics {
  if (!isRecord(value) || !isRecord(value.stagesMs)) return false;
  if (typeof value.llmCalls !== "number" || !Number.isFinite(value.llmCalls)) return false;
  for (const stage of ["tree", "traps", "writing", "validation", "regeneration"] as const) {
    const stageMs = value.stagesMs[stage];
    if (stageMs !== null && numberOrNull(stageMs) === null) return false;
  }
  for (const field of ["promptTokens", "completionTokens", "totalTokens", "cost"] as const) {
    if (value[field] !== null && numberOrNull(value[field]) === null) return false;
  }
  if (value.validation !== null && value.validation !== undefined && !isRecord(value.validation)) return false;
  return true;
}
