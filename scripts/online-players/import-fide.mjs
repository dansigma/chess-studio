import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createClient } from "@supabase/supabase-js";
import { importFideStream, parseFideImportArgs } from "./fide-import.mjs";

function printUsage() {
  console.log(`Usage: node scripts/online-players/import-fide.mjs <path-to-xml-or-zip> [options]

Options:
  --list-month YYYY-MM   Register month to store in list_month (default: current UTC month)
  --limit N              Import at most N players
  --dry-run              Parse and count without writing to Supabase
  -h, --help             Show this help message

Required environment variables (unless --dry-run):
  SUPABASE_URL
  SUPABASE_SERVICE_ROLE_KEY`);
}

function openInputStream(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext !== ".zip") {
    return {
      stream: fs.createReadStream(filePath),
      cleanup: () => {},
      waitForClose: async () => {},
    };
  }

  let killedEarly = false;
  let stderr = "";
  const child = spawn("unzip", ["-p", "--", filePath], {
    stdio: ["ignore", "pipe", "pipe"],
  });

  child.stderr.on("data", (chunk) => {
    stderr += chunk.toString();
  });

  const exitPromise = new Promise((resolve, reject) => {
    child.on("error", (err) => {
      reject(new Error(`Failed to spawn unzip: ${err.message}`));
    });
    child.on("close", (code) => {
      if (killedEarly || code === 0) {
        resolve();
      } else {
        reject(new Error(`unzip -p exited with code ${code}: ${stderr.trim() || "unknown error"}`));
      }
    });
  });

  return {
    stream: child.stdout,
    cleanup: () => {
      killedEarly = true;
      child.stdout.destroy();
      child.kill("SIGTERM");
    },
    waitForClose: () => exitPromise,
  };
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  const options = parseFideImportArgs(argv);
  if (options.help) {
    printUsage();
    return;
  }
  if (!options.filePath) {
    printUsage();
    throw new Error("Missing required <path> argument.");
  }
  if (!fs.existsSync(options.filePath)) {
    throw new Error(`Input file not found: ${options.filePath}`);
  }

  let upsertBatch = async () => {};
  if (!options.dryRun) {
    const supabaseUrl = env.SUPABASE_URL?.trim();
    const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
    if (!supabaseUrl || !serviceRoleKey) {
      throw new Error("Missing required environment variables: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY");
    }
    const supabase = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    upsertBatch = async (rows) => {
      const { error } = await supabase
        .from("fide_players")
        .upsert(rows, { onConflict: "fide_id" });
      if (error) {
        throw new Error(`fide_players upsert failed: ${error.message}`);
      }
    };
  }

  const input = openInputStream(options.filePath);
  const summary = await importFideStream({
    stream: input.stream,
    listMonth: options.listMonth,
    upsertBatch,
    dryRun: options.dryRun,
    limit: options.limit,
    onLimitReached: input.cleanup,
  });
  await input.waitForClose();

  console.log("Done:", JSON.stringify({ ...summary, listMonth: options.listMonth, dryRun: options.dryRun }));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    await main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
