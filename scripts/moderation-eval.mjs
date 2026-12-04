import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import {
  DEFAULT_MODELS,
  evaluateModeration,
  parseCommentsJsonl,
} from "./moderation-eval-lib.mjs";

function parseCliArgs(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      models: { type: "string" },
      limit: { type: "string" },
      concurrency: { type: "string" },
      out: { type: "string" },
    },
    strict: true,
  });

  const models = values.models
    ? values.models
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    : DEFAULT_MODELS;

  if (models.length === 0) {
    throw new Error("--models must specify at least one model slug.");
  }

  const limit = values.limit !== undefined ? Number(values.limit) : undefined;
  if (limit !== undefined && (!Number.isInteger(limit) || limit <= 0)) {
    throw new Error("--limit must be a positive integer.");
  }

  const concurrency = values.concurrency !== undefined ? Number(values.concurrency) : 3;
  if (!Number.isInteger(concurrency) || concurrency <= 0) {
    throw new Error("--concurrency must be a positive integer.");
  }

  const outDir = values.out || "data/moderation-eval";
  return { models, limit, concurrency, outDir };
}

async function main() {
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) {
    console.error(
      "Error: OPENROUTER_API_KEY environment variable is required to run moderation-eval.",
    );
    process.exit(1);
  }

  const { models, limit, concurrency, outDir } = parseCliArgs(process.argv.slice(2));
  const rawComments = await readFile("data/moderation-eval/comments.jsonl", "utf8");
  const allComments = parseCommentsJsonl(rawComments);
  const comments = limit !== undefined ? allComments.slice(0, limit) : allComments;

  console.error(
    `Running moderation eval on ${comments.length} comments across ${models.length} model(s) (concurrency=${concurrency})...`,
  );

  const result = await evaluateModeration({
    apiKey,
    models,
    comments,
    concurrency,
  });

  await mkdir(outDir, { recursive: true });
  const reportPath = join(outDir, `report-${result.dateStr}.md`);
  const resultsPath = join(outDir, `results-${result.dateStr}.json`);

  await writeFile(reportPath, result.report, "utf8");
  await writeFile(
    resultsPath,
    JSON.stringify(
      {
        date: result.dateStr,
        models: result.models,
        pricesPerMillionUsd: result.prices,
        summaries: result.summaries,
        records: result.records,
      },
      null,
      2,
    ),
    "utf8",
  );

  console.error(`Wrote ${reportPath} and ${resultsPath}`);
}

main().catch((err) => {
  console.error(`moderation-eval failed: ${err?.message ?? err}`);
  process.exit(1);
});
