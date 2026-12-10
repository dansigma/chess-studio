import { pathToFileURL } from "node:url";
import { createClient } from "@supabase/supabase-js";
import {
  FIDE_TITLES,
  NATIONAL_TITLES,
  buildFideWordIndex,
  extractNameWords,
  findCandidateFidePlayers,
  chesscomCountryToIso,
  isoToFideFederations,
  matchAccount,
} from "./fide-match.mjs";
import { filterOptedOut, loadOptouts } from "./lib.mjs";

const ELIGIBLE_TITLES = [...FIDE_TITLES, ...NATIONAL_TITLES];
const PAGE_SIZE = 1000;
const UPSERT_BATCH_SIZE = 500;
const AMBIGUOUS_SAMPLE_LIMIT = 20;

function printUsage() {
  console.log(`Usage: node scripts/online-players/match-fide.mjs [options]

Options:
  --limit N     Process at most N candidate online accounts
  --dry-run     Compute matches and print summary without writing to Supabase
  -h, --help    Show this help message

Required environment variables:
  SUPABASE_URL
  SUPABASE_SERVICE_ROLE_KEY`);
}

export function parseMatchArgs(argv) {
  const options = {
    dryRun: false,
    limit: null,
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
    if (arg === "--limit") {
      const raw = argv[++i];
      const parsed = Number(raw);
      if (!Number.isInteger(parsed) || parsed <= 0) {
        throw new Error(`Invalid --limit value: ${raw ?? "(missing)"}. Expected a positive integer.`);
      }
      options.limit = parsed;
      continue;
    }
    throw new Error(`Unknown argument: ${arg}`);
  }

  return options;
}

export function createMatchDb(supabase) {
  return {
    async fetchOptouts() {
      const rows = [];
      let offset = 0;

      while (true) {
        const { data, error } = await supabase
          .from("online_player_optouts")
          .select("source, username, player_id")
          .order("source", { ascending: true })
          .order("username", { ascending: true })
          .range(offset, offset + PAGE_SIZE - 1);

        if (error) {
          throw new Error(`fetchOptouts: ${error.message}`);
        }
        if (!data || data.length === 0) break;

        rows.push(...data);
        if (data.length < PAGE_SIZE) break;
        offset += PAGE_SIZE;
      }

      return rows;
    },
    async fetchCandidateAccounts(limit = null) {
      const accounts = [];
      let offset = 0;

      while (limit === null || accounts.length < limit) {
        const take = limit === null ? PAGE_SIZE : Math.min(PAGE_SIZE, limit - accounts.length);
        const { data, error } = await supabase
          .from("online_players")
          .select("source, username, player_id, name, title, country, status")
          .eq("source", "chesscom")
          .eq("status", "active")
          .in("title", ELIGIBLE_TITLES)
          .not("name", "is", null)
          .not("country", "is", null)
          .order("username", { ascending: true })
          .range(offset, offset + take - 1);

        if (error) {
          throw new Error(`fetchCandidateAccounts: ${error.message}`);
        }
        if (!data || data.length === 0) break;

        accounts.push(...data);
        if (data.length < take) break;
        offset += take;
      }

      return accounts;
    },

    async fetchConfirmedLinkKeys() {
      const keys = new Set();
      let offset = 0;

      while (true) {
        const { data, error } = await supabase
          .from("online_player_fide_links")
          .select("source, username")
          .eq("method", "confirmed")
          .order("source", { ascending: true })
          .order("username", { ascending: true })
          .range(offset, offset + PAGE_SIZE - 1);

        if (error) {
          throw new Error(`fetchConfirmedLinkKeys: ${error.message}`);
        }
        if (!data || data.length === 0) break;

        for (const row of data) {
          keys.add(`${row.source}:${row.username}`);
        }
        if (data.length < PAGE_SIZE) break;
        offset += PAGE_SIZE;
      }

      return keys;
    },

    async fetchFideByFederation(federation) {
      // Keyset pagination on fide_id, served by fide_players_federation_idx.
      const rows = [];
      let lastId = null;

      while (true) {
        let query = supabase
          .from("fide_players")
          .select("fide_id, name, federation, title")
          .eq("federation", federation);
        if (lastId !== null) query = query.gt("fide_id", lastId);
        const { data, error } = await query
          .order("fide_id", { ascending: true })
          .limit(PAGE_SIZE);

        if (error) {
          throw new Error(`fetchFideByFederation(${federation}): ${error.message}`);
        }
        if (!data || data.length === 0) break;

        rows.push(...data);
        if (data.length < PAGE_SIZE) break;
        lastId = data[data.length - 1].fide_id;
      }

      return rows;
    },

    async upsertLinks(links) {
      for (let i = 0; i < links.length; i += UPSERT_BATCH_SIZE) {
        const batch = links.slice(i, i + UPSERT_BATCH_SIZE);
        const { error } = await supabase
          .from("online_player_fide_links")
          .upsert(batch, { onConflict: "source,username" });
        if (error) {
          throw new Error(`upsertLinks: ${error.message}`);
        }
      }
    },
  };
}

export async function runMatchJob({ db, dryRun = false, limit = null, log = console.log }) {
  const optouts = await loadOptouts(db);
  const allAccounts = await db.fetchCandidateAccounts(limit);
  const accounts = filterOptedOut(allAccounts, optouts);
  const confirmedKeys = await db.fetchConfirmedLinkKeys();

  const federationsNeeded = new Set();
  for (const account of accounts) {
    if (!account.country) continue;
    for (const fed of isoToFideFederations(chesscomCountryToIso(account.country))) {
      federationsNeeded.add(fed);
    }
  }

  const fideByFed = new Map();
  for (const fed of federationsNeeded) {
    const players = await db.fetchFideByFederation(fed);
    if (players.length > 0) {
      fideByFed.set(fed, buildFideWordIndex(players));
    }
  }

  const counts = {
    accounts: accounts.length,
    skippedOptedOut: allAccounts.length - accounts.length,
    skippedConfirmed: 0,
    ineligible: 0,
    matchedTitledAuto: 0,
    matchedNationalAuto: 0,
    ambiguous: 0,
    unmatched: 0,
  };
  const ambiguousSample = [];
  const linksToUpsert = [];

  for (const account of accounts) {
    if (confirmedKeys.has(`${account.source}:${account.username}`)) {
      counts.skippedConfirmed += 1;
      continue;
    }

    const accountWords = extractNameWords(account.name);
    const candidates = [];
    for (const fed of isoToFideFederations(chesscomCountryToIso(account.country))) {
      const index = fideByFed.get(fed);
      if (index) {
        candidates.push(...findCandidateFidePlayers(index, accountWords));
      }
    }

    const result = matchAccount(account, candidates);
    if (result.status === "ineligible") {
      counts.ineligible += 1;
    } else if (result.status === "matched") {
      if (result.method === "titled-auto") {
        counts.matchedTitledAuto += 1;
      } else if (result.method === "national-auto") {
        counts.matchedNationalAuto += 1;
      }
      linksToUpsert.push({
        source: account.source,
        username: account.username,
        fide_id: result.match.fide_id,
        method: result.method,
      });
    } else if (result.status === "ambiguous") {
      counts.ambiguous += 1;
      if (ambiguousSample.length < AMBIGUOUS_SAMPLE_LIMIT) {
        ambiguousSample.push({
          username: account.username,
          title: account.title,
          country: account.country,
          name: account.name,
          candidateCount: result.matches.length,
          candidates: result.matches.slice(0, 5).map((m) => `${m.fide_id}:${m.name}`),
        });
      }
    } else {
      counts.unmatched += 1;
    }
  }

  const keptLinks = filterOptedOut(linksToUpsert, optouts);
  if (!dryRun && keptLinks.length > 0) {
    await db.upsertLinks(keptLinks);
  }

  log(
    `${dryRun ? "[dry-run] " : ""}FIDE match summary:`,
    JSON.stringify(counts),
  );
  if (ambiguousSample.length > 0) {
    log("Ambiguous sample:");
    for (const item of ambiguousSample) {
      log(`  ${item.username} (${item.title}, ${item.country}, "${item.name}") -> ${item.candidateCount} fits: ${item.candidates.join(" | ")}`);
    }
  }

  return { counts, ambiguousSample, upserted: dryRun ? 0 : keptLinks.length };
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  const options = parseMatchArgs(argv);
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
  const db = createMatchDb(supabase);

  await runMatchJob({
    db,
    dryRun: options.dryRun,
    limit: options.limit,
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
