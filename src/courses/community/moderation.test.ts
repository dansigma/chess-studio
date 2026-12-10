import assert from "node:assert/strict";
import test, { afterEach, beforeEach } from "node:test";
import {
  DEFAULT_HIDE_THRESHOLD,
  DEFAULT_MODERATION_MODEL,
  DEFAULT_REVIEW_THRESHOLD,
  OPENROUTER_DECISIONS_URL,
  moderateComment,
  moderateDisplayName,
  moderationConfig,
  type ModerationConfig,
} from "./moderation.ts";

const originalEnv = process.env;

const testConfig: ModerationConfig = {
  apiKey: "or-test-key",
  model: DEFAULT_MODERATION_MODEL,
  hideThreshold: 0.85,
  reviewThreshold: 0.40,
};

const sampleContext = {
  course: "Siciliana Najdorf",
  line: "6. Bg5 e6",
};

beforeEach(() => {
  process.env = { ...originalEnv };
});

afterEach(() => {
  process.env = originalEnv;
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("moderationConfig returns null without OPENROUTER_API_KEY and reads env overrides", () => {
  delete process.env.OPENROUTER_API_KEY;
  assert.equal(moderationConfig(), null);

  process.env.OPENROUTER_API_KEY = "  secret-key  ";
  assert.deepEqual(moderationConfig(), {
    apiKey: "secret-key",
    model: DEFAULT_MODERATION_MODEL,
    hideThreshold: DEFAULT_HIDE_THRESHOLD,
    reviewThreshold: DEFAULT_REVIEW_THRESHOLD,
  });

  process.env.COMMENT_MODERATION_MODEL = "google/gemini-decision-1";
  process.env.COMMENT_MODERATION_HIDE = "0.9";
  process.env.COMMENT_MODERATION_REVIEW = "0.3";
  assert.deepEqual(moderationConfig(), {
    apiKey: "secret-key",
    model: "google/gemini-decision-1",
    hideThreshold: 0.9,
    reviewThreshold: 0.3,
  });
});

test("moderateComment is disabled without API key and approves without fetching", async () => {
  delete process.env.OPENROUTER_API_KEY;
  let called = 0;
  const result = await moderateComment("Mata o bispo em f7!", sampleContext, {
    fetchImpl: (async () => {
      called += 1;
      throw new Error("should not fetch");
    }) as typeof fetch,
  });
  assert.equal(called, 0);
  assert.deepEqual(result, { status: "approved", label: null, score: null, model: null });
});

test("moderateComment classifies approved, review, and hidden by thresholds", async () => {
  const cases = [
    {
      name: "approved chess language",
      probabilities: { ok: 0.98, spam: 0.0, ofensivo: 0.02, fora_do_assunto: 0.0 },
      choice: "ok",
      expectedStatus: "approved",
      expectedScore: 0.02,
    },
    {
      name: "review threshold",
      probabilities: { ok: 0.45, spam: 0.25, ofensivo: 0.25, fora_do_assunto: 0.05 },
      choice: "ok",
      expectedStatus: "review",
      expectedScore: 0.5,
    },
    {
      name: "hide threshold",
      probabilities: { ok: 0.05, spam: 0.90, ofensivo: 0.05, fora_do_assunto: 0.0 },
      choice: "spam",
      expectedStatus: "hidden",
      expectedScore: 0.95,
    },
    {
      name: "fora_do_assunto alone is approved",
      probabilities: { ok: 0.05, spam: 0.02, ofensivo: 0.03, fora_do_assunto: 0.90 },
      choice: "fora_do_assunto",
      expectedStatus: "approved",
      expectedScore: 0.05,
    },
  ] as const;

  for (const tc of cases) {
    const result = await moderateComment("comentario", sampleContext, {
      config: testConfig,
      fetchImpl: (async () =>
        jsonResponse({
          model: testConfig.model,
          answers: {
            moderacao: {
              type: "choice",
              choice: tc.choice,
              probabilities: tc.probabilities,
            },
          },
        })) as typeof fetch,
    });
    assert.equal(result.status, tc.expectedStatus, tc.name);
    assert.equal(result.label, tc.choice, tc.name);
    assert.ok(result.score !== null && Math.abs(result.score - tc.expectedScore) < 1e-9, tc.name);
    assert.equal(result.model, testConfig.model, tc.name);
  }
});

test("moderateComment sends redirect: manual and sanitized state without user identifiers", async () => {
  let capturedUrl = "";
  let capturedInit: RequestInit | undefined;

  await moderateComment("Bom lance!", sampleContext, {
    config: testConfig,
    fetchImpl: (async (input: string | URL | Request, init?: RequestInit) => {
      capturedUrl = String(input);
      capturedInit = init;
      return jsonResponse({
        model: testConfig.model,
        answers: {
          moderacao: {
            type: "choice",
            choice: "ok",
            probabilities: { ok: 0.99, spam: 0, ofensivo: 0.01, fora_do_assunto: 0 },
          },
        },
      });
    }) as typeof fetch,
  });

  assert.equal(capturedUrl, OPENROUTER_DECISIONS_URL);
  assert.equal(capturedInit?.redirect, "manual");
  assert.equal(capturedInit?.method, "POST");
  const body = JSON.parse(String(capturedInit?.body));
  assert.deepEqual(body.provider, { zdr: true });
  assert.deepEqual(Object.keys(body.state).sort(), ["comentario", "curso", "linha"]);
  assert.deepEqual(body.state, {
    curso: "Siciliana Najdorf",
    linha: "6. Bg5 e6",
    comentario: "Bom lance!",
  });
});

test("moderateComment falls back to review on refusal, missing probabilities, non-2xx, and timeout", async () => {
  const refusalResult = await moderateComment("text", sampleContext, {
    config: testConfig,
    fetchImpl: (async () =>
      jsonResponse({
        model: testConfig.model,
        answers: { moderacao: { type: "refusal" } },
      })) as typeof fetch,
  });
  assert.equal(refusalResult.status, "review");
  assert.equal(refusalResult.score, null);

  const missingProbsResult = await moderateComment("text", sampleContext, {
    config: testConfig,
    fetchImpl: (async () =>
      jsonResponse({
        model: testConfig.model,
        answers: { moderacao: { type: "choice", choice: "ok" } },
      })) as typeof fetch,
  });
  assert.equal(missingProbsResult.status, "review");
  assert.equal(missingProbsResult.label, "ok");
  assert.equal(missingProbsResult.score, null);

  const httpErrorResult = await moderateComment("text", sampleContext, {
    config: testConfig,
    fetchImpl: (async () => new Response("upstream error", { status: 502 })) as typeof fetch,
  });
  assert.equal(httpErrorResult.status, "review");
  assert.equal(httpErrorResult.score, null);

  const timeoutResult = await moderateComment("text", sampleContext, {
    config: testConfig,
    timeoutMs: 20,
    fetchImpl: ((_url: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        const keepAlive = setTimeout(() => {
          reject(new Error("timeout did not abort"));
        }, 1000);
        init?.signal?.addEventListener("abort", () => {
          clearTimeout(keepAlive);
          reject(init.signal?.reason ?? new DOMException("Timed out", "TimeoutError"));
        });
      })) as typeof fetch,
  });
  assert.equal(timeoutResult.status, "review");
  assert.equal(timeoutResult.score, null);
});

test("moderateDisplayName refuses offensive/propaganda above hideThreshold and fails open on error or disabled", async () => {
  delete process.env.OPENROUTER_API_KEY;
  assert.deepEqual(await moderateDisplayName("GM Ana"), { ok: true });

  const rejected = await moderateDisplayName("Promo.com", {
    config: testConfig,
    fetchImpl: (async () =>
      jsonResponse({
        model: testConfig.model,
        answers: {
          nome: {
            type: "choice",
            choice: "propaganda",
            probabilities: { ok: 0.1, ofensivo: 0.05, propaganda: 0.85 },
          },
        },
      })) as typeof fetch,
  });
  assert.deepEqual(rejected, { ok: false });

  const accepted = await moderateDisplayName("Capablanca", {
    config: testConfig,
    fetchImpl: (async () =>
      jsonResponse({
        model: testConfig.model,
        answers: {
          nome: {
            type: "choice",
            choice: "ok",
            probabilities: { ok: 0.99, ofensivo: 0.01, propaganda: 0.0 },
          },
        },
      })) as typeof fetch,
  });
  assert.deepEqual(accepted, { ok: true });

  const failedOpen = await moderateDisplayName("Tal", {
    config: testConfig,
    fetchImpl: (async () => new Response("err", { status: 500 })) as typeof fetch,
  });
  assert.deepEqual(failedOpen, { ok: true });
});

test("moderateDisplayName sends provider { zdr: true }", async () => {
  let capturedInit: RequestInit | undefined;

  await moderateDisplayName("Capablanca", {
    config: testConfig,
    fetchImpl: (async (_input: string | URL | Request, init?: RequestInit) => {
      capturedInit = init;
      return jsonResponse({
        model: testConfig.model,
        answers: {
          nome: {
            type: "choice",
            choice: "ok",
            probabilities: { ok: 0.99, ofensivo: 0.01, propaganda: 0.0 },
          },
        },
      });
    }) as typeof fetch,
  });

  const body = JSON.parse(String(capturedInit?.body));
  assert.deepEqual(body.provider, { zdr: true });
});

const dataPolicyBody = {
  error: {
    code: 404,
    message: "No endpoints found matching your data policy (Zero data retention)",
    metadata: { failed_routing_step: "Filter by Data Policy" },
  },
};

test("moderateComment sends data-policy 404 to review and warns once without logging comment text", async () => {
  const warnings: string[] = [];
  const originalWarn = console.warn;
  console.warn = (...args: unknown[]) => {
    warnings.push(args.map(String).join(" "));
  };
  try {
    const secret = "SEGREDO-nao-logar-12345";
    const result = await moderateComment(secret, sampleContext, {
      config: testConfig,
      fetchImpl: (async () => jsonResponse(dataPolicyBody, 404)) as typeof fetch,
    });
    assert.equal(result.status, "review");
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /Filter by Data Policy/);
    assert.match(warnings[0], /zero-data-retention/i);
    assert.match(warnings[0], /comment sent to review/);
    assert.ok(!warnings[0].includes(secret));
  } finally {
    console.warn = originalWarn;
  }
});

test("moderateDisplayName fails open on data-policy 404 and warns once without logging the name", async () => {
  const warnings: string[] = [];
  const originalWarn = console.warn;
  console.warn = (...args: unknown[]) => {
    warnings.push(args.map(String).join(" "));
  };
  try {
    const secretName = "NomeSecretoNaoLogar";
    const result = await moderateDisplayName(secretName, {
      config: testConfig,
      fetchImpl: (async () => jsonResponse(dataPolicyBody, 404)) as typeof fetch,
    });
    assert.deepEqual(result, { ok: true });
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /Filter by Data Policy/);
    assert.match(warnings[0], /zero-data-retention/i);
    assert.match(warnings[0], /display name accepted \(fail open\)/);
    assert.ok(!warnings[0].includes(secretName));
  } finally {
    console.warn = originalWarn;
  }
});

test("moderateComment also warns when failed_routing_step is at top-level metadata", async () => {
  const warnings: string[] = [];
  const originalWarn = console.warn;
  console.warn = (...args: unknown[]) => {
    warnings.push(args.map(String).join(" "));
  };
  try {
    const result = await moderateComment("texto qualquer", sampleContext, {
      config: testConfig,
      fetchImpl: (async () =>
        jsonResponse({ metadata: { failed_routing_step: "Filter by Data Policy" } }, 404)) as typeof fetch,
    });
    assert.equal(result.status, "review");
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /Filter by Data Policy/);
  } finally {
    console.warn = originalWarn;
  }
});

test("non-data-policy errors keep fallbacks without warning and without throwing", async () => {
  const warnings: string[] = [];
  const originalWarn = console.warn;
  console.warn = (...args: unknown[]) => {
    warnings.push(args.map(String).join(" "));
  };
  try {
    const noMarker = await moderateComment("texto", sampleContext, {
      config: testConfig,
      fetchImpl: (async () =>
        jsonResponse({ error: { code: 500, message: "upstream boom" } }, 500)) as typeof fetch,
    });
    assert.equal(noMarker.status, "review");

    const nonJson = await moderateComment("texto", sampleContext, {
      config: testConfig,
      fetchImpl: (async () => new Response("not json at all", { status: 404 })) as typeof fetch,
    });
    assert.equal(nonJson.status, "review");

    const nameNoMarker = await moderateDisplayName("Tal", {
      config: testConfig,
      fetchImpl: (async () =>
        jsonResponse({ error: { code: 404, message: "nope", metadata: { failed_routing_step: "Other" } } }, 404)) as typeof fetch,
    });
    assert.deepEqual(nameNoMarker, { ok: true });

    const nameNonJson = await moderateDisplayName("Tal", {
      config: testConfig,
      fetchImpl: (async () => new Response("<html>oops</html>", { status: 500 })) as typeof fetch,
    });
    assert.deepEqual(nameNonJson, { ok: true });

    assert.equal(warnings.length, 0);
  } finally {
    console.warn = originalWarn;
  }
});
