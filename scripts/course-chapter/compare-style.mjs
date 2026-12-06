#!/usr/bin/env node
// SIG-1674 (epic SIG-1666): A/B style measurement harness.
// Generates comments for the Leningrad fixture chapter WITHOUT the author style
// guide/examples and WITH them, then prints 10 comments side by side for human
// review. Works with real LLM provider env vars or an injected fake fetch.
// With a real provider both runs go out in parallel, so each run costs two
// full chapter generations.
//
// Usage (real LLM):
//   node --import ./scripts/test-resolve.mjs scripts/course-chapter/compare-style.mjs \
//     --language pt-br [--examples /tmp/alapin-examples.json] [--limit 10]
//
// Usage (dry run with fake fetch, no API key required):
//   node --import ./scripts/test-resolve.mjs scripts/course-chapter/compare-style.mjs \
//     --language pt-br --fake

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { getCourseStyleGuide } from "../../src/lib/courses/ai-chapter/style-guide.ts";
import { buildChapterPack } from "../../src/lib/courses/ai-chapter/chapter-pack.ts";
import {
  courseChapterProviderConfig,
  writeChapterComments,
} from "../../src/lib/courses/ai-chapter/comments-writer.ts";

const LENINGRAD_FIXTURE_URL = new URL(
  "../../src/lib/courses/ai-chapter/fixtures/leningrad-trap-tree.json",
  import.meta.url,
);

export function loadLeningradTree() {
  return JSON.parse(readFileSync(LENINGRAD_FIXTURE_URL, "utf8"));
}

// First line of each guide, read from the single source so renames stay in sync.
const STYLE_GUIDE_MARKERS = ["pt-br", "en"].map((lang) => getCourseStyleGuide(lang).split("\n")[0]);

function chapterPackPayload(messages) {
  const packMsg = messages.find(
    (m) => typeof m.content === "string" && m.content.startsWith("<chapter-pack>"),
  );
  if (!packMsg) {
    throw new Error("fake fetch: <chapter-pack> message not found");
  }
  return JSON.parse(
    packMsg.content.replace(/^<chapter-pack>\n/, "").replace(/\n<\/chapter-pack>$/, ""),
  );
}

function makeFakeFetch(language) {
  return async (_url, init) => {
    const body = JSON.parse(String(init?.body ?? "{}"));
    const messages = Array.isArray(body.messages) ? body.messages : [];
    const hasStyle = messages.some(
      (m) =>
        typeof m.content === "string" &&
        ((m.role === "system" &&
          STYLE_GUIDE_MARKERS.some((marker) => m.content.includes(marker))) ||
          (m.role === "user" && m.content.startsWith("<style-examples>"))),
    );
    const payload = chapterPackPayload(messages);
    const out = {};
    for (const node of payload.nodes) {
      const label = node.move?.label ?? "root";
      if (language === "pt-br") {
        out[node.id] = hasStyle
          ? `[com estilo] Jogamos com ideia clara em ${label}, mantendo o plano ativo.`
          : `[sem estilo] Comentário genérico para o lance ${label}.`;
      } else {
        out[node.id] = hasStyle
          ? `[with style] We play with a clear idea on ${label}, keeping our plan active.`
          : `[without style] Generic commentary for move ${label}.`;
      }
    }
    return new Response(
      JSON.stringify({ choices: [{ message: { content: JSON.stringify(out) }, finish_reason: "stop" }] }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };
}

export async function compareLeningradStyle({
  language = "pt-br",
  config,
  styleExamples = [],
  fetchProvider,
  limit = 10,
}) {
  const tree = loadLeningradTree();
  const pack = await buildChapterPack(tree, { language });

  const [baseline, styled] = await Promise.all([
    writeChapterComments(pack, {
      config,
      fetchProvider,
      includeStyleGuide: false,
      styleExamples: [],
    }),
    writeChapterComments(pack, {
      config,
      fetchProvider,
      includeStyleGuide: true,
      styleExamples,
    }),
  ]);

  const rows = pack.nodes.slice(0, limit).map((node) => ({
    nodeId: node.id,
    moveLabel: node.move?.label ?? "root",
    role: node.role,
    withoutStyle: baseline.comments[node.id] ?? "",
    withStyle: styled.comments[node.id] ?? "",
  }));

  return {
    language,
    baselineOk: baseline.ok,
    styledOk: styled.ok,
    totalNodes: pack.nodes.length,
    rows,
  };
}

export function formatSideBySideComparison(comparison) {
  const lines = [
    `=== Leningrad Style A/B Comparison (${comparison.language}) ===`,
    `Showing ${comparison.rows.length} of ${comparison.totalNodes} nodes`,
    "",
  ];
  comparison.rows.forEach((row, index) => {
    lines.push(`${index + 1}. [${row.moveLabel}] (${row.nodeId}, role=${row.role})`);
    lines.push(`   WITHOUT STYLE: ${row.withoutStyle}`);
    lines.push(`   WITH STYLE:    ${row.withStyle}`);
    lines.push("");
  });
  return lines.join("\n");
}

function parseArgs(argv) {
  const args = {
    language: "pt-br",
    examplesPath: null,
    limit: 10,
    fake: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--language" && argv[i + 1]) {
      args.language = argv[++i];
    } else if (token === "--examples" && argv[i + 1]) {
      args.examplesPath = argv[++i];
    } else if (token === "--limit" && argv[i + 1]) {
      const parsed = Number(argv[++i]);
      if (!Number.isInteger(parsed) || parsed < 1) {
        throw new Error(`Invalid --limit: ${argv[i]} (expected a positive integer)`);
      }
      args.limit = parsed;
    } else if (token === "--fake") {
      args.fake = true;
    }
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.language !== "pt-br" && args.language !== "en") {
    console.error(`Invalid --language: ${args.language}`);
    process.exit(1);
  }

  let styleExamples = [];
  if (args.examplesPath) {
    const raw = JSON.parse(readFileSync(resolve(args.examplesPath), "utf8"));
    styleExamples = Array.isArray(raw) ? raw : Array.isArray(raw.examples) ? raw.examples : [];
  }

  const config = args.fake
    ? { baseUrl: "https://fake.local/v1", apiKey: "fake", model: "fake-model" }
    : courseChapterProviderConfig();

  if (!config) {
    console.error(
      "Missing LLM provider env vars (COURSE_CHAPTER_* or ASK_MASTER_*). Pass --fake for a dry run without an API key.",
    );
    process.exit(1);
  }

  const comparison = await compareLeningradStyle({
    language: args.language,
    config,
    styleExamples,
    fetchProvider: args.fake ? makeFakeFetch(args.language) : undefined,
    limit: args.limit,
  });

  console.log(formatSideBySideComparison(comparison));
  if (!comparison.baselineOk || !comparison.styledOk) {
    process.exitCode = 1;
  }
}

const invokedAsScript =
  process.argv[1] != null && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedAsScript) {
  try {
    await main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
