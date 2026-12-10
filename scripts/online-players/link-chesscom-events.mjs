import { pathToFileURL } from "node:url";
import { createClient } from "@supabase/supabase-js";
import {
  QUEUE_UPSERT_BATCH_SIZE,
  chesscomHeaders,
  chesscomProfileToRow,
  fetchWithRetry,
  filterOptedOut,
  isOptedOut,
  loadOptouts,
} from "./lib.mjs";
import {
  findMatchingTournamentUrls,
  planEventLinks,
  playersFromRoom,
  resolveCurrentUsernames,
  validateIndexPayload,
  validateRoomPayload,
} from "./chesscom-events.mjs";

const EVENTS_BASE_URL = "https://www.chess.com/events/v1/api";
const PUBAPI_BASE_URL = "https://api.chess.com/pub";
const DEFAULT_DELAY_MS = 1000;
const DB_BATCH_SIZE = 500;
const MAX_TOURNAMENT_PROBES = 25;

function printUsage() {
  console.log(`Usage: node scripts/online-players/link-chesscom-events.mjs [options]

Options:
  --index <slug>   Chess.com events index slug (e.g. 2025-2026-titled-tuesday-grand-prix)
  --room <slug>    Single Chess.com events room slug (e.g. 2026-titled-tuesday-blitz-february-17)
  --dry-run        Fetch and plan without writing to Supabase
  -h, --help       Show this help message

Required environment variables:
  SUPABASE_URL
  SUPABASE_SERVICE_ROLE_KEY`);
}

export function parseEventLinkArgs(argv) {
  const options = {
    indexSlug: null,
    roomSlug: null,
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
    if (arg === "--index") {
      const value = argv[++i]?.trim();
      if (!value) {
        throw new Error("Missing value for --index");
      }
      options.indexSlug = value;
      continue;
    }
    if (arg === "--room") {
      const value = argv[++i]?.trim();
      if (!value) {
        throw new Error("Missing value for --room");
      }
      options.roomSlug = value;
      continue;
    }
    throw new Error(`Unknown argument: ${arg}`);
  }

  if (!options.help && !options.indexSlug && !options.roomSlug) {
    throw new Error("Either --index <slug> or --room <slug> is required");
  }

  return options;
}

async function fetchJsonStrict(fetchFn, url, init, label, retryOpts) {
  const response = await fetchWithRetry(fetchFn, url, init, retryOpts);
  if (!response.ok) {
    throw new Error(`${label} failed with HTTP ${response.status} for ${url}`);
  }
  const contentType = response.headers?.get?.("content-type") ?? "";
  if (contentType && !contentType.toLowerCase().includes("json")) {
    throw new Error(`${label} returned non-JSON content-type (${contentType}) for ${url}`);
  }
  try {
    return await response.json();
  } catch (error) {
    throw new Error(`${label} returned invalid JSON for ${url}: ${error.message}`);
  }
}

export function createEventLinkDb(supabase) {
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
          existing.add(row.fide_id);
        }
      }
      return existing;
    },

    async fetchExistingLinks(usernames) {
      const map = new Map();
      for (let i = 0; i < usernames.length; i += DB_BATCH_SIZE) {
        const batch = usernames.slice(i, i + DB_BATCH_SIZE);
        const { data, error } = await supabase
          .from("online_player_fide_links")
          .select("username, fide_id, method")
          .eq("source", "chesscom")
          .in("username", batch);
        if (error) {
          throw new Error(`fetchExistingLinks: ${error.message}`);
        }
        for (const row of data ?? []) {
          map.set(row.username, { fide_id: row.fide_id, method: row.method });
        }
      }
      return map;
    },

    async fetchExistingPlayerUsernames(usernames) {
      const existing = new Set();
      for (let i = 0; i < usernames.length; i += DB_BATCH_SIZE) {
        const batch = usernames.slice(i, i + DB_BATCH_SIZE);
        const { data, error } = await supabase
          .from("online_players")
          .select("username")
          .eq("source", "chesscom")
          .in("username", batch);
        if (error) {
          throw new Error(`fetchExistingPlayerUsernames: ${error.message}`);
        }
        for (const row of data ?? []) {
          existing.add(row.username);
        }
      }
      return existing;
    },

    async upsertPlayers(rows) {
      for (let i = 0; i < rows.length; i += DB_BATCH_SIZE) {
        const batch = rows.slice(i, i + DB_BATCH_SIZE);
        const { error } = await supabase
          .from("online_players")
          .upsert(batch, { onConflict: "source,username" });
        if (error) {
          throw new Error(`upsertPlayers: ${error.message}`);
        }
      }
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

    async applyRenames(renamesToUpsert, repointFromUsernames, currentUsername) {
      if (renamesToUpsert.length > 0) {
        const { error } = await supabase
          .from("online_player_renames")
          .upsert(renamesToUpsert, { onConflict: "source,old_username" });
        if (error) {
          throw new Error(`applyRenames upsert: ${error.message}`);
        }
      }
      if (repointFromUsernames.length > 0) {
        const { error } = await supabase
          .from("online_player_renames")
          .update({ current_username: currentUsername })
          .eq("source", "chesscom")
          .in("current_username", repointFromUsernames)
          .neq("old_username", currentUsername);
        if (error) {
          throw new Error(`applyRenames repoint: ${error.message}`);
        }
      }
    },

    async enqueuePlayers(usernames) {
      const rows = usernames.map((username) => ({
        source: "chesscom",
        username,
        reason: "event",
      }));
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

export async function runEventLinkJob({
  options,
  db,
  fetchFn = fetch,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  delayMs = DEFAULT_DELAY_MS,
  now = () => new Date().toISOString(),
  log = console.log,
}) {
  const optouts = await loadOptouts(db);
  const retryOpts = { sleep, log };
  const eventInit = {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...chesscomHeaders(),
    },
    body: "{}",
  };
  const pubInit = {
    method: "GET",
    headers: chesscomHeaders(),
  };

  let requestCount = 0;
  async function pace() {
    if (requestCount > 0 && delayMs > 0) {
      await sleep(delayMs);
    }
    requestCount += 1;
  }

  const roomSlugs = [];
  if (options.roomSlug) {
    roomSlugs.push(options.roomSlug);
  } else {
    await pace();
    const indexUrl = `${EVENTS_BASE_URL}/index/${encodeURIComponent(options.indexSlug)}`;
    const rawIndex = await fetchJsonStrict(fetchFn, indexUrl, eventInit, "Events index", retryOpts);
    const { rooms } = validateIndexPayload(rawIndex, `events index (${options.indexSlug})`);
    for (const room of rooms) {
      roomSlugs.push(room.slug);
    }
    log(`Loaded index ${options.indexSlug}: ${roomSlugs.length} rooms`);
  }

  const allObservations = [];
  let totalUnresolvedGames = 0;
  // Season indexes also list non-tournament rooms (e.g. "...-prizes-and-results");
  // skip those instead of aborting the whole run.
  const skippedRooms = [];

  for (const roomSlug of roomSlugs) {
    await pace();
    const roomUrl = `${EVENTS_BASE_URL}/room/${encodeURIComponent(roomSlug)}`;
    const rawRoom = await fetchJsonStrict(fetchFn, roomUrl, eventInit, "Events room", retryOpts);
    validateRoomPayload(rawRoom, `events room (${roomSlug})`);

    const { roomDate, games, probeUsernames } = playersFromRoom(rawRoom);
    if (!roomDate || games.length === 0) {
      log(`Skipping room ${roomSlug}: ${roomDate ? "no games" : "no valid room.startAt date"}`);
      skippedRooms.push(roomSlug);
      continue;
    }

    // A day can have more than one Titled Tuesday tournament in the PubAPI
    // (early/late), so keep probing players and loading tournaments until
    // almost every room game maps to a PubAPI game.
    const tournamentUrls = new Set();
    const pubapiGames = [];
    let mapped = resolveCurrentUsernames(games, pubapiGames);
    for (const candidate of probeUsernames.slice(0, MAX_TOURNAMENT_PROBES)) {
      if (tournamentUrls.size > 0 && mapped.unresolvedGames <= Math.floor(games.length * 0.05)) {
        break;
      }
      await pace();
      const tournamentsRes = await fetchWithRetry(
        fetchFn,
        `${PUBAPI_BASE_URL}/player/${encodeURIComponent(candidate)}/tournaments`,
        pubInit,
        retryOpts,
      );
      if (!tournamentsRes.ok) {
        continue;
      }
      const tournamentsJson = await tournamentsRes.json();
      const newUrls = findMatchingTournamentUrls(tournamentsJson, roomDate).filter((url) => !tournamentUrls.has(url));
      for (const tournamentUrl of newUrls) {
        tournamentUrls.add(tournamentUrl);
        await pace();
        const tournament = await fetchJsonStrict(fetchFn, tournamentUrl, pubInit, "PubAPI tournament", retryOpts);
        for (const roundUrl of tournament.rounds ?? []) {
          await pace();
          const round = await fetchJsonStrict(fetchFn, roundUrl, pubInit, "PubAPI round", retryOpts);
          for (const groupUrl of round.groups ?? []) {
            await pace();
            const group = await fetchJsonStrict(fetchFn, groupUrl, pubInit, "PubAPI group", retryOpts);
            if (Array.isArray(group.games)) {
              pubapiGames.push(...group.games);
            }
          }
        }
      }
      if (newUrls.length > 0) {
        mapped = resolveCurrentUsernames(games, pubapiGames);
      }
    }

    if (tournamentUrls.size === 0) {
      log(`Skipping room ${roomSlug} (${roomDate}): no matching PubAPI Titled Tuesday tournament`);
      skippedRooms.push(roomSlug);
      continue;
    }

    const { observations, unresolvedGames } = resolveCurrentUsernames(games, pubapiGames);
    allObservations.push(...observations);
    totalUnresolvedGames += unresolvedGames;
    log(`Room ${roomSlug} (${roomDate}): ${observations.length} observations, ${unresolvedGames} unresolved games`);
  }

  const candidateUsernames = [...new Set(allObservations.map((o) => o.currentUsername))];
  const candidateFideIds = [...new Set(allObservations.map((o) => o.fideId))];

  const existingFideIds = await db.fetchExistingFideIds(candidateFideIds);
  const existingLinks = await db.fetchExistingLinks(candidateUsernames);
  const existingPlayerUsernames = await db.fetchExistingPlayerUsernames(candidateUsernames);

  const missingUsernames = candidateUsernames.filter((u) => !existingPlayerUsernames.has(u));
  const playersToUpsert = [];
  const unavailableUsernames = new Set();
  // Username-opted-out accounts need no profile fetch; player_id matches are
  // filtered after the fetch below, before anything is written.
  const fetchableUsernames = missingUsernames.filter(
    (u) => !isOptedOut({ source: "chesscom", username: u }, optouts),
  );

  if (!options.dryRun) {
    for (const username of fetchableUsernames) {
      await pace();
      const profileUrl = `${PUBAPI_BASE_URL}/player/${encodeURIComponent(username)}`;
      const res = await fetchWithRetry(fetchFn, profileUrl, pubInit, retryOpts);
      if (res.status === 404 || res.status === 410) {
        unavailableUsernames.add(username);
        continue;
      }
      if (!res.ok) {
        throw new Error(`PubAPI profile failed with HTTP ${res.status} for ${profileUrl}`);
      }
      const profile = await res.json();
      playersToUpsert.push(chesscomProfileToRow(profile, username, now()));
    }

    const keptPlayers = filterOptedOut(playersToUpsert, optouts);
    // Profiles dropped only by player_id (new username, opted-out account):
    // exclude those usernames from links/queue planning too.
    const keptUsernames = new Set(keptPlayers.map((row) => row.username));
    for (const row of playersToUpsert) {
      if (!keptUsernames.has(row.username)) {
        unavailableUsernames.add(row.username);
      }
    }
    playersToUpsert.length = 0;
    playersToUpsert.push(...keptPlayers);
    if (playersToUpsert.length > 0) {
      await db.upsertPlayers(playersToUpsert);
    }
  }

  const plan = planEventLinks({
    observations: allObservations,
    existingFideIds,
    existingLinks,
    unavailableUsernames,
  });
  plan.linksToUpsert = filterOptedOut(plan.linksToUpsert, optouts);
  plan.renames = filterOptedOut(plan.renames, optouts).filter(
    (rename) =>
      !unavailableUsernames.has(rename.current_username) &&
      !unavailableUsernames.has(rename.old_username),
  );
  plan.queueUsernames = filterOptedOut(
    plan.queueUsernames.map((username) => ({ source: "chesscom", username })),
    optouts,
  ).map((row) => row.username);

  if (!options.dryRun) {
    if (plan.linksToUpsert.length > 0) {
      await db.upsertLinks(plan.linksToUpsert);
    }

    const renamesByCurrent = new Map();
    for (const rename of plan.renames) {
      if (!renamesByCurrent.has(rename.current_username)) {
        renamesByCurrent.set(rename.current_username, []);
      }
      renamesByCurrent.get(rename.current_username).push(rename);
    }
    for (const [currentUsername, group] of renamesByCurrent.entries()) {
      await db.applyRenames(
        group,
        group.map((r) => r.old_username),
        currentUsername,
      );
    }

    if (plan.queueUsernames.length > 0) {
      await db.enqueuePlayers(plan.queueUsernames);
    }
  }

  const summary = {
    dryRun: options.dryRun,
    rooms: roomSlugs.length,
    skippedRooms,
    observations: allObservations.length,
    unresolvedGames: totalUnresolvedGames,
    persons: plan.personCount,
    missingProfilesFetched: options.dryRun ? 0 : playersToUpsert.length,
    missingProfilesPlanned: options.dryRun ? missingUsernames.length : 0,
    linksUpserted: plan.linksToUpsert.length,
    renamesUpserted: plan.renames.length,
    queued: plan.queueUsernames.length,
    replacedLinks: plan.replacedLinks.length,
    skippedConfirmed: plan.skippedConfirmed,
    skippedMissingFide: plan.skippedMissingFide.length,
    skippedUnavailable: plan.skippedUnavailable.length,
    conflicts: plan.conflicts.length,
  };

  log(`${options.dryRun ? "[dry-run] " : ""}Event link summary:`, JSON.stringify(summary));

  for (const item of plan.replacedLinks) {
    log(
      `Replaced link: ${item.username} (${item.oldMethod} ${item.oldFideId} -> chesscom-event ${item.newFideId})`,
    );
  }
  for (const item of plan.conflicts) {
    log(`Conflict (skipped): ${item.username} has multiple FIDE ids: ${item.fideIds.join(", ")}`);
  }
  for (const item of plan.skippedMissingFide) {
    log(`Missing FIDE id (skipped): ${item.username} -> ${item.fideId}`);
  }
  for (const item of plan.skippedUnavailable) {
    log(`Unavailable Chess.com account (skipped): ${item.username} -> ${item.fideId}`);
  }

  return { summary, plan };
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  const options = parseEventLinkArgs(argv);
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
  const db = createEventLinkDb(supabase);

  await runEventLinkJob({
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
