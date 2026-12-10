import { createWriteStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { pathToFileURL } from "node:url";
import { createClient } from "@supabase/supabase-js";
import { openLines, zstdLines } from "../opening-book/build-book.mjs";
import {
  LICHESS_BATCH_SIZE,
  QUEUE_UPSERT_BATCH_SIZE,
  USER_AGENT,
  fetchWithRetry,
  filterOptedOut,
  lichessUserToRow,
  loadOptouts,
} from "./lib.mjs";
import {
  LICHESS_BROADCAST_LIST_URL,
  LICHESS_GAMES_EXPORT_URL,
  LICHESS_USERS_URL,
  collectBroadcastRecords,
  expandMonthsSpec,
  groupRecordsByUsername,
  parseNdjsonGames,
  partitionByExistingFide,
  planBroadcastLinks,
  selectBroadcastUrls,
} from "./broadcast-links.mjs";

const DB_BATCH_SIZE = 500;
const REPORT_SAMPLE_LIMIT = 50;

function printUsage() {
  console.log(`Usage: node scripts/online-players/link-broadcasts.mjs [options]

Options:
  --months SPEC   Month or range from Lichess broadcast dumps (e.g. 2026-01..2026-11)
  --file PATH     Local broadcast PGN file (.pgn or .pgn.zst); may be repeated
  --dry-run       Compute links and print report without writing to Supabase
  -h, --help      Show this help message

Required environment variables:
  SUPABASE_URL
  SUPABASE_SERVICE_ROLE_KEY`);
}

export function parseBroadcastArgs(argv) {
  const options = {
    months: null,
    files: [],
    dryRun: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      options.help = true;
      continue;
    }
    if (arg === "--dry-run") {
      options.dryRun = true;
      continue;
    }
    if (arg === "--months") {
      const value = argv[++i];
      if (!value) {
        throw new Error("Missing value for --months (expected e.g. 2026-01..2026-11).");
      }
      options.months = expandMonthsSpec(value);
      continue;
    }
    if (arg === "--file") {
      const value = argv[++i];
      if (!value) {
        throw new Error("Missing value for --file.");
      }
      options.files.push(value);
      continue;
    }
    throw new Error(`Unknown argument: ${arg}`);
  }

  if (!options.help && !options.months && options.files.length === 0) {
    throw new Error("Specify --months <YYYY-MM..YYYY-MM> or --file <path.pgn.zst|.pgn>.");
  }

  return options;
}

export function createBroadcastDb(supabase) {
  return {
    async fetchOptouts() {
      const rows = [];
      const pageSize = 1000;
      let offset = 0;

      while (true) {
        const { data, error } = await supabase
          .from("online_player_optouts")
          .select("source, username, player_id")
          .order("source", { ascending: true })
          .order("username", { ascending: true })
          .range(offset, offset + pageSize - 1);
        if (error) {
          throw new Error(`fetchOptouts: ${error.message}`);
        }
        if (!data || data.length === 0) break;

        rows.push(...data);
        if (data.length < pageSize) break;
        offset += pageSize;
      }

      return rows;
    },
    async fetchExistingFideIds(fideIds) {
      const existing = new Set();
      for (let i = 0; i < fideIds.length; i += DB_BATCH_SIZE) {
        const batch = fideIds.slice(i, i + DB_BATCH_SIZE);
        const { data, error } = await supabase
          .from("fide_players")
          .select("fide_id")
          .in("fide_id", batch);
        if (error) {
          throw new Error(`fetchExistingFideIds: ${error.message}`);
        }
        for (const row of data ?? []) {
          existing.add(Number(row.fide_id));
        }
      }
      return existing;
    },

    async fetchExistingOnlineUsernames(usernames) {
      const existing = new Set();
      for (let i = 0; i < usernames.length; i += DB_BATCH_SIZE) {
        const batch = usernames.slice(i, i + DB_BATCH_SIZE);
        const { data, error } = await supabase
          .from("online_players")
          .select("username")
          .eq("source", "lichess")
          .in("username", batch);
        if (error) {
          throw new Error(`fetchExistingOnlineUsernames: ${error.message}`);
        }
        for (const row of data ?? []) {
          existing.add(row.username);
        }
      }
      return existing;
    },

    async upsertOnlinePlayers(rows) {
      for (let i = 0; i < rows.length; i += DB_BATCH_SIZE) {
        const batch = rows.slice(i, i + DB_BATCH_SIZE);
        const { error } = await supabase
          .from("online_players")
          .upsert(batch, { onConflict: "source,username" });
        if (error) {
          throw new Error(`upsertOnlinePlayers: ${error.message}`);
        }
      }
    },

    async fetchExistingLinks(usernames) {
      const map = new Map();
      for (let i = 0; i < usernames.length; i += DB_BATCH_SIZE) {
        const batch = usernames.slice(i, i + DB_BATCH_SIZE);
        const { data, error } = await supabase
          .from("online_player_fide_links")
          .select("username, fide_id, method")
          .eq("source", "lichess")
          .in("username", batch);
        if (error) {
          throw new Error(`fetchExistingLinks: ${error.message}`);
        }
        for (const row of data ?? []) {
          map.set(row.username, { fide_id: Number(row.fide_id), method: row.method });
        }
      }
      return map;
    },

    async upsertLinks(links) {
      for (let i = 0; i < links.length; i += DB_BATCH_SIZE) {
        const batch = links.slice(i, i + DB_BATCH_SIZE);
        const { error } = await supabase
          .from("online_player_fide_links")
          .upsert(batch, { onConflict: "source,username" });
        if (error) {
          throw new Error(`upsertLinks: ${error.message}`);
        }
      }
    },

    async enqueuePlayers(rows) {
      for (let i = 0; i < rows.length; i += QUEUE_UPSERT_BATCH_SIZE) {
        const batch = rows.slice(i, i + QUEUE_UPSERT_BATCH_SIZE);
        const { error } = await supabase
          .from("online_player_queue")
          .upsert(batch, { onConflict: "source,username", ignoreDuplicates: true });
        if (error) {
          throw new Error(`enqueuePlayers: ${error.message}`);
        }
      }
    },
  };
}

export async function fetchGamesByIds(gameIds, { fetchFn, sleep, log }) {
  const uniqueIds = [...new Set(gameIds)];
  const gamesById = new Map();

  for (let i = 0; i < uniqueIds.length; i += LICHESS_BATCH_SIZE) {
    const batch = uniqueIds.slice(i, i + LICHESS_BATCH_SIZE);
    const response = await fetchWithRetry(
      fetchFn,
      LICHESS_GAMES_EXPORT_URL,
      {
        method: "POST",
        headers: {
          Accept: "application/x-ndjson",
          "Content-Type": "text/plain",
          "User-Agent": USER_AGENT,
        },
        body: batch.join(","),
      },
      { sleep, log },
    );

    if (!response.ok) {
      throw new Error(`Lichess games export failed with HTTP ${response.status}`);
    }
    const text = await response.text();
    const batchMap = parseNdjsonGames(text);
    for (const [id, game] of batchMap) {
      gamesById.set(id, game);
    }
  }

  return gamesById;
}

export async function fetchLichessUsers(usernames, { fetchFn, sleep, log, nowIso }) {
  const uniqueUsernames = [...new Set(usernames)];
  const activeRows = [];
  const closedOrMissing = [];

  for (let i = 0; i < uniqueUsernames.length; i += LICHESS_BATCH_SIZE) {
    const batch = uniqueUsernames.slice(i, i + LICHESS_BATCH_SIZE);
    const response = await fetchWithRetry(
      fetchFn,
      LICHESS_USERS_URL,
      {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "text/plain",
          "User-Agent": USER_AGENT,
        },
        body: batch.join(","),
      },
      { sleep, log },
    );

    if (!response.ok) {
      throw new Error(`Lichess /api/users failed with HTTP ${response.status}`);
    }

    const payload = await response.json();
    const returnedByUsername = new Map();
    for (const user of Array.isArray(payload) ? payload : []) {
      const row = lichessUserToRow(user, nowIso);
      if (row) {
        returnedByUsername.set(row.username, row);
      }
    }

    for (const username of batch) {
      const row = returnedByUsername.get(username);
      if (!row) {
        closedOrMissing.push({ username, reason: "missing" });
      } else if (row.status !== "active") {
        closedOrMissing.push({ username, reason: "disabled" });
      } else {
        activeRows.push(row);
      }
    }
  }

  return { activeRows, closedOrMissing };
}

async function* streamDumpFromUrl(url, { fetchFn, sleep, log, openZstdLines }) {
  const dir = await mkdtemp(join(tmpdir(), "lichess-broadcast-"));
  const filePath = join(dir, "dump.pgn.zst");
  try {
    const response = await fetchWithRetry(
      fetchFn,
      url,
      { headers: { "User-Agent": USER_AGENT } },
      { sleep, log },
    );
    if (!response.ok) {
      throw new Error(`Failed to download ${url}: HTTP ${response.status}`);
    }
    if (!response.body) {
      throw new Error(`Empty response body for ${url}`);
    }
    const readable = typeof response.body.getReader === "function" ? Readable.fromWeb(response.body) : response.body;
    await pipeline(readable, createWriteStream(filePath));
    yield* openZstdLines(filePath);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function runBroadcastLinksJob({
  options,
  db,
  fetchFn = fetch,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  log = console.log,
  openFileLines = openLines,
  openZstdLines = zstdLines,
  now = () => new Date(),
}) {
  const optouts = await loadOptouts(db);
  const allRecords = [];
  let totalGames = 0;
  let lichessGames = 0;

  for (const filePath of options.files ?? []) {
    log(`Reading local broadcast PGN: ${filePath}`);
    const parsed = await collectBroadcastRecords(openFileLines(filePath));
    totalGames += parsed.totalGames;
    lichessGames += parsed.lichessGames;
    allRecords.push(...parsed.records);
  }

  if (options.months && options.months.length > 0) {
    const listResponse = await fetchWithRetry(
      fetchFn,
      LICHESS_BROADCAST_LIST_URL,
      { headers: { "User-Agent": USER_AGENT } },
      { sleep, log },
    );
    if (!listResponse.ok) {
      throw new Error(`Failed to fetch broadcast list: HTTP ${listResponse.status}`);
    }
    const listText = await listResponse.text();
    const { urls, missingMonths } = selectBroadcastUrls(listText, options.months);
    if (missingMonths.length > 0) {
      log(`Months not found in broadcast list.txt: ${missingMonths.join(", ")}`);
    }
    for (const { month, url } of urls) {
      log(`Streaming broadcast dump ${month}: ${url}`);
      const parsed = await collectBroadcastRecords(
        streamDumpFromUrl(url, { fetchFn, sleep, log, openZstdLines }),
      );
      totalGames += parsed.totalGames;
      lichessGames += parsed.lichessGames;
      allRecords.push(...parsed.records);
    }
  }

  const gameIds = allRecords.map((r) => r.gameId);
  const gamesById = gameIds.length > 0 ? await fetchGamesByIds(gameIds, { fetchFn, sleep, log }) : new Map();

  const grouped = groupRecordsByUsername(allRecords, gamesById);
  const existingFideIds =
    grouped.candidates.length > 0
      ? await db.fetchExistingFideIds([...new Set(grouped.candidates.map((c) => c.fideId))])
      : new Set();
  const { validCandidates: allValidCandidates, missingFideIds } = partitionByExistingFide(
    grouped.candidates,
    existingFideIds,
  );
  const validCandidates = filterOptedOut(allValidCandidates, optouts);

  const candidateUsernames = validCandidates.map((c) => c.username);
  const existingOnlineUsernames =
    candidateUsernames.length > 0 ? await db.fetchExistingOnlineUsernames(candidateUsernames) : new Set();

  const missingOnlineUsernames = candidateUsernames.filter((u) => !existingOnlineUsernames.has(u));
  let fetchedOnlineRows = [];
  let closedOrMissingAccounts = [];
  if (missingOnlineUsernames.length > 0) {
    const nowIso = now().toISOString();
    const fetched = await fetchLichessUsers(missingOnlineUsernames, { fetchFn, sleep, log, nowIso });
    fetchedOnlineRows = filterOptedOut(fetched.activeRows, optouts);
    closedOrMissingAccounts = fetched.closedOrMissing;
    if (!options.dryRun && fetchedOnlineRows.length > 0) {
      await db.upsertOnlinePlayers(fetchedOnlineRows);
    }
  }

  const closedOrMissingSet = new Set(closedOrMissingAccounts.map((item) => item.username));
  const linkableCandidates = validCandidates.filter((c) => !closedOrMissingSet.has(c.username));

  const existingLinks =
    linkableCandidates.length > 0
      ? await db.fetchExistingLinks(linkableCandidates.map((c) => c.username))
      : new Map();
  const plan = planBroadcastLinks(linkableCandidates, existingLinks);
  plan.linksToUpsert = filterOptedOut(plan.linksToUpsert, optouts);
  plan.rowsToQueue = filterOptedOut(plan.rowsToQueue, optouts);

  if (!options.dryRun) {
    if (plan.linksToUpsert.length > 0) {
      await db.upsertLinks(plan.linksToUpsert);
    }
    if (plan.rowsToQueue.length > 0) {
      await db.enqueuePlayers(plan.rowsToQueue);
    }
  }

  const summary = {
    totalGames,
    lichessGames,
    recordsCollected: allRecords.length,
    anonymousSkipped: grouped.anonymousSkipped,
    missingGames: grouped.missingGames,
    candidates: grouped.candidates.length,
    optedOutSkipped: allValidCandidates.length - validCandidates.length,
    conflicts: grouped.conflicts.length,
    missingFideIds: missingFideIds.length,
    fetchedProfiles: fetchedOnlineRows.length,
    closedOrMissingAccounts: closedOrMissingAccounts.length,
    skippedConfirmed: plan.skippedConfirmed.length,
    replacedAutoLinks: plan.replacedAutoLinks.length,
    alreadyLinkedSameFide: plan.alreadyLinkedSameFide,
    linksWritten: options.dryRun ? 0 : plan.linksToUpsert.length,
    linksPlanned: plan.linksToUpsert.length,
    queued: options.dryRun ? 0 : plan.rowsToQueue.length,
    queuedPlanned: plan.rowsToQueue.length,
  };

  log(`${options.dryRun ? "[dry-run] " : ""}Broadcast link summary:`, JSON.stringify(summary));

  if (grouped.conflicts.length > 0) {
    log(`Conflicts (${grouped.conflicts.length} accounts with multiple FIDE ids, not linked):`);
    for (const item of grouped.conflicts.slice(0, REPORT_SAMPLE_LIMIT)) {
      log(`  ${item.username}: FIDE ids [${item.fideIds.join(", ")}] (games: ${item.gameIds.join(", ")})`);
    }
  }
  if (missingFideIds.length > 0) {
    log(`Missing FIDE ids (${missingFideIds.length} not in fide_players, skipped):`);
    for (const item of missingFideIds.slice(0, REPORT_SAMPLE_LIMIT)) {
      log(`  ${item.username}: FIDE ${item.fideId} (${item.pgnNames.join(" / ")})`);
    }
  }
  if (closedOrMissingAccounts.length > 0) {
    log(`Closed or missing Lichess accounts (${closedOrMissingAccounts.length}, skipped):`);
    for (const item of closedOrMissingAccounts.slice(0, REPORT_SAMPLE_LIMIT)) {
      log(`  ${item.username} (${item.reason})`);
    }
  }
  if (plan.replacedAutoLinks.length > 0) {
    log(`Replaced auto links (${plan.replacedAutoLinks.length}):`);
    for (const item of plan.replacedAutoLinks.slice(0, REPORT_SAMPLE_LIMIT)) {
      log(`  ${item.username}: ${item.oldMethod} ${item.oldFideId} -> broadcast ${item.newFideId}`);
    }
  }

  return {
    summary,
    conflicts: grouped.conflicts,
    missingFideIds,
    closedOrMissingAccounts,
    replacedAutoLinks: plan.replacedAutoLinks,
    skippedConfirmed: plan.skippedConfirmed,
  };
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  const options = parseBroadcastArgs(argv);
  if (options.help) {
    printUsage();
    return;
  }

  const supabaseUrl = env.SUPABASE_URL?.trim();
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error("Missing required environment variables: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY");
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const db = createBroadcastDb(supabase);

  await runBroadcastLinksJob({
    options,
    db,
    fetchFn: fetch,
    log: console.log,
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    await main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
