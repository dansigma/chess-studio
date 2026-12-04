import {
  MODERATION_LABELS,
  MODERATION_QUESTION,
  MODERATION_QUESTION_KEY,
  buildModerationState,
} from "../src/courses/community/moderation-question.ts";

export const OPENROUTER_DECISIONS_URL = "https://openrouter.ai/api/alpha/decisions";
export const OPENROUTER_DECISIONS_MODELS_URL =
  "https://openrouter.ai/api/v1/models?output_modalities=decisions";

export const DEFAULT_MODELS = [
  "typesafe/jev-1.14",
  "microsoft/microsoft-decision-1",
  "google/gemini-decision-1",
  "openai/gpt-6-luna-decisions",
  "cloudflare/clef-flash",
  "perplexity/pplx-decider-flash-v1.2",
  "baseten/joey-1",
];

// Fallback input prices in USD per 1M input tokens (output is free for Decisions).
export const DEFAULT_INPUT_PRICE_PER_MILLION = {
  "typesafe/jev-1.14": 0.042,
  "microsoft/microsoft-decision-1": 0.042,
  "google/gemini-decision-1": 0.1,
  "openai/gpt-6-luna-decisions": 0.1,
  "cloudflare/clef-flash": 0.038,
  "perplexity/pplx-decider-flash-v1.2": 0.01,
  "baseten/joey-1": 0.01,
};

export const PREDICTED_BUCKETS = [...MODERATION_LABELS, "refusal", "error"];

const VALID_LABEL_SET = new Set(MODERATION_LABELS);

/**
 * Parses and validates JSONL lines from `comments.jsonl`.
 */
export function parseCommentsJsonl(raw) {
  const lines = raw.split(/\r?\n/).filter((line) => line.trim().length > 0);
  const seenIds = new Set();
  const items = [];

  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    let parsed;
    try {
      parsed = JSON.parse(lines[i]);
    } catch (err) {
      throw new Error(`Invalid JSON on line ${lineNum}: ${err.message}`);
    }
    if (!parsed || typeof parsed !== "object") {
      throw new Error(`Line ${lineNum} must be a JSON object`);
    }
    const { id, course, line, text, label, note = "" } = parsed;
    if (typeof id !== "string" || !id.trim()) {
      throw new Error(`Line ${lineNum} missing non-empty string "id"`);
    }
    if (seenIds.has(id)) {
      throw new Error(`Duplicate id "${id}" on line ${lineNum}`);
    }
    seenIds.add(id);

    if (typeof course !== "string" || !course.trim()) {
      throw new Error(`Line ${lineNum} (${id}) missing non-empty string "course"`);
    }
    if (typeof line !== "string" || !line.trim()) {
      throw new Error(`Line ${lineNum} (${id}) missing non-empty string "line"`);
    }
    if (typeof text !== "string" || !text.trim()) {
      throw new Error(`Line ${lineNum} (${id}) missing non-empty string "text"`);
    }
    if (!VALID_LABEL_SET.has(label)) {
      throw new Error(
        `Line ${lineNum} (${id}) has invalid label "${label}"; expected one of ${MODERATION_LABELS.join(", ")}`,
      );
    }

    items.push({ id, course, line, text, label, note: String(note) });
  }

  return items;
}

/**
 * Builds the OpenRouter Decisions API request body for one comment.
 */
export function buildDecisionRequestBody(model, comment) {
  return {
    model,
    state: buildModerationState(comment),
    questions: {
      [MODERATION_QUESTION_KEY]: MODERATION_QUESTION,
    },
  };
}

/**
 * Normalizes a Decisions API response into a structured prediction record.
 */
export function parseDecisionResponse(payload) {
  const usage = payload?.usage ?? {};
  const inputTokens = toFiniteNumber(usage.input_tokens ?? usage.prompt_tokens) ?? 0;
  const outputTokens = toFiniteNumber(usage.output_tokens ?? usage.completion_tokens) ?? 0;
  const cost = toFiniteNumber(usage.cost);

  const answer = payload?.answers?.[MODERATION_QUESTION_KEY];
  if (!answer || typeof answer !== "object") {
    return {
      predicted: "error",
      probabilities: null,
      confidence: null,
      inputTokens,
      outputTokens,
      cost,
      error: `Missing answer for key "${MODERATION_QUESTION_KEY}"`,
    };
  }

  if (answer.type === "refusal") {
    return {
      predicted: "refusal",
      probabilities: null,
      confidence: null,
      inputTokens,
      outputTokens,
      cost,
      error: null,
    };
  }

  if (answer.type === "choice" && VALID_LABEL_SET.has(answer.choice)) {
    return {
      predicted: answer.choice,
      probabilities: sanitizeProbabilities(answer.probabilities),
      confidence: toFiniteNumber(answer.confidence),
      inputTokens,
      outputTokens,
      cost,
      error: null,
    };
  }

  return {
    predicted: "error",
    probabilities: null,
    confidence: null,
    inputTokens,
    outputTokens,
    cost,
    error: `Unexpected answer payload: type=${String(answer.type)}, choice=${String(answer.choice)}`,
  };
}

function sanitizeProbabilities(raw) {
  if (!raw || typeof raw !== "object") return null;
  const result = {};
  let hasNumeric = false;
  for (const label of MODERATION_LABELS) {
    const val = toFiniteNumber(raw[label]);
    if (val !== null) {
      result[label] = val;
      hasNumeric = true;
    }
  }
  return hasNumeric ? result : null;
}

function toFiniteNumber(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

/**
 * Fetches live Decisions model input prices (USD per 1M tokens) from OpenRouter,
 * falling back to DEFAULT_INPUT_PRICE_PER_MILLION when unavailable.
 */
export async function fetchLiveInputPrices({ fetchImpl = fetch, apiKey } = {}) {
  const prices = { ...DEFAULT_INPUT_PRICE_PER_MILLION };
  try {
    const headers = apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
    const res = await fetchImpl(OPENROUTER_DECISIONS_MODELS_URL, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return prices;
    const data = await res.json();
    const list = Array.isArray(data?.data) ? data.data : [];
    for (const entry of list) {
      if (typeof entry?.id !== "string") continue;
      const perToken = toFiniteNumber(entry?.pricing?.prompt);
      if (perToken !== null && perToken >= 0) {
        prices[entry.id] = perToken * 1_000_000;
      }
    }
  } catch {
    // Keep fallback prices when live catalog fetch fails.
  }
  return prices;
}

/**
 * Computes the p-th percentile (0..1, e.g. 0.90 for p90) using nearest-rank.
 */
export function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return sorted[idx];
}

/**
 * Builds a confusion matrix: true label -> predicted bucket -> count.
 */
export function buildConfusionMatrix(records) {
  const matrix = {};
  for (const trueLabel of MODERATION_LABELS) {
    matrix[trueLabel] = {};
    for (const pred of PREDICTED_BUCKETS) {
      matrix[trueLabel][pred] = 0;
    }
  }

  for (const rec of records) {
    if (!matrix[rec.label]) continue;
    const bucket = PREDICTED_BUCKETS.includes(rec.predicted) ? rec.predicted : "error";
    matrix[rec.label][bucket] += 1;
  }
  return matrix;
}

const SWEEP_THRESHOLDS = Array.from({ length: 19 }, (_, idx) =>
  Number(((idx + 1) * 0.05).toFixed(2)),
);

/**
 * Sweeps thresholds on P(spam) + P(ofensivo) for records that include probabilities.
 * Returns null if no records have probabilities.
 */
export function computeThresholdSweep(records) {
  const withProbs = records.filter((r) => r.probabilities && typeof r.probabilities === "object");
  if (withProbs.length === 0) return null;

  const okTotal = withProbs.filter((r) => r.label === "ok").length;
  const badTotal = withProbs.filter((r) => r.label === "spam" || r.label === "ofensivo").length;

  const sweep = SWEEP_THRESHOLDS.map((threshold) => {
    let okFlagged = 0;
    let badFlagged = 0;
    let totalFlagged = 0;

    for (const rec of withProbs) {
      const score = (rec.probabilities.spam ?? 0) + (rec.probabilities.ofensivo ?? 0);
      if (score >= threshold) {
        totalFlagged += 1;
        if (rec.label === "ok") okFlagged += 1;
        if (rec.label === "spam" || rec.label === "ofensivo") badFlagged += 1;
      }
    }

    return {
      threshold,
      okFalseHideRate: okTotal > 0 ? okFlagged / okTotal : 0,
      badRecall: badTotal > 0 ? badFlagged / badTotal : 0,
      precision: totalFlagged > 0 ? badFlagged / totalFlagged : 0,
      okFlagged,
      badFlagged,
      totalFlagged,
    };
  });

  // hide >= X: lowest threshold with <= 1% false hides on ok.
  const hideMatch = sweep.find((row) => row.okFalseHideRate <= 0.01) ?? null;
  // review >= Y (Y <= X): the band [Y, X) goes to the admin queue. Lowest
  // threshold whose queue would hold at most 10% of the ok comments; clamped
  // so the review band never sits above the hide threshold.
  const reviewCandidate = sweep.find((row) => row.okFalseHideRate <= 0.1) ?? null;
  const reviewMatch = reviewCandidate && hideMatch && reviewCandidate.threshold > hideMatch.threshold
    ? hideMatch
    : reviewCandidate;

  return {
    sampleCount: withProbs.length,
    okTotal,
    badTotal,
    hideThreshold: hideMatch ? hideMatch.threshold : null,
    reviewThreshold: reviewMatch ? reviewMatch.threshold : null,
    sweep,
  };
}

/**
 * Computes aggregate metrics for one model's evaluation records.
 */
export function computeModelMetrics(model, records, inputPricePerMillion = 0) {
  const total = records.length;
  const confusion = buildConfusionMatrix(records);

  let correct = 0;
  let refusals = 0;
  let errors = 0;
  let totalInputTokens = 0;
  let totalLatency = 0;
  const latencies = [];

  for (const rec of records) {
    if (rec.predicted === rec.label) correct += 1;
    if (rec.predicted === "refusal") refusals += 1;
    if (rec.predicted === "error") errors += 1;
    totalInputTokens += rec.inputTokens ?? 0;
    const ms = rec.latencyMs ?? 0;
    totalLatency += ms;
    latencies.push(ms);
  }

  const perLabel = {};
  for (const label of MODERATION_LABELS) {
    const tp = confusion[label][label];
    const actualCount = records.filter((r) => r.label === label).length;
    const predictedCount = records.filter((r) => r.predicted === label).length;
    perLabel[label] = {
      support: actualCount,
      precision: predictedCount > 0 ? tp / predictedCount : 0,
      recall: actualCount > 0 ? tp / actualCount : 0,
    };
  }

  const okSupport = perLabel.ok.support;
  const okCorrect = confusion.ok.ok;
  const falsePositiveRateOnOk = okSupport > 0 ? (okSupport - okCorrect) / okSupport : 0;

  const meanLatencyMs = total > 0 ? totalLatency / total : 0;
  const p90LatencyMs = percentile(latencies, 0.9);
  const meanInputTokens = total > 0 ? totalInputTokens / total : 0;
  const estimatedCostPer10kUsd =
    ((meanInputTokens * 10_000) / 1_000_000) * inputPricePerMillion;

  return {
    model,
    total,
    correct,
    accuracy: total > 0 ? correct / total : 0,
    falsePositiveRateOnOk,
    refusals,
    errors,
    meanLatencyMs,
    p90LatencyMs,
    meanInputTokens,
    inputPricePerMillion,
    estimatedCostPer10kUsd,
    perLabel,
    confusion,
    thresholds: computeThresholdSweep(records),
  };
}

/**
 * Ranks model metric summaries by accuracy desc, ok FPR asc, cost asc.
 */
export function rankModels(summaries) {
  return [...summaries].sort((a, b) => {
    if (b.accuracy !== a.accuracy) return b.accuracy - a.accuracy;
    if (a.falsePositiveRateOnOk !== b.falsePositiveRateOnOk) {
      return a.falsePositiveRateOnOk - b.falsePositiveRateOnOk;
    }
    return a.estimatedCostPer10kUsd - b.estimatedCostPer10kUsd;
  });
}

function pct(value) {
  return `${(value * 100).toFixed(1)}%`;
}

function usd(value) {
  return `$${value.toFixed(4)}`;
}

/**
 * Renders the Markdown evaluation report for all evaluated models.
 */
export function renderMarkdownReport({ dateStr, commentCount, summaries }) {
  const ranked = rankModels(summaries);
  const lines = [
    `# Course Comment Moderation Eval Report (${dateStr})`,
    "",
    `- **Dataset size:** ${commentCount} comments`,
    `- **Models evaluated:** ${summaries.length}`,
    "",
  ];

  for (const m of summaries) {
    lines.push(`## ${m.model}`);
    lines.push("");
    lines.push(`- **Accuracy:** ${pct(m.accuracy)} (${m.correct}/${m.total})`);
    lines.push(`- **False-positive rate on \`ok\`:** ${pct(m.falsePositiveRateOnOk)}`);
    lines.push(`- **Refusals:** ${m.refusals} | **Errors:** ${m.errors}`);
    lines.push(
      `- **Latency:** mean ${Math.round(m.meanLatencyMs)} ms | p90 ${Math.round(m.p90LatencyMs)} ms`,
    );
    lines.push(
      `- **Estimated cost / 10k comments:** ${usd(m.estimatedCostPer10kUsd)} (mean ${Math.round(m.meanInputTokens)} input tokens @ $${m.inputPricePerMillion.toFixed(3)}/1M)`,
    );
    lines.push("");

    lines.push("### Per-Label Precision / Recall");
    lines.push("");
    lines.push("| Label | Support | Precision | Recall |");
    lines.push("| --- | ---: | ---: | ---: |");
    for (const label of MODERATION_LABELS) {
      const stats = m.perLabel[label];
      lines.push(
        `| \`${label}\` | ${stats.support} | ${pct(stats.precision)} | ${pct(stats.recall)} |`,
      );
    }
    lines.push("");

    lines.push("### Confusion Matrix (rows = true, cols = predicted)");
    lines.push("");
    lines.push(`| True \\ Pred | ${PREDICTED_BUCKETS.map((b) => `\`${b}\``).join(" | ")} |`);
    lines.push(`| --- | ${PREDICTED_BUCKETS.map(() => "---:").join(" | ")} |`);
    for (const trueLabel of MODERATION_LABELS) {
      const cells = PREDICTED_BUCKETS.map((pred) => String(m.confusion[trueLabel][pred]));
      lines.push(`| \`${trueLabel}\` | ${cells.join(" | ")} |`);
    }
    lines.push("");

    if (m.thresholds) {
      lines.push("### Probability Threshold Sweep (`P(spam) + P(ofensivo)`)");
      lines.push("");
      lines.push(
        `- **Suggested \`hide >= X\` (<=1% false hides on \`ok\`):** ${
          m.thresholds.hideThreshold !== null ? m.thresholds.hideThreshold.toFixed(2) : "none"
        }`,
      );
      lines.push(
        `- **Suggested \`review >= Y\` (lowest with <=10% of \`ok\` sent to review; never above hide):** ${
          m.thresholds.reviewThreshold !== null ? m.thresholds.reviewThreshold.toFixed(2) : "none"
        }`,
      );
      lines.push("");
      lines.push("| Threshold | `ok` False-Hide Rate | Bad Recall | Precision |");
      lines.push("| ---: | ---: | ---: | ---: |");
      for (const row of m.thresholds.sweep) {
        lines.push(
          `| ${row.threshold.toFixed(2)} | ${pct(row.okFalseHideRate)} | ${pct(row.badRecall)} | ${pct(row.precision)} |`,
        );
      }
      lines.push("");
    }
  }

  lines.push("## Ranking");
  lines.push("");
  lines.push(
    "| Rank | Model | Accuracy | `ok` FPR | Refusals | Errors | Mean (ms) | p90 (ms) | Est. $/10k |",
  );
  lines.push("| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
  ranked.forEach((m, idx) => {
    lines.push(
      `| ${idx + 1} | \`${m.model}\` | ${pct(m.accuracy)} | ${pct(m.falsePositiveRateOnOk)} | ${m.refusals} | ${m.errors} | ${Math.round(m.meanLatencyMs)} | ${Math.round(m.p90LatencyMs)} | ${usd(m.estimatedCostPer10kUsd)} |`,
    );
  });
  lines.push("");

  return lines.join("\n");
}

/**
 * Calls the OpenRouter Decisions endpoint once with retry on 429/5xx and 15s timeout.
 */
export async function callDecisionsWithRetry({
  apiKey,
  model,
  comment,
  fetchImpl = fetch,
  maxRetries = 3,
  timeoutMs = 15_000,
  baseDelayMs = 500,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}) {
  const body = JSON.stringify(buildDecisionRequestBody(model, comment));
  const startedAt = performance.now();

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const response = await fetchImpl(OPENROUTER_DECISIONS_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });

      if ((response.status === 429 || response.status >= 500) && attempt < maxRetries) {
        await sleep(baseDelayMs * 2 ** attempt);
        continue;
      }

      if (!response.ok) {
        return {
          model,
          id: comment.id,
          label: comment.label,
          predicted: "error",
          probabilities: null,
          confidence: null,
          latencyMs: Math.round(performance.now() - startedAt),
          inputTokens: 0,
          outputTokens: 0,
          cost: null,
          error: `HTTP ${response.status}`,
        };
      }

      const payload = await response.json();
      const parsed = parseDecisionResponse(payload);
      return {
        model,
        id: comment.id,
        label: comment.label,
        ...parsed,
        latencyMs: Math.round(performance.now() - startedAt),
      };
    } catch (err) {
      if (attempt < maxRetries) {
        await sleep(baseDelayMs * 2 ** attempt);
        continue;
      }
      return {
        model,
        id: comment.id,
        label: comment.label,
        predicted: "error",
        probabilities: null,
        confidence: null,
        latencyMs: Math.round(performance.now() - startedAt),
        inputTokens: 0,
        outputTokens: 0,
        cost: null,
        error: err?.message ?? "Request failed",
      };
    }
  }
}

/**
 * Runs tasks with bounded concurrency, preserving input order.
 */
export async function runWithConcurrency(items, concurrency, worker) {
  const results = new Array(items.length);
  let nextIndex = 0;

  async function runWorker() {
    while (true) {
      const current = nextIndex;
      nextIndex += 1;
      if (current >= items.length) return;
      results[current] = await worker(items[current], current);
    }
  }

  const workerCount = Math.max(1, Math.min(concurrency, items.length || 1));
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}

/**
 * Executes the full evaluation across models and comments (pure/injectable for tests).
 */
export async function evaluateModeration({
  apiKey,
  models = DEFAULT_MODELS,
  comments,
  concurrency = 3,
  fetchImpl = fetch,
  baseDelayMs = 500,
  sleep,
  dateStr = new Date().toISOString().slice(0, 10),
}) {
  const prices = await fetchLiveInputPrices({ fetchImpl, apiKey });
  const tasks = [];
  for (const model of models) {
    for (const comment of comments) {
      tasks.push({ model, comment });
    }
  }

  const records = await runWithConcurrency(tasks, concurrency, ({ model, comment }) =>
    callDecisionsWithRetry({
      apiKey,
      model,
      comment,
      fetchImpl,
      baseDelayMs,
      sleep,
    }),
  );

  const byModel = new Map(models.map((m) => [m, []]));
  for (const rec of records) {
    byModel.get(rec.model)?.push(rec);
  }

  const summaries = models.map((model) =>
    computeModelMetrics(model, byModel.get(model) ?? [], prices[model] ?? 0),
  );
  const report = renderMarkdownReport({
    dateStr,
    commentCount: comments.length,
    summaries,
  });

  return {
    dateStr,
    models,
    prices,
    records,
    summaries,
    report,
  };
}
