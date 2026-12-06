#!/usr/bin/env node
// SIG-1674 (epic SIG-1666): local CLI to import course PGNs into a review JSON
// and optionally upsert them into the admin-only `course_comment_examples`
// Supabase table. Never commit the generated JSON or course PGNs to git.
//
// Usage:
//   node --import ./scripts/test-resolve.mjs scripts/course-chapter/import-examples.mjs \
//     /path/to/pgn-folder --language en --side black --course caro-kann-en \
//     --out /tmp/caro-kann-examples.json [--upsert]

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { createClient } from "@supabase/supabase-js";
import { importExamplesFromPgn } from "../../src/lib/courses/ai-chapter/example-import.ts";

function parseArgs(argv) {
  const args = {
    inputPath: null,
    language: null,
    side: null,
    course: null,
    outPath: null,
    upsert: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--language" && argv[i + 1]) {
      args.language = argv[++i];
    } else if (token === "--side" && argv[i + 1]) {
      args.side = argv[++i];
    } else if (token === "--course" && argv[i + 1]) {
      args.course = argv[++i];
    } else if (token === "--out" && argv[i + 1]) {
      args.outPath = argv[++i];
    } else if (token === "--upsert") {
      args.upsert = true;
    } else if (!token.startsWith("-") && !args.inputPath) {
      args.inputPath = token;
    }
  }
  return args;
}

export function collectPgnFiles(inputPath) {
  const full = resolve(inputPath);
  if (!existsSync(full)) {
    throw new Error(`Path not found: ${full}`);
  }
  const st = statSync(full);
  if (st.isFile()) {
    return [full];
  }
  return readdirSync(full)
    .filter((name) => name.toLowerCase().endsWith(".pgn"))
    .sort()
    .map((name) => join(full, name));
}

export function importExamplesFromPath({ inputPath, language, side, sourceCourse }) {
  const files = collectPgnFiles(inputPath);
  const examples = [];
  const dropped = [];

  for (const filePath of files) {
    let result;
    try {
      const pgnText = readFileSync(filePath, "utf8");
      result = importExamplesFromPgn(pgnText, {
        language,
        side,
        sourceCourse,
        fileLabel: basename(filePath),
      });
    } catch (error) {
      throw new Error(
        `Failed to import ${filePath}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    examples.push(...result.examples);
    dropped.push(...result.dropped);
  }

  const byKind = {};
  for (const ex of examples) {
    byKind[ex.kind] = (byKind[ex.kind] ?? 0) + 1;
  }

  return {
    summary: {
      files: files.length,
      imported: examples.length,
      dropped: dropped.length,
      byKind,
    },
    examples,
    dropped,
  };
}

export async function upsertExamplesToSupabase(examples, env = process.env) {
  const url = env.SUPABASE_URL?.trim() || env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !serviceKey) {
    throw new Error(
      "Missing SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL) and SUPABASE_SERVICE_ROLE_KEY for --upsert",
    );
  }

  const supabase = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // One row per (source_course, source_ref): Postgres rejects an upsert batch
  // that touches the same conflict key twice, so the last duplicate wins.
  const rowsByKey = new Map();
  for (const ex of examples) {
    rowsByKey.set(`${ex.sourceCourse}\u0000${ex.sourceRef}`, ex);
  }
  const rows = [...rowsByKey.values()].map((ex) => ({
    language: ex.language,
    kind: ex.kind,
    side: ex.side,
    text: ex.text,
    source_course: ex.sourceCourse,
    source_ref: ex.sourceRef,
  }));

  const chunkSize = 200;
  let upserted = 0;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const batch = rows.slice(i, i + chunkSize);
    const { error } = await supabase
      .from("course_comment_examples")
      .upsert(batch, { onConflict: "source_course,source_ref" });
    if (error) {
      throw new Error(`Supabase upsert failed at batch ${i}: ${error.message}`);
    }
    upserted += batch.length;
  }
  return upserted;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.inputPath || !args.language || !args.side) {
    console.error(
      "Usage: import-examples.mjs <pgn-folder-or-file> --language <en|pt-br> --side <white|black> [--course <name>] [--out <file.json>] [--upsert]",
    );
    process.exit(1);
  }
  if (args.language !== "en" && args.language !== "pt-br") {
    console.error(`Invalid --language: ${args.language} (expected "en" or "pt-br")`);
    process.exit(1);
  }
  if (args.side !== "white" && args.side !== "black") {
    console.error(`Invalid --side: ${args.side} (expected "white" or "black")`);
    process.exit(1);
  }

  const sourceCourse = args.course ?? basename(resolve(args.inputPath));
  const result = importExamplesFromPath({
    inputPath: args.inputPath,
    language: args.language,
    side: args.side,
    sourceCourse,
  });

  if (args.outPath) {
    writeFileSync(resolve(args.outPath), JSON.stringify(result, null, 2), "utf8");
    console.log(`Wrote review JSON to ${resolve(args.outPath)}`);
  }

  console.log(JSON.stringify(result.summary, null, 2));

  if (args.upsert) {
    const count = await upsertExamplesToSupabase(result.examples);
    console.log(`Upserted ${count} examples into public.course_comment_examples`);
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
