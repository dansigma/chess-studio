// SIG-1670 (epic SIG-1666, step 4/7): server-side orchestrator that calls the
// LLM to write AI chapter comments (single call for small chapters, trunk +
// parallel branches for larger chapters, single-part retry, and checker-driven
// batch regeneration) with strict JSON output validation.
import "server-only";

import {
  completeChat,
  DEFAULT_COMPLETE_CHAT_TIMEOUT_MS,
  parseRequestOptions,
  type ProviderConfig,
  type ProviderUsage,
} from "@/src/lib/ask-master/provider";
import type { ChatMessage } from "@/src/lib/ask-master/prompt";
import {
  splitChapterPack,
  type ChapterPack,
  type ChapterPackContext,
  type ChapterPackPart,
} from "./chapter-pack";
import {
  buildChapterCommentsMessages,
  buildPartCommentsMessages,
  buildRegenerateCommentsMessages,
  type RegenerationTarget,
} from "./comments-prompt";
import {
  selectStyleExamplesForPart,
  type CourseCommentExample,
  type PromptStyleExample,
  type SelectStyleExamplesInput,
} from "./style-examples";
import { aggregateLlmCalls, type LlmUsageTotals } from "./run-metrics";

export type { LlmUsageTotals } from "./run-metrics";

/**
 * Per-model price, in the provider's billing currency per 1,000 tokens,
 * used only when the provider does not report a cost itself. Configured via
 * the `COURSE_CHAPTER_MODEL_PRICES` env var (JSON object keyed by model id,
 * e.g. `{"chapter-model":{"promptPer1K":0.5,"completionPer1K":1.5}}`) or
 * passed directly in `WriterCallOptions.modelPrices` (tests).
 */
export type ChapterModelPrice = { promptPer1K: number; completionPer1K: number };

export function parseChapterModelPrices(
  env: Record<string, string | undefined> = process.env,
): Record<string, ChapterModelPrice> {
  const raw = env.COURSE_CHAPTER_MODEL_PRICES?.trim();
  if (!raw) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    console.error("ai-chapter: COURSE_CHAPTER_MODEL_PRICES is not valid JSON; ignored");
    return {};
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    console.error("ai-chapter: COURSE_CHAPTER_MODEL_PRICES must be a JSON object; ignored");
    return {};
  }
  const prices: Record<string, ChapterModelPrice> = {};
  for (const [model, value] of Object.entries(parsed)) {
    if (typeof value !== "object" || value === null) continue;
    const { promptPer1K, completionPer1K } = value as Record<string, unknown>;
    if (
      typeof promptPer1K === "number" && Number.isFinite(promptPer1K) && promptPer1K >= 0 &&
      typeof completionPer1K === "number" && Number.isFinite(completionPer1K) && completionPer1K >= 0
    ) {
      prices[model] = { promptPer1K, completionPer1K };
    }
  }
  return prices;
}

/**
 * Cost of one LLM call: the provider-reported cost when present, otherwise
 * tokens × the configured per-model price. Null when neither is known —
 * never estimated.
 */
export function computeChapterCallCost(
  model: string,
  usage: ProviderUsage,
  prices: Readonly<Record<string, ChapterModelPrice>>,
): number | null {
  if (usage.cost !== null) return usage.cost;
  const price = prices[model];
  if (!price || usage.promptTokens === null || usage.completionTokens === null) return null;
  return (usage.promptTokens / 1000) * price.promptPer1K + (usage.completionTokens / 1000) * price.completionPer1K;
}

function withComputedCost(model: string, usage: ProviderUsage | null, prices: Readonly<Record<string, ChapterModelPrice>>): LlmUsageTotals | null {
  if (!usage) return null;
  return { ...usage, cost: computeChapterCallCost(model, usage, prices) };
}

/** Aggregate usage totals over parts; parts never attempted carry no `usage` field. */
function aggregatePartUsage(parts: readonly ChapterCommentPartResult[]): LlmUsageTotals | null {
  return aggregateLlmCalls(parts.map((part) => part.usage));
}

/** Chapters with at most this many nodes are written in a single LLM call. */
export const SINGLE_CALL_NODE_THRESHOLD = 60;
/** Default part budget, as a multiple of the pack's own budget (see `writeChapterComments`). */
const PART_BUDGET_HEADROOM = 2;

export const JSON_RESPONSE_FORMAT = { type: "json_object" } as const;

export type ChapterCommentErrorCode =
  | "upstream_http"
  | "upstream_network"
  | "upstream_timeout"
  | "upstream_invalid"
  | "upstream_empty"
  | "invalid_json"
  | "missing_nodes"
  | "unknown_nodes"
  | "invalid_comment"
  | "trunk_failed";

export type ChapterCommentError = {
  code: ChapterCommentErrorCode;
  message: string;
  status?: number;
  details?: {
    missingIds?: string[];
    unknownIds?: string[];
    invalidIds?: string[];
  };
};

export type ChapterCommentPartKind = "full" | "trunk" | "branch" | "regenerate";

export type ChapterCommentPartResult =
  | {
      partId: string;
      kind: ChapterCommentPartKind;
      branchLabel?: string;
      nodeIds: string[];
      /** Texts of the style examples sent in this part call (omitted when none were used). */
      styleExamples?: string[];
      /** Provider usage for this call (tokens + cost); null when the provider reported none. */
      usage: LlmUsageTotals | null;
      status: "ok";
      comments: Record<string, string>;
    }
  | {
      partId: string;
      kind: ChapterCommentPartKind;
      branchLabel?: string;
      nodeIds: string[];
      styleExamples?: string[];
      /** Provider usage for this call; present (possibly null) only when a call was attempted. */
      usage?: LlmUsageTotals | null;
      status: "error";
      error: ChapterCommentError;
    };

export type WriteChapterCommentsResult = {
  ok: boolean;
  mode: "chapter";
  strategy: "single" | "split";
  model: string;
  comments: Record<string, string>;
  parts: ChapterCommentPartResult[];
  /** Totals over attempted calls; null when no call was attempted or any call reported no usage. */
  usage: LlmUsageTotals | null;
};

export type WritePartCommentsResult = {
  ok: boolean;
  mode: "part";
  model: string;
  comments: Record<string, string>;
  part: ChapterCommentPartResult;
  usage: LlmUsageTotals | null;
};

export type RegenerateCommentsResult = {
  ok: boolean;
  mode: "regenerate";
  model: string;
  comments: Record<string, string>;
  part: ChapterCommentPartResult;
  usage: LlmUsageTotals | null;
};

/**
 * Resolve the LLM provider config for AI chapter comment generation.
 * Supports optional `COURSE_CHAPTER_*` overrides (e.g. a stronger model) and
 * falls back to `ASK_MASTER_*` when unset.
 */
export function courseChapterProviderConfig(
  env: Record<string, string | undefined> = process.env,
): ProviderConfig | null {
  const baseUrl = env.COURSE_CHAPTER_BASE_URL?.trim() || env.ASK_MASTER_BASE_URL?.trim();
  const apiKey = env.COURSE_CHAPTER_API_KEY?.trim() || env.ASK_MASTER_API_KEY?.trim();
  const explicitModel = env.COURSE_CHAPTER_MODEL?.trim();
  const model = explicitModel || env.ASK_MASTER_MODEL?.trim();
  const hasExplicitOptions = env.COURSE_CHAPTER_REQUEST_OPTIONS !== undefined;
  const rawOptions = hasExplicitOptions
    ? env.COURSE_CHAPTER_REQUEST_OPTIONS
    : explicitModel
      ? undefined
      : env.ASK_MASTER_REQUEST_OPTIONS;
  const options = parseRequestOptions(
    rawOptions,
    hasExplicitOptions ? "COURSE_CHAPTER_REQUEST_OPTIONS" : "ASK_MASTER_REQUEST_OPTIONS",
  );
  return baseUrl && apiKey && model
    ? { baseUrl, apiKey, model, ...(options ? { options } : {}) }
    : null;
}

function stripOuterJsonFence(raw: string): string {
  const trimmed = raw.trim();
  const match = /^```(?:json)?\s*\r?\n?([\s\S]*?)\r?\n?```$/i.exec(trimmed);
  return match ? match[1].trim() : trimmed;
}

export type ValidateCommentsResult =
  | { ok: true; comments: Record<string, string> }
  | { ok: false; error: ChapterCommentError };

/**
 * Strictly validate an LLM JSON response against the exact set of expected
 * node IDs. Returns either all comments (trimmed, non-empty strings) or a
 * structured error with no partial comments.
 */
export function validateCommentsOutput(
  rawContent: string,
  expectedIds: readonly string[],
): ValidateCommentsResult {
  const cleaned = stripOuterJsonFence(rawContent);
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    return {
      ok: false,
      error: {
        code: "invalid_json",
        message: "Model output is not valid JSON",
      },
    };
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return {
      ok: false,
      error: {
        code: "invalid_json",
        message: "Model output must be a JSON object mapping nodeId to comment",
      },
    };
  }

  const record = parsed as Record<string, unknown>;
  const expectedSet = new Set(expectedIds);
  const missingIds: string[] = [];
  const unknownIds: string[] = [];
  const invalidIds: string[] = [];

  for (const key of Object.keys(record)) {
    if (!expectedSet.has(key)) {
      unknownIds.push(key);
    }
  }

  const comments: Record<string, string> = {};
  for (const id of expectedIds) {
    if (!Object.prototype.hasOwnProperty.call(record, id)) {
      missingIds.push(id);
      continue;
    }
    const value = record[id];
    if (typeof value !== "string" || value.trim().length === 0) {
      invalidIds.push(id);
      continue;
    }
    comments[id] = value.trim();
  }

  if (missingIds.length > 0) {
    return {
      ok: false,
      error: {
        code: "missing_nodes",
        message: `Model output is missing ${missingIds.length} requested node(s)`,
        details: {
          missingIds,
          ...(unknownIds.length > 0 ? { unknownIds } : {}),
          ...(invalidIds.length > 0 ? { invalidIds } : {}),
        },
      },
    };
  }

  if (unknownIds.length > 0) {
    return {
      ok: false,
      error: {
        code: "unknown_nodes",
        message: `Model output contains ${unknownIds.length} unexpected node id(s)`,
        details: {
          unknownIds,
          ...(invalidIds.length > 0 ? { invalidIds } : {}),
        },
      },
    };
  }

  if (invalidIds.length > 0) {
    return {
      ok: false,
      error: {
        code: "invalid_comment",
        message: `Model output has empty or non-string comments for ${invalidIds.length} node(s)`,
        details: { invalidIds },
      },
    };
  }

  return { ok: true, comments };
}

export type WriterCallOptions = {
  config: ProviderConfig;
  signal?: AbortSignal;
  timeoutMs?: number;
  fetchProvider?: typeof fetch;
  /** Optional pool of author style examples; 3–5 are selected deterministically per part. */
  styleExamples?: readonly CourseCommentExample[];
  /** Include the author style guide in the system prompt (default true). */
  includeStyleGuide?: boolean;
  /** Provider session shared by every call for one chapter (see `chapterSessionId`). */
  sessionId?: string;
  /** Per-model prices for cost computation (defaults to `COURSE_CHAPTER_MODEL_PRICES`). */
  modelPrices?: Readonly<Record<string, ChapterModelPrice>>;
};

function fnv1a32(input: string, seed: number): number {
  let hash = seed >>> 0;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

/**
 * Stable provider session id for one chapter (language, side, root line), so
 * the trunk, branch and regeneration calls of a chapter share the provider's
 * session and prompt cache. Holds no user data.
 */
export function chapterSessionId(
  context: Pick<ChapterPackContext, "language" | "side" | "rootLine">,
): string {
  const key = `${context.language}|${context.side}|${context.rootLine}`;
  const hex = (n: number) => n.toString(16).padStart(8, "0");
  return `ai-chapter-${hex(fnv1a32(key, 0x811c9dc5))}${hex(fnv1a32(key, 0x050c5d1f))}`;
}

function partStyleMeta(selected: readonly PromptStyleExample[]): { styleExamples?: string[] } {
  return selected.length > 0 ? { styleExamples: selected.map((ex) => ex.text) } : {};
}

async function runPartCall(
  partMeta: {
    partId: string;
    kind: ChapterCommentPartKind;
    branchLabel?: string;
    nodeIds: string[];
    styleExamples?: string[];
  },
  messages: ChatMessage[],
  options: WriterCallOptions,
): Promise<ChapterCommentPartResult> {
  const completion = await completeChat(
    options.config,
    {
      messages,
      signal: options.signal,
      responseFormat: JSON_RESPONSE_FORMAT,
      timeoutMs: options.timeoutMs ?? DEFAULT_COMPLETE_CHAT_TIMEOUT_MS,
      userAgent: "xadrez-digital-ai-chapter/1.0",
      ...(options.sessionId ? { sessionId: options.sessionId } : {}),
    },
    options.fetchProvider ?? fetch,
  );

  const prices = options.modelPrices ?? parseChapterModelPrices();

  if (!completion.ok) {
    return {
      ...partMeta,
      usage: null,
      status: "error",
      error: {
        code: completion.code,
        message: completion.message,
        ...(completion.status !== undefined ? { status: completion.status } : {}),
      },
    };
  }

  const usage = withComputedCost(options.config.model, completion.usage, prices);
  const validated = validateCommentsOutput(completion.content, partMeta.nodeIds);
  if (!validated.ok) {
    return {
      ...partMeta,
      usage,
      status: "error",
      error: validated.error,
    };
  }

  return {
    ...partMeta,
    usage,
    status: "ok",
    comments: validated.comments,
  };
}

export type WriteChapterCommentsOptions = WriterCallOptions & {
  singleCallThreshold?: number;
  maxPartBytes?: number;
  maxParts?: number;
};

/** Per-part style example selection shared by every write and regenerate flow. */
function selectPartExamples(
  examples: WriterCallOptions["styleExamples"],
  partId: string,
  context: SelectStyleExamplesInput["context"],
  nodes: SelectStyleExamplesInput["nodes"],
): PromptStyleExample[] {
  return examples?.length
    ? selectStyleExamplesForPart({ partId, context, nodes, examples })
    : [];
}

/**
 * Write comments for a full `ChapterPack`:
 * - `pack.nodes.length <= singleCallThreshold` (default 60): one LLM call.
 * - Larger chapters: splits into `trunk` + `branches` via `splitChapterPack`,
 *   writes `trunk` first, then runs all `branches` in parallel with each
 *   branch carrying `trunkSummary` and the trunk's comments. One failing branch
 *   does not fail the others.
 */
export async function writeChapterComments(
  pack: ChapterPack,
  options: WriteChapterCommentsOptions,
): Promise<WriteChapterCommentsResult> {
  const threshold = options.singleCallThreshold ?? SINGLE_CALL_NODE_THRESHOLD;

  if (pack.nodes.length <= threshold) {
    const nodeIds = pack.nodes.map((n) => n.id);
    const selectedExamples = selectPartExamples(options.styleExamples, "full", pack.context, pack.nodes);
    const messages = buildChapterCommentsMessages({
      kind: "full",
      context: pack.context,
      nodes: pack.nodes,
      styleExamples: selectedExamples,
      includeStyleGuide: options.includeStyleGuide,
    });
    const partResult = await runPartCall(
      { partId: "full", kind: "full", nodeIds, ...partStyleMeta(selectedExamples) },
      messages,
      options,
    );
    return {
      ok: partResult.status === "ok",
      mode: "chapter",
      strategy: "single",
      model: options.config.model,
      comments: partResult.status === "ok" ? partResult.comments : {},
      parts: [partResult],
      usage: aggregatePartUsage([partResult]),
    };
  }

  // The pack already fits its budget; a part adds only the context and the
  // trunk summary. Give parts headroom (unless the caller sets a budget) so
  // the split never trims a node, which would leave it without a comment.
  const split = splitChapterPack(pack, {
    maxPartBytes: options.maxPartBytes ?? pack.meta.budget.maxBytes * PART_BUDGET_HEADROOM,
    ...(options.maxParts !== undefined ? { maxParts: options.maxParts } : {}),
  });

  const trunkExamples = selectPartExamples(options.styleExamples, split.trunk.partId, split.trunk.context, split.trunk.nodes);
  const trunkMessages = buildPartCommentsMessages(split.trunk, undefined, {
    styleExamples: trunkExamples,
    includeStyleGuide: options.includeStyleGuide,
  });
  const trunkResult = await runPartCall(
    {
      partId: split.trunk.partId,
      kind: "trunk",
      nodeIds: split.trunk.nodes.map((n) => n.id),
      ...partStyleMeta(trunkExamples),
    },
    trunkMessages,
    options,
  );

  if (trunkResult.status === "error") {
    const skippedBranches: ChapterCommentPartResult[] = split.branches.map((branch) => ({
      partId: branch.partId,
      kind: "branch",
      ...(branch.branchLabel ? { branchLabel: branch.branchLabel } : {}),
      nodeIds: branch.nodes.map((n) => n.id),
      status: "error",
      error: {
        code: "trunk_failed",
        message: "Skipped because the trunk part failed; retry the trunk first.",
      },
    }));
    return {
      ok: false,
      mode: "chapter",
      strategy: "split",
      model: options.config.model,
      comments: {},
      parts: [trunkResult, ...skippedBranches],
      usage: aggregatePartUsage([trunkResult, ...skippedBranches]),
    };
  }

  const branchResults = await Promise.all(
    split.branches.map((branch) => {
      const branchExamples = selectPartExamples(options.styleExamples, branch.partId, branch.context, branch.nodes);
      const messages = buildPartCommentsMessages(branch, trunkResult.comments, {
        styleExamples: branchExamples,
        includeStyleGuide: options.includeStyleGuide,
      });
      return runPartCall(
        {
          partId: branch.partId,
          kind: "branch",
          ...(branch.branchLabel ? { branchLabel: branch.branchLabel } : {}),
          nodeIds: branch.nodes.map((n) => n.id),
          ...partStyleMeta(branchExamples),
        },
        messages,
        options,
      );
    }),
  );

  const parts: ChapterCommentPartResult[] = [trunkResult, ...branchResults];
  const comments: Record<string, string> = { ...trunkResult.comments };
  for (const branchResult of branchResults) {
    if (branchResult.status === "ok") {
      Object.assign(comments, branchResult.comments);
    }
  }

  return {
    ok: parts.every((p) => p.status === "ok"),
    mode: "chapter",
    strategy: "split",
    model: options.config.model,
    comments,
    parts,
    usage: aggregatePartUsage(parts),
  };
}

/**
 * Write comments for a single `ChapterPackPart` (trunk or branch), enabling
 * client-driven part-by-part execution or targeted retries of failed parts.
 */
export async function writePartComments(
  part: ChapterPackPart,
  options: WriterCallOptions & { trunkComments?: Readonly<Record<string, string>> },
): Promise<WritePartCommentsResult> {
  const selectedExamples = selectPartExamples(options.styleExamples, part.partId, part.context, part.nodes);
  const messages = buildPartCommentsMessages(part, options.trunkComments, {
    styleExamples: selectedExamples,
    includeStyleGuide: options.includeStyleGuide,
  });
  const partResult = await runPartCall(
    {
      partId: part.partId,
      kind: part.kind,
      ...(part.branchLabel ? { branchLabel: part.branchLabel } : {}),
      nodeIds: part.nodes.map((n) => n.id),
      ...partStyleMeta(selectedExamples),
    },
    messages,
    options,
  );

  return {
    ok: partResult.status === "ok",
    mode: "part",
    model: options.config.model,
    comments: partResult.status === "ok" ? partResult.comments : {},
    part: partResult,
    usage: aggregatePartUsage([partResult]),
  };
}

/**
 * Batch-regenerate comments for a specific list of nodes flagged by the step
 * 5/7 checker. Sends all targets in a single LLM call with neighbouring
 * comments as context and returns ONLY the requested target node IDs.
 */
export async function regenerateNodeComments(
  input: {
    pack: ChapterPack;
    targets: readonly RegenerationTarget[];
    existingComments?: Readonly<Record<string, string>>;
  },
  options: WriterCallOptions,
): Promise<RegenerateCommentsResult> {
  const targetIds = input.targets.map((t) => t.nodeId);
  const targetIdSet = new Set(targetIds);
  const targetNodes = input.pack.nodes.filter((n) => targetIdSet.has(n.id));
  const selectedExamples = selectPartExamples(options.styleExamples, "regenerate", input.pack.context, targetNodes.length > 0 ? targetNodes : input.pack.nodes);
  const messages = buildRegenerateCommentsMessages({
    ...input,
    styleExamples: selectedExamples,
    includeStyleGuide: options.includeStyleGuide,
  });
  const partResult = await runPartCall(
    {
      partId: "regenerate",
      kind: "regenerate",
      nodeIds: targetIds,
      ...partStyleMeta(selectedExamples),
    },
    messages,
    options,
  );

  return {
    ok: partResult.status === "ok",
    mode: "regenerate",
    model: options.config.model,
    comments: partResult.status === "ok" ? partResult.comments : {},
    part: partResult,
    usage: aggregatePartUsage([partResult]),
  };
}
