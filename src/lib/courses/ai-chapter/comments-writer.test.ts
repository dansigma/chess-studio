import assert from "node:assert/strict";
import test from "node:test";
import type { CourseLanguage, CourseLevel } from "@/src/courses/types";
import {
  CHAPTER_PACK_VERSION,
  splitChapterPack,
  type ChapterPack,
  type ChapterPackNode,
} from "./chapter-pack.ts";
import {
  buildChapterCommentsMessages,
  buildRegenerateCommentsMessages,
  extractNeighborComments,
  mapCourseLevelToAskMasterLevel,
} from "./comments-prompt.ts";
import {
  chapterSessionId,
  courseChapterProviderConfig,
  regenerateNodeComments,
  SINGLE_CALL_NODE_THRESHOLD,
  validateCommentsOutput,
  writeChapterComments,
  writePartComments,
} from "./comments-writer.ts";

const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

function makePack(options: {
  language?: CourseLanguage;
  level?: CourseLevel;
  nodes?: ChapterPackNode[];
  maiaFloorNote?: string;
} = {}): ChapterPack {
  const language = options.language ?? "pt-br";
  const level = options.level ?? "intermediate";
  const eloLabel = level === "beginner" ? "u1600" : level === "intermediate" ? "1600-2000" : "2000+";
  const nodes: ChapterPackNode[] = options.nodes ?? [
    {
      id: "root",
      parentId: null,
      ply: 0,
      role: "main",
      move: null,
      popularity: { games: 5000, gamesText: "cerca de 5.000 partidas", text: "cerca de 5.000 partidas na base" },
      eval: { bucket: "equal", favor: "equal", label: "igualdade", source: "wdl" },
    },
    {
      id: "e2e4",
      parentId: "root",
      ply: 1,
      role: "main",
      move: { san: "e4", uci: "e2e4", moveNumber: 1, by: "our", label: "1.e4" },
      popularity: {
        games: 3000,
        gamesText: "cerca de 3.000 partidas",
        sharePct: 60,
        shareText: "60%",
        text: "60% das partidas da base (cerca de 3.000 partidas)",
      },
      eval: { bucket: "equal", favor: "equal", label: "igualdade", source: "wdl" },
    },
    {
      id: "e2e4/e7e5",
      parentId: "e2e4",
      ply: 2,
      role: "main",
      move: { san: "e5", uci: "e7e5", moveNumber: 1, by: "opponent", label: "1...e5" },
    },
    {
      id: "e2e4/c7c5",
      parentId: "e2e4",
      ply: 2,
      role: "alternative",
      move: { san: "c5", uci: "c7c5", moveNumber: 1, by: "opponent", label: "1...c5" },
    },
    {
      id: "e2e4/f7f6",
      parentId: "e2e4",
      ply: 2,
      role: "trap",
      move: { san: "f6", uci: "f7f6", moveNumber: 1, by: "opponent", label: "1...f6" },
      trap: {
        maiaProbPct: 8,
        maiaProbText: "8%",
        lossPct: 25,
        evalSource: "wdl",
        popular: false,
        refutation: { move: "2.Qh5+", line: "2.Qh5+ g6 3.Qxe5+" },
      },
    },
    {
      id: "e2e4/f7f6/d1h5",
      parentId: "e2e4/f7f6",
      ply: 3,
      role: "trap",
      isRefutation: true,
      move: { san: "Qh5+", uci: "d1h5", moveNumber: 2, by: "our", label: "2.Qh5+" },
    },
  ];

  return {
    kind: "ai-chapter-pack",
    version: CHAPTER_PACK_VERSION,
    context: {
      rootLine: "1.e4",
      rootMoves: ["e4"],
      startFen: START_FEN,
      side: "white",
      level,
      eloLabel,
      language,
      profile: "pratica",
      opening: { eco: "B00", name: "King's Pawn" },
      character: null,
      popularitySource: {
        name: "Base XD",
        citationNote: language === "pt-br"
          ? "Sempre cite como 'nas partidas da base'."
          : "Always cite as 'in the database games'.",
      },
      maiaElo: 1800,
      ...(options.maiaFloorNote ? { maiaFloorNote: options.maiaFloorNote } : {}),
    },
    nodes,
    meta: {
      totalNodes: nodes.length,
      budget: {
        maxBytes: 120 * 1024,
        actualBytes: 1024,
        trimmed: false,
        droppedFields: [],
        droppedNodes: 0,
      },
    },
  };
}

/** Build a synthetic pack with > 60 nodes: a trunk spine + 2 distinct branches. */
function makeLargePack(branchCount = 2, nodesPerBranch = 30): ChapterPack {
  const nodes: ChapterPackNode[] = [
    {
      id: "root",
      parentId: null,
      ply: 0,
      role: "main",
      move: null,
    },
    {
      id: "e2e4",
      parentId: "root",
      ply: 1,
      role: "main",
      move: { san: "e4", uci: "e2e4", moveNumber: 1, by: "our", label: "1.e4" },
    },
    {
      id: "e2e4/e7e5",
      parentId: "e2e4",
      ply: 2,
      role: "main",
      move: { san: "e5", uci: "e7e5", moveNumber: 1, by: "opponent", label: "1...e5" },
    },
    {
      id: "e2e4/e7e5/g1f3",
      parentId: "e2e4/e7e5",
      ply: 3,
      role: "main",
      move: { san: "Nf3", uci: "g1f3", moveNumber: 2, by: "our", label: "2.Nf3" },
    },
  ];

  const altMoves = [
    { uci: "c7c5", san: "c5" },
    { uci: "e7e6", san: "e6" },
    { uci: "c7c6", san: "c6" },
  ];

  for (let b = 0; b < branchCount; b += 1) {
    const alt = altMoves[b];
    const rootId = `e2e4/${alt.uci}`;
    nodes.push({
      id: rootId,
      parentId: "e2e4",
      ply: 2,
      role: "alternative",
      move: { san: alt.san, uci: alt.uci, moveNumber: 1, by: "opponent", label: `1...${alt.san}` },
    });
    let parentId = rootId;
    for (let step = 1; step < nodesPerBranch; step += 1) {
      const id = `${parentId}/m${step}`;
      const isOur = step % 2 === 1;
      nodes.push({
        id,
        parentId,
        ply: 2 + step,
        role: "main",
        move: {
          san: isOur ? "Nf3" : "Nc6",
          uci: `m${step}`,
          moveNumber: 2 + Math.floor(step / 2),
          by: isOur ? "our" : "opponent",
          label: isOur ? `${2 + Math.floor(step / 2)}.Nf3` : `${2 + Math.floor(step / 2)}...Nc6`,
        },
      });
      parentId = id;
    }
  }

  return makePack({ nodes });
}

function completionJson(content: string): Response {
  return new Response(
    JSON.stringify({
      choices: [{ message: { content }, finish_reason: "stop" }],
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

const TEST_CONFIG = {
  baseUrl: "https://provider.test/v1",
  apiKey: "secret",
  model: "chapter-model",
};

test("maps course levels to Ask the Master levels", () => {
  assert.equal(mapCourseLevelToAskMasterLevel("beginner"), "u1600");
  assert.equal(mapCourseLevelToAskMasterLevel("intermediate"), "1600-2000");
  assert.equal(mapCourseLevelToAskMasterLevel("advanced"), "2000+");
});

test("prompt includes level adaptation, language rules, citation rule, trap and our-move guidance", () => {
  const ptPack = makePack({ language: "pt-br", level: "beginner", maiaFloorNote: "Maia floor 1800 note." });
  const ptMessages = buildChapterCommentsMessages({
    kind: "full",
    context: ptPack.context,
    nodes: ptPack.nodes,
  });
  const ptSystem = ptMessages[0].content;
  assert.match(ptSystem, /Brazilian Portuguese/);
  assert.match(ptSystem, /players up to 1600/);
  assert.match(ptSystem, /nas partidas da base/);
  assert.match(ptSystem, /no seu nível/);
  assert.match(ptSystem, /dama \(never rainha\)/);
  assert.match(ptSystem, /trap nodes/);
  assert.match(ptSystem, /refutation/);
  assert.match(ptSystem, /why we choose THIS move instead of the more obvious alternative/);
  assert.match(ptSystem, /maiaFloorNote/);
  // Notes from the request body are data, never interpolated into the system prompt.
  assert.doesNotMatch(ptSystem, /Maia floor 1800 note/);
  assert.ok(ptMessages.some((m) => m.role === "user" && m.content.includes("Maia floor 1800 note")));
  // Pedagogical rules merged from the bake-off.
  assert.match(ptSystem, /results\.smallSample/);
  assert.match(ptSystem, /Never present a Pinokio \(human-move model\) probability/);
  assert.match(ptSystem, /Any line you show must come from the pack/);
  assert.match(ptSystem, /why the main continuation is preferred/);
  assert.match(ptSystem, /about 4–6 sentences/);

  const enPack = makePack({ language: "en", level: "advanced" });
  const enMessages = buildChapterCommentsMessages({
    kind: "full",
    context: enPack.context,
    nodes: enPack.nodes,
  });
  const enSystem = enMessages[0].content;
  assert.match(enSystem, /English/);
  assert.match(enSystem, /players rated 2000\+/);
  assert.match(enSystem, /in the database games/);
  assert.match(enSystem, /NEVER say "at your level"/);
  assert.doesNotMatch(enSystem, /dama \(never rainha\)/);
});

test("courseChapterProviderConfig falls back to ASK_MASTER_* and supports COURSE_CHAPTER_* overrides", () => {
  const fallback = courseChapterProviderConfig({
    ASK_MASTER_BASE_URL: "https://ask.test/v1",
    ASK_MASTER_API_KEY: "ask-key",
    ASK_MASTER_MODEL: "ask-model",
    ASK_MASTER_REQUEST_OPTIONS: '{"thinking":{"type":"disabled"}}',
  });
  assert.deepEqual(fallback, {
    baseUrl: "https://ask.test/v1",
    apiKey: "ask-key",
    model: "ask-model",
    options: { thinking: { type: "disabled" } },
  });

  // Overriding COURSE_CHAPTER_MODEL does not accidentally inherit ASK_MASTER_REQUEST_OPTIONS.
  const strongerModel = courseChapterProviderConfig({
    ASK_MASTER_BASE_URL: "https://ask.test/v1",
    ASK_MASTER_API_KEY: "ask-key",
    ASK_MASTER_MODEL: "ask-model",
    ASK_MASTER_REQUEST_OPTIONS: '{"thinking":{"type":"disabled"}}',
    COURSE_CHAPTER_MODEL: "strong-chapter-model",
  });
  assert.deepEqual(strongerModel, {
    baseUrl: "https://ask.test/v1",
    apiKey: "ask-key",
    model: "strong-chapter-model",
  });

  // Explicit COURSE_CHAPTER_REQUEST_OPTIONS is honored.
  const withCustomOptions = courseChapterProviderConfig({
    COURSE_CHAPTER_BASE_URL: "https://chapter.test/v1",
    COURSE_CHAPTER_API_KEY: "chapter-key",
    COURSE_CHAPTER_MODEL: "strong-chapter-model",
    COURSE_CHAPTER_REQUEST_OPTIONS: '{"temperature":0.4}',
  });
  assert.deepEqual(withCustomOptions, {
    baseUrl: "https://chapter.test/v1",
    apiKey: "chapter-key",
    model: "strong-chapter-model",
    options: { temperature: 0.4 },
  });

  // Missing required fields -> null.
  assert.equal(courseChapterProviderConfig({ ASK_MASTER_BASE_URL: "https://ask.test/v1" }), null);
});

test("validateCommentsOutput enforces exact keys, non-empty strings, and strips markdown fences", () => {
  const valid = validateCommentsOutput(
    '```json\n{"root": "  Plano central.  ", "e2e4": "Abre linhas."}\n```',
    ["root", "e2e4"],
  );
  assert.deepEqual(valid, {
    ok: true,
    comments: { root: "Plano central.", e2e4: "Abre linhas." },
  });

  const invalidJson = validateCommentsOutput("not json", ["root"]);
  assert.equal(invalidJson.ok, false);
  assert.equal(invalidJson.error.code, "invalid_json");

  const arrayJson = validateCommentsOutput('["root"]', ["root"]);
  assert.equal(arrayJson.ok, false);
  assert.equal(arrayJson.error.code, "invalid_json");

  const missing = validateCommentsOutput('{"root": "Ok"}', ["root", "e2e4"]);
  assert.equal(missing.ok, false);
  assert.equal(missing.error.code, "missing_nodes");
  assert.deepEqual(missing.error.details?.missingIds, ["e2e4"]);

  const unknown = validateCommentsOutput('{"root": "Ok", "extra": "Nope"}', ["root"]);
  assert.equal(unknown.ok, false);
  assert.equal(unknown.error.code, "unknown_nodes");
  assert.deepEqual(unknown.error.details?.unknownIds, ["extra"]);

  const emptyVal = validateCommentsOutput('{"root": "   "}', ["root"]);
  assert.equal(emptyVal.ok, false);
  assert.equal(emptyVal.error.code, "invalid_comment");
  assert.deepEqual(emptyVal.error.details?.invalidIds, ["root"]);
});

test("small chapters (<= 60 nodes) use a single LLM call", async () => {
  const pack = makePack();
  assert.ok(pack.nodes.length <= SINGLE_CALL_NODE_THRESHOLD);
  let calls = 0;
  const fakeFetch: typeof fetch = async (_url, init) => {
    calls += 1;
    const body = JSON.parse(String(init?.body));
    assert.equal(body.stream, false);
    assert.deepEqual(body.response_format, { type: "json_object" });
    const out = Object.fromEntries(pack.nodes.map((n) => [n.id, `Comentário para ${n.id}`]));
    return completionJson(JSON.stringify(out));
  };

  const result = await writeChapterComments(pack, {
    // An env-provided response_format must not override the JSON mode the writer needs.
    config: { ...TEST_CONFIG, options: { response_format: { type: "text" } } },
    fetchProvider: fakeFetch,
  });

  assert.equal(calls, 1);
  assert.equal(result.ok, true);
  assert.equal(result.strategy, "single");
  assert.equal(result.parts.length, 1);
  assert.equal(result.parts[0].partId, "full");
  assert.equal(Object.keys(result.comments).length, pack.nodes.length);
});

test("large chapters (> 60 nodes) run trunk first then branches in parallel, isolating branch failures", async () => {
  const pack = makeLargePack(2, 30);
  assert.ok(pack.nodes.length > SINGLE_CALL_NODE_THRESHOLD);

  const split = splitChapterPack(pack);
  assert.equal(split.branches.length, 2);
  const failingBranchId = split.branches[1].partId;

  const callOrder: string[] = [];
  let inFlightBranches = 0;
  let maxConcurrentBranches = 0;
  const branchGate = Promise.withResolvers<void>();

  const fakeFetch: typeof fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body)) as { messages: Array<{ role: string; content: string }> };
    const packMsg = body.messages.find((m) => m.content.startsWith("<chapter-pack>"));
    assert.ok(packMsg);
    const jsonStr = packMsg.content.replace(/^<chapter-pack>\n/, "").replace(/\n<\/chapter-pack>$/, "");
    const payload = JSON.parse(jsonStr) as { partKind: string; nodes: ChapterPackNode[] };

    if (payload.partKind === "trunk") {
      callOrder.push("trunk");
      const out = Object.fromEntries(payload.nodes.map((n) => [n.id, `Trunk comment for ${n.id}`]));
      return completionJson(JSON.stringify(out));
    }

    // Verify trunk ran before any branch and that trunk context + trunk comments are attached.
    assert.equal(callOrder[0], "trunk");
    const trunkCtxMsg = body.messages.find((m) => m.content.startsWith("<trunk-context>"));
    assert.ok(trunkCtxMsg, "branch call must include <trunk-context>");
    assert.match(trunkCtxMsg.content, /Trunk comment for root/);
    assert.match(trunkCtxMsg.content, /trunkSummary/);

    inFlightBranches += 1;
    maxConcurrentBranches = Math.max(maxConcurrentBranches, inFlightBranches);
    if (inFlightBranches === 2) branchGate.resolve();
    await branchGate.promise;
    inFlightBranches -= 1;

    const firstId = payload.nodes[0].id;
    if (`branch:${firstId}` === failingBranchId) {
      return new Response("upstream error", { status: 502 });
    }

    const out = Object.fromEntries(payload.nodes.map((n) => [n.id, `Branch comment for ${n.id}`]));
    return completionJson(JSON.stringify(out));
  };

  const result = await writeChapterComments(pack, {
    config: TEST_CONFIG,
    fetchProvider: fakeFetch,
  });

  assert.equal(maxConcurrentBranches, 2, "branches should run in parallel");
  assert.equal(result.ok, false);
  assert.equal(result.strategy, "split");
  assert.equal(result.parts.length, 3);
  assert.equal(result.parts[0].status, "ok");
  assert.equal(result.parts[1].status, "ok");
  assert.equal(result.parts[2].status, "error");
  assert.equal(result.parts[2].error.code, "upstream_http");
  assert.equal(result.parts[2].error.status, 502);

  // Trunk + succeeded branch comments are present; failed branch has zero comments.
  const expectedCount = split.trunk.nodes.length + split.branches[0].nodes.length;
  assert.equal(Object.keys(result.comments).length, expectedCount);
  for (const failedNode of split.branches[1].nodes) {
    assert.equal(result.comments[failedNode.id], undefined);
  }

  // Retrying the failed branch alone via writePartComments succeeds cleanly.
  const retry = await writePartComments(split.branches[1], {
    config: TEST_CONFIG,
    trunkComments: result.parts[0].status === "ok" ? result.parts[0].comments : undefined,
    fetchProvider: async () => completionJson(
      JSON.stringify(Object.fromEntries(split.branches[1].nodes.map((n) => [n.id, `Retried ${n.id}`]))),
    ),
  });
  assert.equal(retry.ok, true);
  assert.equal(Object.keys(retry.comments).length, split.branches[1].nodes.length);
});

test("regeneration sends targets with errors and neighbouring comments, returning only requested nodes", async () => {
  const pack = makePack();
  const existingComments: Record<string, string> = {
    root: "Visão geral da abertura.",
    e2e4: "Ocupa o centro.",
    "e2e4/e7e5": "Resposta clássica.",
    "e2e4/c7c5": "Comentário com erro a corrigir.",
    "e2e4/f7f6": "Erro tático com armadilha.",
    "e2e4/f7f6/d1h5": "Refutação imediata.",
  };
  const targets = [
    { nodeId: "e2e4/c7c5", error: "Citou estatística inexistente no pack." },
    { nodeId: "e2e4/f7f6", error: "Não mostrou a refutação 2.Qh5+." },
  ];

  const neighbors = extractNeighborComments(pack, new Set(targets.map((t) => t.nodeId)), existingComments);
  const neighborIds = new Set(neighbors.map((n) => n.nodeId));
  assert.ok(neighborIds.has("e2e4"), "parent should be included");
  assert.ok(neighborIds.has("e2e4/e7e5"), "sibling should be included");
  assert.ok(neighborIds.has("e2e4/f7f6/d1h5"), "child should be included");
  assert.ok(!neighborIds.has("e2e4/c7c5"), "target itself must not be in neighbors");

  const messages = buildRegenerateCommentsMessages({ pack, targets, existingComments });
  const joined = messages.map((m) => m.content).join("\n");
  assert.match(joined, /<neighbor-comments>/);
  assert.match(joined, /Ocupa o centro\./);
  assert.match(joined, /Citou estatística inexistente/);
  assert.match(joined, /Não mostrou a refutação 2\.Qh5\+/);

  let calls = 0;
  const result = await regenerateNodeComments(
    { pack, targets, existingComments },
    {
      config: TEST_CONFIG,
      fetchProvider: async () => {
        calls += 1;
        return completionJson(JSON.stringify({
          "e2e4/c7c5": "A Defesa Siciliana luta pelo centro assimetricamente.",
          "e2e4/f7f6": "Lance natural que enfraquece o rei; refutado por 2.Qh5+.",
        }));
      },
    },
  );

  assert.equal(calls, 1);
  assert.equal(result.ok, true);
  assert.deepEqual(Object.keys(result.comments).sort(), ["e2e4/c7c5", "e2e4/f7f6"]);

  // If the LLM returns an extra (neighbour) node, strict validation rejects the batch.
  const rejected = await regenerateNodeComments(
    { pack, targets, existingComments },
    {
      config: TEST_CONFIG,
      fetchProvider: async () => completionJson(JSON.stringify({
        "e2e4/c7c5": "Corrigido.",
        "e2e4/f7f6": "Corrigido.",
        e2e4: "Não deveria estar aqui.",
      })),
    },
  );
  assert.equal(rejected.ok, false);
  assert.deepEqual(rejected.comments, {});
  assert.equal(rejected.part.status, "error");
  assert.equal(rejected.part.error.code, "unknown_nodes");
});

test("every provider call carries x-opencode-session; the chapter session is stable per chapter", async () => {
  const pack = makePack();
  const sessionId = chapterSessionId(pack.context);
  assert.match(sessionId, /^ai-chapter-[0-9a-f]{16}$/);
  assert.equal(chapterSessionId({ ...pack.context }), sessionId);
  assert.notEqual(chapterSessionId({ ...pack.context, rootLine: `${pack.context.rootLine} a6` }), sessionId);

  const sessions: Array<string | null> = [];
  const fakeFetch: typeof fetch = async (_url, init) => {
    sessions.push(new Headers(init?.headers).get("x-opencode-session"));
    const out = Object.fromEntries(pack.nodes.map((n) => [n.id, `Comentário para ${n.id}`]));
    return completionJson(JSON.stringify(out));
  };
  await writeChapterComments(pack, { config: TEST_CONFIG, fetchProvider: fakeFetch, sessionId });
  await writeChapterComments(pack, { config: TEST_CONFIG, fetchProvider: fakeFetch });
  assert.equal(sessions[0], sessionId);
  assert.ok(sessions[1], "a random session is sent when none is given");
  assert.notEqual(sessions[1], sessionId);
});

function completionJsonWithUsage(content: string, extra: Record<string, unknown>): Response {
  return new Response(
    JSON.stringify({
      choices: [{ message: { content }, finish_reason: "stop" }],
      ...extra,
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

test("writer surfaces provider usage and provider-reported cost on the part and chapter results", async () => {
  const pack = makePack();
  const fakeFetch: typeof fetch = async () => {
    const out = Object.fromEntries(pack.nodes.map((n) => [n.id, `Comentário ${n.id}`]));
    return completionJsonWithUsage(JSON.stringify(out), {
      usage: { prompt_tokens: 1000, completion_tokens: 500, total_tokens: 1500 },
      cost: 0.0123,
    });
  };
  const result = await writeChapterComments(pack, { config: TEST_CONFIG, fetchProvider: fakeFetch });
  assert.equal(result.ok, true);
  assert.deepEqual(result.parts[0].usage, {
    promptTokens: 1000,
    completionTokens: 500,
    totalTokens: 1500,
    cost: 0.0123,
  });
  assert.deepEqual(result.usage, result.parts[0].usage);
});

test("writer computes cost from the configured per-model price when the provider reports none", async () => {
  const pack = makePack();
  const fakeFetch: typeof fetch = async () => {
    const out = Object.fromEntries(pack.nodes.map((n) => [n.id, `Comentário ${n.id}`]));
    return completionJsonWithUsage(JSON.stringify(out), {
      usage: { prompt_tokens: 2000, completion_tokens: 1000, total_tokens: 3000 },
    });
  };
  const result = await writeChapterComments(pack, {
    config: TEST_CONFIG,
    fetchProvider: fakeFetch,
    modelPrices: { "chapter-model": { promptPer1K: 0.5, completionPer1K: 2 } },
  });
  // 2000 prompt tokens at 0.5/1K + 1000 completion at 2/1K = 1 + 2 = 3.
  assert.equal(result.usage?.cost, 3);
});

test("writer reports null cost (never invented) without a provider cost or a configured price", async () => {
  const pack = makePack();
  const fakeFetch: typeof fetch = async () => {
    const out = Object.fromEntries(pack.nodes.map((n) => [n.id, `Comentário ${n.id}`]));
    return completionJsonWithUsage(JSON.stringify(out), {
      usage: { prompt_tokens: 2000, completion_tokens: 1000, total_tokens: 3000 },
    });
  };
  const result = await writeChapterComments(pack, {
    config: TEST_CONFIG,
    fetchProvider: fakeFetch,
    modelPrices: {},
  });
  assert.equal(result.usage?.promptTokens, 2000);
  assert.equal(result.usage?.cost, null);
});

test("writer reports null usage when the provider returns none, and parseChapterModelPrices validates env", async () => {
  const pack = makePack();
  const fakeFetch: typeof fetch = async () => {
    const out = Object.fromEntries(pack.nodes.map((n) => [n.id, `Comentário ${n.id}`]));
    return completionJson(JSON.stringify(out));
  };
  const result = await writeChapterComments(pack, {
    config: TEST_CONFIG,
    fetchProvider: fakeFetch,
    modelPrices: {},
  });
  assert.equal(result.parts[0].usage, null);
  // The call was attempted but reported nothing: totals are known-unknown (null fields),
  // distinct from a null aggregate when no call was attempted at all.
  assert.deepEqual(result.usage, { promptTokens: null, completionTokens: null, totalTokens: null, cost: null });

  const { parseChapterModelPrices } = await import("./comments-writer.ts");
  assert.deepEqual(
    parseChapterModelPrices({ COURSE_CHAPTER_MODEL_PRICES: '{"m":{"promptPer1K":0.5,"completionPer1K":1.5},"bad":{"promptPer1K":"x"}}' }),
    { m: { promptPer1K: 0.5, completionPer1K: 1.5 } },
  );
  assert.deepEqual(parseChapterModelPrices({ COURSE_CHAPTER_MODEL_PRICES: "not json" }), {});
  assert.deepEqual(parseChapterModelPrices({}), {});
});
