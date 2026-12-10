import "server-only";
import {
  DISPLAY_NAME_MODERATION_QUESTION,
  DISPLAY_NAME_MODERATION_QUESTION_KEY,
  MODERATION_QUESTION,
  MODERATION_QUESTION_KEY,
  buildDisplayNameModerationState,
  buildModerationState,
} from "./moderation-question";

export const OPENROUTER_DECISIONS_URL = "https://openrouter.ai/api/alpha/decisions";
export const OPENROUTER_PROVIDER_ROUTING = { zdr: true } as const;
export const DEFAULT_MODERATION_MODEL = "microsoft/microsoft-decision-1";
export const DEFAULT_HIDE_THRESHOLD = 0.85;
export const DEFAULT_REVIEW_THRESHOLD = 0.40;
export const DEFAULT_MODERATION_TIMEOUT_MS = 3000;

export type ModerationConfig = {
  apiKey: string;
  model: string;
  hideThreshold: number;
  reviewThreshold: number;
};

export type ModerationStatus = "approved" | "review" | "hidden";

export type ModerationOutcome = {
  status: ModerationStatus;
  label: string | null;
  score: number | null;
  model: string | null;
};

function parseThreshold(raw: string | undefined, fallback: number): number {
  if (!raw?.trim()) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 1 ? parsed : fallback;
}

/**
 * Reads comment-moderation settings from environment variables.
 * Returns null when OPENROUTER_API_KEY is absent (dev/local: moderation off).
 */
export function moderationConfig(): ModerationConfig | null {
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) return null;
  const model = process.env.COMMENT_MODERATION_MODEL?.trim() || DEFAULT_MODERATION_MODEL;
  const hideThreshold = parseThreshold(process.env.COMMENT_MODERATION_HIDE, DEFAULT_HIDE_THRESHOLD);
  const reviewThreshold = parseThreshold(process.env.COMMENT_MODERATION_REVIEW, DEFAULT_REVIEW_THRESHOLD);
  return { apiKey, model, hideThreshold, reviewThreshold };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * On a non-2xx OpenRouter response, warns when the failure is the
 * data-policy routing rejection (no zero-data-retention endpoint for the
 * configured model). Reads the body at most once, never throws, and never
 * logs user content. Other errors keep their silent fallback.
 */
async function warnIfNoZdrEndpoint(
  response: Response,
  model: string,
  fallback: "review" | "fail-open",
): Promise<void> {
  try {
    const payload: unknown = await response.json();
    if (!isRecord(payload)) return;
    const errorRecord = isRecord(payload.error) ? payload.error : null;
    const errorMetadata =
      errorRecord && isRecord(errorRecord.metadata) ? errorRecord.metadata : null;
    const topMetadata = isRecord(payload.metadata) ? payload.metadata : null;
    const step =
      errorMetadata?.failed_routing_step ?? topMetadata?.failed_routing_step;
    if (step !== "Filter by Data Policy") return;
    const outcome =
      fallback === "review"
        ? "comment sent to review"
        : "display name accepted (fail open)";
    console.warn(
      `[moderation] OpenRouter has no zero-data-retention endpoint for model ${model} (Filter by Data Policy); ${outcome}`,
    );
  } catch {
    // Non-JSON body or already-consumed body: keep the silent fallback.
  }
}

/**
 * Classifies a public course-line comment via OpenRouter Decisions before
 * publication. Never sends user identifiers. Fails open to `review` on
 * timeout, network/HTTP error, refusal, or missing probabilities.
 */
export async function moderateComment(
  text: string,
  context: { course: string; line: string },
  options?: {
    fetchImpl?: typeof fetch;
    config?: ModerationConfig | null;
    timeoutMs?: number;
  },
): Promise<ModerationOutcome> {
  const config = options?.config === undefined ? moderationConfig() : options.config;
  if (!config) {
    return { status: "approved", label: null, score: null, model: null };
  }

  const fetchImpl = options?.fetchImpl ?? fetch;
  const timeoutMs = options?.timeoutMs ?? DEFAULT_MODERATION_TIMEOUT_MS;

  try {
    const response = await fetchImpl(OPENROUTER_DECISIONS_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": "https://xadrez.digital",
        "X-Title": "Xadrez Digital",
      },
      body: JSON.stringify({
        model: config.model,
        provider: OPENROUTER_PROVIDER_ROUTING,
        state: buildModerationState({
          course: context.course,
          line: context.line,
          text,
        }),
        questions: {
          [MODERATION_QUESTION_KEY]: MODERATION_QUESTION,
        },
      }),
      signal: AbortSignal.timeout(timeoutMs),
      // Cloudflare Workers rejects `redirect: "error"` before the request leaves
      // the edge ("Invalid redirect value").
      redirect: "manual",
    });

    if (!response.ok) {
      await warnIfNoZdrEndpoint(response, config.model, "review");
      return { status: "review", label: null, score: null, model: config.model };
    }

    const payload: unknown = await response.json();
    if (!isRecord(payload)) {
      return { status: "review", label: null, score: null, model: config.model };
    }

    const responseModel =
      typeof payload.model === "string" && payload.model.trim()
        ? payload.model
        : config.model;

    const answers = isRecord(payload.answers) ? payload.answers : null;
    const answer = answers && isRecord(answers[MODERATION_QUESTION_KEY])
      ? answers[MODERATION_QUESTION_KEY]
      : null;

    if (!answer || answer.type !== "choice") {
      return { status: "review", label: null, score: null, model: responseModel };
    }

    const label = typeof answer.choice === "string" ? answer.choice : null;
    const probs = isRecord(answer.probabilities) ? answer.probabilities : null;
    if (!probs) {
      return { status: "review", label, score: null, model: responseModel };
    }

    const pSpam = typeof probs.spam === "number" && Number.isFinite(probs.spam) ? probs.spam : null;
    const pOfensivo = typeof probs.ofensivo === "number" && Number.isFinite(probs.ofensivo) ? probs.ofensivo : null;
    if (pSpam === null || pOfensivo === null) {
      return { status: "review", label, score: null, model: responseModel };
    }

    // `fora_do_assunto` never hides or reviews by itself: only spam + ofensivo count.
    const score = pSpam + pOfensivo;
    const status: ModerationStatus =
      score >= config.hideThreshold
        ? "hidden"
        : score >= config.reviewThreshold
          ? "review"
          : "approved";

    return { status, label, score, model: responseModel };
  } catch {
    return { status: "review", label: null, score: null, model: config.model };
  }
}

/**
 * Moderates a public display name via OpenRouter Decisions.
 * Refuses when P(ofensivo) + P(propaganda) >= hideThreshold.
 * Accepts (fails open) when moderation is disabled or the model errors.
 */
export async function moderateDisplayName(
  displayName: string,
  options?: {
    fetchImpl?: typeof fetch;
    config?: ModerationConfig | null;
    timeoutMs?: number;
  },
): Promise<{ ok: boolean }> {
  const config = options?.config === undefined ? moderationConfig() : options.config;
  if (!config) {
    return { ok: true };
  }

  const fetchImpl = options?.fetchImpl ?? fetch;
  const timeoutMs = options?.timeoutMs ?? DEFAULT_MODERATION_TIMEOUT_MS;

  try {
    const response = await fetchImpl(OPENROUTER_DECISIONS_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": "https://xadrez.digital",
        "X-Title": "Xadrez Digital",
      },
      body: JSON.stringify({
        model: config.model,
        provider: OPENROUTER_PROVIDER_ROUTING,
        state: buildDisplayNameModerationState(displayName),
        questions: {
          [DISPLAY_NAME_MODERATION_QUESTION_KEY]: DISPLAY_NAME_MODERATION_QUESTION,
        },
      }),
      signal: AbortSignal.timeout(timeoutMs),
      redirect: "manual",
    });

    if (!response.ok) {
      await warnIfNoZdrEndpoint(response, config.model, "fail-open");
      return { ok: true };
    }

    const payload: unknown = await response.json();
    if (!isRecord(payload)) {
      return { ok: true };
    }

    const answers = isRecord(payload.answers) ? payload.answers : null;
    const answer = answers && isRecord(answers[DISPLAY_NAME_MODERATION_QUESTION_KEY])
      ? answers[DISPLAY_NAME_MODERATION_QUESTION_KEY]
      : null;
    if (!answer || answer.type !== "choice") {
      return { ok: true };
    }

    const probs = isRecord(answer.probabilities) ? answer.probabilities : null;
    if (!probs) {
      return { ok: true };
    }

    const pOfensivo = typeof probs.ofensivo === "number" && Number.isFinite(probs.ofensivo) ? probs.ofensivo : null;
    const pPropaganda = typeof probs.propaganda === "number" && Number.isFinite(probs.propaganda) ? probs.propaganda : null;
    if (pOfensivo === null || pPropaganda === null) {
      return { ok: true };
    }

    return { ok: pOfensivo + pPropaganda < config.hideThreshold };
  } catch {
    return { ok: true };
  }
}
