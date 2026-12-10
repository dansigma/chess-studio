export const CHESSCOM_TITLED_CODES = [
  "GM",
  "WGM",
  "IM",
  "WIM",
  "FM",
  "WFM",
  "NM",
  "WNM",
  "CM",
  "WCM",
];

export const USER_AGENT = "XadrezDigital/1.0 (+https://xadrez.digital)";
export const LICHESS_BATCH_SIZE = 300;
export const DEFAULT_REFRESH_DAYS = 30;
export const DEFAULT_RETRY_AFTER_SECONDS = 60;
export const DEFAULT_5XX_RETRIES = 3;
export const DEFAULT_429_RETRIES = 8;
export const QUEUE_UPSERT_BATCH_SIZE = 500;
const USERNAME_RE = /^[A-Za-z0-9_-]{2,30}$/;
// A hung request would stall the serial queue for hours; abort and retry instead.
export const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;

export function chesscomHeaders() {
  return {
    Accept: "application/json",
    "User-Agent": USER_AGENT,
  };
}

export function lichessHeaders() {
  return {
    Accept: "application/json",
    "User-Agent": USER_AGENT,
  };
}

export function trimToNull(value) {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function iso2OrNull(value) {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return /^[A-Za-z]{2}$/.test(trimmed) ? trimmed.toUpperCase() : null;
}

export function countryFromChesscomUrl(url) {
  if (typeof url !== "string") {
    return null;
  }
  const match = url.trim().match(/\/([A-Za-z]{2})\/?$/);
  return match ? match[1].toUpperCase() : null;
}

export function epochSecondsToIso(seconds) {
  if (typeof seconds !== "number" || !Number.isFinite(seconds)) {
    return null;
  }
  return new Date(seconds * 1000).toISOString();
}

export function epochMsToIso(ms) {
  if (typeof ms !== "number" || !Number.isFinite(ms)) {
    return null;
  }
  return new Date(ms).toISOString();
}

export function toDateOnly(isoOrDate) {
  if (!isoOrDate) {
    return null;
  }
  const date = new Date(isoOrDate);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return date.toISOString().slice(0, 10);
}

/**
 * Maps a Chess.com `/pub/player/{username}` JSON payload to an `online_players` row.
 */
export function chesscomProfileToRow(profile, fallbackUsername, nowIso) {
  const displayUsername = trimToNull(profile?.username) ?? fallbackUsername;
  const username = displayUsername.toLowerCase();
  const playerId =
    typeof profile?.player_id === "number" && Number.isFinite(profile.player_id)
      ? profile.player_id
      : null;

  return {
    source: "chesscom",
    username,
    display_username: displayUsername,
    player_id: playerId,
    name: trimToNull(profile?.name),
    title: trimToNull(profile?.title),
    country: countryFromChesscomUrl(profile?.country),
    status: "active",
    last_online: epochSecondsToIso(profile?.last_online),
    fetched_at: nowIso,
  };
}

/**
 * Maps a Lichess `/api/users` item to an `online_players` row.
 */
export function lichessUserToRow(user, nowIso) {
  const rawId = trimToNull(user?.id) ?? trimToNull(user?.username);
  if (!rawId) {
    return null;
  }
  const username = rawId.toLowerCase();
  const displayUsername = trimToNull(user?.username) ?? rawId;

  return {
    source: "lichess",
    username,
    display_username: displayUsername,
    player_id: null,
    name: trimToNull(user?.profile?.realName),
    title: trimToNull(user?.title),
    country: iso2OrNull(user?.profile?.flag),
    status: user?.disabled === true ? "unavailable" : "active",
    last_online: epochMsToIso(user?.seenAt),
    fetched_at: nowIso,
  };
}

export function isProfileFresh(fetchedAt, now, refreshDays = DEFAULT_REFRESH_DAYS) {
  if (!fetchedAt || refreshDays <= 0) {
    return false;
  }
  const fetchedMs = new Date(fetchedAt).getTime();
  if (Number.isNaN(fetchedMs)) {
    return false;
  }
  const nowMs = now instanceof Date ? now.getTime() : new Date(now).getTime();
  return nowMs - fetchedMs < refreshDays * 86_400_000;
}

export function parseRetryAfterSeconds(headerValue, defaultSeconds = DEFAULT_RETRY_AFTER_SECONDS, nowMs = Date.now()) {
  if (headerValue == null) {
    return defaultSeconds;
  }
  const trimmed = String(headerValue).trim();
  if (!trimmed) {
    return defaultSeconds;
  }
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) && parsed > 0 ? Math.ceil(parsed) : defaultSeconds;
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    const diffSeconds = Math.ceil((dateMs - nowMs) / 1000);
    return diffSeconds > 0 ? diffSeconds : defaultSeconds;
  }
  return defaultSeconds;
}

export async function fetchWithRetry(
  fetchFn,
  url,
  init = {},
  {
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    max429Retries = DEFAULT_429_RETRIES,
    max5xxRetries = DEFAULT_5XX_RETRIES,
    baseBackoffMs = 1000,
    defaultRetryAfterSeconds = DEFAULT_RETRY_AFTER_SECONDS,
    timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
    log = () => {},
  } = {},
) {
  let attempt429 = 0;
  let attempt5xx = 0;

  while (true) {
    let response;
    try {
      response = await fetchFn(
        url,
        timeoutMs > 0 && !init.signal ? { ...init, signal: AbortSignal.timeout(timeoutMs) } : init,
      );
    } catch (error) {
      if (attempt5xx >= max5xxRetries) {
        throw error;
      }
      const delayMs = baseBackoffMs * 2 ** attempt5xx;
      attempt5xx += 1;
      log(`Network error for ${url} (${error.message}); retrying in ${delayMs}ms`);
      await sleep(delayMs);
      continue;
    }

    if (response.status === 429) {
      if (attempt429 >= max429Retries) {
        throw new Error(`HTTP 429 persisted after ${max429Retries} retries for ${url}`);
      }
      const retryAfterHeader = response.headers?.get?.("retry-after") ?? null;
      const waitSeconds = parseRetryAfterSeconds(retryAfterHeader, defaultRetryAfterSeconds);
      attempt429 += 1;
      log(`HTTP 429 for ${url}; waiting ${waitSeconds}s before retry (${attempt429}/${max429Retries})`);
      await sleep(waitSeconds * 1000);
      continue;
    }

    if (response.status >= 500) {
      if (attempt5xx >= max5xxRetries) {
        throw new Error(`HTTP ${response.status} persisted after ${max5xxRetries} retries for ${url}`);
      }
      const delayMs = baseBackoffMs * 2 ** attempt5xx;
      attempt5xx += 1;
      log(`HTTP ${response.status} for ${url}; retrying in ${delayMs}ms`);
      await sleep(delayMs);
      continue;
    }

    return response;
  }
}

/**
 * Given a newly upserted active Chess.com row and all existing rows sharing its `player_id`,
 * computes rename rows to upsert and older rename `current_username` values to repoint.
 */
export function buildRenamePlan(newRow, samePlayerIdRows) {
  if (
    !newRow ||
    newRow.source !== "chesscom" ||
    newRow.status !== "active" ||
    newRow.player_id == null
  ) {
    return { renamesToUpsert: [], repointFromUsernames: [] };
  }

  const renamesToUpsert = [];
  const repointFromUsernames = [];

  for (const oldRow of samePlayerIdRows ?? []) {
    if (oldRow.status !== "unavailable" || oldRow.username === newRow.username) {
      continue;
    }
    renamesToUpsert.push({
      source: "chesscom",
      old_username: oldRow.username,
      current_username: newRow.username,
      evidence: "player_id",
      old_last_seen: toDateOnly(oldRow.last_online),
    });
    repointFromUsernames.push(oldRow.username);
  }

  return { renamesToUpsert, repointFromUsernames };
}

/**
 * Builds the in-memory opt-out set from `online_player_optouts` rows:
 * `(source, username)` keys plus source-scoped `player_id`s, so a Chess.com
 * account that reappears under a new username is still skipped.
 */
export function buildOptoutSet(rows = []) {
  const keys = new Set();
  const playerIds = new Set();
  const usernames = new Set();
  for (const row of rows ?? []) {
    const source = trimToNull(row?.source)?.toLowerCase();
    const username = trimToNull(row?.username)?.toLowerCase();
    if (source && username) {
      keys.add(`${source}:${username}`);
    }
    if (username) {
      usernames.add(username);
    }
    const playerId = row?.player_id;
    if (source && playerId != null && Number.isFinite(Number(playerId))) {
      playerIds.add(`${source}:${Number(playerId)}`);
    }
  }
  return { keys, playerIds, usernames };
}

function normalizeOptouts(optouts) {
  if (optouts == null) {
    return buildOptoutSet([]);
  }
  if (Array.isArray(optouts)) {
    return buildOptoutSet(optouts);
  }
  if (optouts.keys instanceof Set && optouts.playerIds instanceof Set) {
    return optouts;
  }
  return buildOptoutSet([]);
}

/**
 * Reads every `online_player_optouts` row with the service-role client,
 * paginated. Shared by the db factories of all online-players scripts.
 */
export async function fetchOptoutRows(supabase, pageSize = 1000) {
  const rows = [];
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
}

/**
 * Loads the opt-out set once from `db.fetchOptouts()` when the db factory
 * provides it; a db without that method (e.g. test fakes) means no opt-outs.
 */
export async function loadOptouts(db) {
  if (typeof db?.fetchOptouts !== "function") {
    return buildOptoutSet([]);
  }
  return buildOptoutSet(await db.fetchOptouts());
}

export function isOptedOut(row, optouts) {
  if (!row) {
    return false;
  }
  const set = normalizeOptouts(optouts);
  if (set.keys.size === 0 && set.playerIds.size === 0) {
    return false;
  }
  const source = trimToNull(row.source)?.toLowerCase();
  const candidates = [row.username, row.old_username, row.current_username, row.currentUsername, row.sourceUsername]
    .filter((value) => typeof value === "string" && value.trim() !== "")
    .map((value) => value.trim().toLowerCase());

  if (row.player_id != null && source && set.playerIds.has(`${source}:${Number(row.player_id)}`)) {
    return true;
  }
  for (const username of candidates) {
    if (source) {
      if (set.keys.has(`${source}:${username}`)) {
        return true;
      }
    } else if (set.usernames.has(username)) {
      // Bare-username rows (broadcast candidates, event queue usernames):
      // the calling script fixes the source, so match the username alone.
      return true;
    }
  }
  return false;
}

/**
 * Pure filter: drops every row whose (source, username) or player_id is
 * opted out. Accepts a built opt-out set (see `buildOptoutSet` /
 * `loadOptouts`) or raw opt-out rows.
 */
export function filterOptedOut(rows, optouts) {
  if (!rows) {
    return rows;
  }
  const set = normalizeOptouts(optouts);
  if (set.keys.size === 0 && set.playerIds.size === 0) {
    return [...rows];
  }
  return rows.filter((row) => !isOptedOut(row, set));
}

export function parseArgs(argv) {
  const options = {
    only: null,
    limit: null,
    dryRun: false,
    refreshDays: DEFAULT_REFRESH_DAYS,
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
    if (arg === "--only") {
      const value = argv[++i];
      if (value !== "titled" && value !== "linked" && value !== "queue") {
        throw new Error(`Invalid --only value: ${value ?? "(missing)"}. Expected "titled", "linked", or "queue".`);
      }
      options.only = value;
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
    if (arg === "--refresh-days") {
      const raw = argv[++i];
      const parsed = Number(raw);
      if (!Number.isFinite(parsed) || parsed < 0) {
        throw new Error(`Invalid --refresh-days value: ${raw ?? "(missing)"}. Expected a non-negative number.`);
      }
      options.refreshDays = parsed;
      continue;
    }
    throw new Error(`Unknown argument: ${arg}`);
  }

  return options;
}

export async function seedTitledPlayers({
  fetchFn,
  db,
  sleep,
  dryRun = false,
  limit = null,
  log = console.log,
  retryOptions = {},
  optouts,
}) {
  const optoutSet = optouts === undefined ? await loadOptouts(db) : normalizeOptouts(optouts);
  const seen = new Set();
  const rows = [];

  for (const code of CHESSCOM_TITLED_CODES) {
    const url = `https://api.chess.com/pub/titled/${code}`;
    const response = await fetchWithRetry(
      fetchFn,
      url,
      { headers: chesscomHeaders() },
      { sleep, log, ...retryOptions },
    );
    if (!response.ok) {
      throw new Error(`Failed to fetch titled list ${code}: HTTP ${response.status}`);
    }
    const payload = await response.json();
    const players = Array.isArray(payload?.players) ? payload.players : [];
    for (const raw of players) {
      if (typeof raw !== "string") {
        continue;
      }
      const username = raw.trim().toLowerCase();
      if (!username || seen.has(username)) {
        continue;
      }
      seen.add(username);
      rows.push({ source: "chesscom", username, reason: "titled" });
      if (limit != null && rows.length >= limit) {
        break;
      }
    }
    if (limit != null && rows.length >= limit) {
      break;
    }
  }

  if (limit != null && rows.length >= limit) {
    log(`--limit ${limit} reached: titled lists after the current one were not read`);
  }

  const keptRows = filterOptedOut(rows, optoutSet);
  if (keptRows.length !== rows.length) {
    log(`Skipped ${rows.length - keptRows.length} opted-out titled chesscom usernames`);
  }

  if (dryRun) {
    log(`[dry-run] would enqueue ${keptRows.length} titled chesscom usernames`);
    return { enqueued: keptRows.length };
  }

  for (let i = 0; i < keptRows.length; i += QUEUE_UPSERT_BATCH_SIZE) {
    await db.enqueueTitled(keptRows.slice(i, i + QUEUE_UPSERT_BATCH_SIZE));
  }
  log(`Enqueued ${keptRows.length} titled chesscom usernames`);
  return { enqueued: keptRows.length };
}

export async function seedLinkedAccounts({
  db,
  dryRun = false,
  limit = null,
  log = console.log,
  optouts,
}) {
  const optoutSet = optouts === undefined ? await loadOptouts(db) : normalizeOptouts(optouts);
  const accounts = await db.fetchLinkedAccounts();
  const seen = new Set();
  const rows = [];

  for (const account of accounts ?? []) {
    const source = account?.source;
    if (source !== "chesscom" && source !== "lichess") {
      continue;
    }
    const rawUsername = typeof account?.username === "string" ? account.username.trim().toLowerCase() : "";
    if (!USERNAME_RE.test(rawUsername)) {
      continue;
    }
    const key = `${source}:${rawUsername}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    rows.push({ source, username: rawUsername, reason: "linked" });
    if (limit != null && rows.length >= limit) {
      break;
    }
  }

  const keptRows = filterOptedOut(rows, optoutSet);
  if (keptRows.length !== rows.length) {
    log(`Skipped ${rows.length - keptRows.length} opted-out linked accounts`);
  }

  if (dryRun) {
    log(`[dry-run] would enqueue ${keptRows.length} linked accounts`);
    return { enqueued: keptRows.length };
  }

  for (let i = 0; i < keptRows.length; i += QUEUE_UPSERT_BATCH_SIZE) {
    await db.enqueueLinked(keptRows.slice(i, i + QUEUE_UPSERT_BATCH_SIZE));
  }
  log(`Enqueued ${keptRows.length} linked accounts`);
  return { enqueued: keptRows.length };
}

async function processChesscomItem({
  username,
  existing,
  fetchFn,
  db,
  sleep,
  dryRun,
  nowIso,
  log,
  retryOptions,
  optouts,
}) {
  if (isOptedOut({ source: "chesscom", username }, optouts)) {
    if (dryRun) {
      log(`[dry-run] would skip opted-out chesscom:${username}`);
    } else {
      await db.deleteQueueRows("chesscom", [username]);
    }
    return { upserted: 0, unavailable: 0, renames: 0, skippedOptedOut: 1 };
  }

  const url = `https://api.chess.com/pub/player/${encodeURIComponent(username)}`;
  const response = await fetchWithRetry(
    fetchFn,
    url,
    { headers: chesscomHeaders() },
    { sleep, log, ...retryOptions },
  );

  if (response.status === 404) {
    if (existing) {
      if (dryRun) {
        log(`[dry-run] would mark unavailable chesscom:${username}`);
      } else {
        await db.markPlayerUnavailable("chesscom", username, nowIso);
      }
    }
    if (dryRun) {
      log(`[dry-run] would delete queue row chesscom:${username}`);
    } else {
      await db.deleteQueueRows("chesscom", [username]);
    }
    return { upserted: 0, unavailable: existing ? 1 : 0, renames: 0 };
  }

  if (!response.ok) {
    throw new Error(`Unexpected HTTP ${response.status} for chesscom:${username}`);
  }

  const profile = await response.json();
  const row = chesscomProfileToRow(profile, username, nowIso);

  // A renamed account under a new username still matches by player_id.
  if (isOptedOut(row, optouts)) {
    if (dryRun) {
      log(`[dry-run] would skip opted-out chesscom:${row.username}`);
    } else {
      await db.deleteQueueRows("chesscom", [username]);
    }
    return { upserted: 0, unavailable: 0, renames: 0, skippedOptedOut: 1 };
  }

  let renamesCount = 0;

  if (dryRun) {
    log(`[dry-run] would upsert chesscom:${row.username} (${row.name ?? "-"}, ${row.title ?? "-"}, ${row.country ?? "-"})`);
    log(`[dry-run] would delete queue row chesscom:${username}`);
  } else {
    await db.upsertPlayer(row);
  }

  if (row.player_id != null) {
    const sameIdRows = await db.findPlayersByPlayerId("chesscom", row.player_id);
    const plan = buildRenamePlan(row, sameIdRows);
    renamesCount = plan.renamesToUpsert.length;
    if (renamesCount > 0) {
      if (dryRun) {
        for (const rename of plan.renamesToUpsert) {
          log(`[dry-run] would record rename ${rename.old_username} -> ${rename.current_username}`);
        }
      } else {
        await db.applyRenames(plan.renamesToUpsert, plan.repointFromUsernames, row.username);
      }
    }
  }

  // Only after the profile and any rename are stored, so a failure leaves the
  // queue row for the next run.
  if (!dryRun) {
    await db.deleteQueueRows("chesscom", [username]);
  }

  return { upserted: 1, unavailable: 0, renames: renamesCount };
}

async function processLichessBatch({
  usernames,
  existingMap,
  fetchFn,
  db,
  sleep,
  dryRun,
  nowIso,
  log,
  retryOptions,
  optouts,
}) {
  const response = await fetchWithRetry(
    fetchFn,
    "https://lichess.org/api/users",
    {
      method: "POST",
      headers: { ...lichessHeaders(), "Content-Type": "text/plain" },
      body: usernames.join(","),
    },
    { sleep, log, ...retryOptions },
  );

  if (!response.ok) {
    throw new Error(`Unexpected HTTP ${response.status} for lichess /api/users batch`);
  }

  const payload = await response.json();
  const users = Array.isArray(payload) ? payload : [];
  const byId = new Map();
  for (const user of users) {
    const id = (trimToNull(user?.id) ?? trimToNull(user?.username))?.toLowerCase();
    if (id) {
      byId.set(id, user);
    }
  }

  const rowsToUpsert = [];
  const unavailableExisting = [];
  let skippedOptedOut = 0;

  for (const username of usernames) {
    const user = byId.get(username);
    if (!user || user.disabled === true) {
      if (existingMap.has(username)) {
        unavailableExisting.push(username);
      }
      continue;
    }
    const row = lichessUserToRow(user, nowIso);
    if (row && !isOptedOut(row, optouts)) {
      rowsToUpsert.push(row);
    } else if (row) {
      skippedOptedOut += 1;
    }
  }

  const keptUnavailable = unavailableExisting.filter(
    (username) => !isOptedOut({ source: "lichess", username }, optouts),
  );
  skippedOptedOut += unavailableExisting.length - keptUnavailable.length;
  unavailableExisting.length = 0;
  unavailableExisting.push(...keptUnavailable);

  if (dryRun) {
    if (rowsToUpsert.length > 0) {
      log(`[dry-run] would upsert ${rowsToUpsert.length} lichess profiles`);
    }
    for (const username of unavailableExisting) {
      log(`[dry-run] would mark unavailable lichess:${username}`);
    }
    log(`[dry-run] would delete ${usernames.length} lichess queue rows`);
    return {
      upserted: rowsToUpsert.length,
      unavailable: unavailableExisting.length,
      skippedOptedOut,
    };
  }

  if (rowsToUpsert.length > 0) {
    await db.upsertPlayers(rowsToUpsert);
  }
  for (const username of unavailableExisting) {
    await db.markPlayerUnavailable("lichess", username, nowIso);
  }
  await db.deleteQueueRows("lichess", usernames);

  return {
    upserted: rowsToUpsert.length,
    unavailable: unavailableExisting.length,
    skippedOptedOut,
  };
}

export async function drainQueue({
  fetchFn,
  db,
  sleep,
  dryRun = false,
  limit = null,
  refreshDays = DEFAULT_REFRESH_DAYS,
  nowFn = () => new Date(),
  log = console.log,
  retryOptions = {},
  optouts,
}) {
  const optoutSet = optouts === undefined ? await loadOptouts(db) : normalizeOptouts(optouts);
  const stats = {
    processed: 0,
    skippedFresh: 0,
    skippedOptedOut: 0,
    upserted: 0,
    unavailable: 0,
    renames: 0,
    errors: 0,
  };

  const visited = new Set();

  for (const source of ["lichess", "chesscom"]) {
    const batchSize = source === "lichess" ? LICHESS_BATCH_SIZE : 200;

    while (limit == null || stats.processed < limit) {
      const remaining = limit == null ? batchSize : Math.min(batchSize, limit - stats.processed);
      if (remaining <= 0) {
        break;
      }
      const queueRows = await db.fetchQueueBatch({
        source,
        limit: remaining,
        excludeUsernames: visited,
      });
      if (queueRows.length === 0) {
        break;
      }

      const usernames = queueRows.map((r) => r.username);
      for (const u of usernames) {
        visited.add(`${source}:${u}`);
      }

      const now = nowFn();
      const nowIso = now.toISOString();
      const existingMap = await db.getExistingPlayers(source, usernames);

      const freshUsernames = [];
      const toFetch = [];

      for (const username of usernames) {
        const existing = existingMap.get(username);
        if (existing && isProfileFresh(existing.fetched_at, now, refreshDays)) {
          freshUsernames.push(username);
        } else {
          toFetch.push(username);
        }
      }

      if (freshUsernames.length > 0) {
        if (dryRun) {
          log(`[dry-run] would skip ${freshUsernames.length} fresh ${source} rows and delete from queue`);
        } else {
          await db.deleteQueueRows(source, freshUsernames);
        }
        stats.skippedFresh += freshUsernames.length;
        stats.processed += freshUsernames.length;
      }

      if (source === "lichess") {
        if (toFetch.length > 0) {
          try {
            const res = await processLichessBatch({
              usernames: toFetch,
              existingMap,
              fetchFn,
              db,
              sleep,
              dryRun,
              nowIso,
              log,
              retryOptions,
              optouts: optoutSet,
            });
            stats.upserted += res.upserted;
            stats.unavailable += res.unavailable;
            stats.skippedOptedOut += res.skippedOptedOut ?? 0;
          } catch (error) {
            stats.errors += toFetch.length;
            log(`Error processing lichess batch (${toFetch.length} users): ${error.message}`);
          }
          stats.processed += toFetch.length;
        }
      } else {
        // Strictly serial for Chess.com: never two requests in flight at once.
        for (const username of toFetch) {
          if (limit != null && stats.processed >= limit) {
            break;
          }
          try {
            const res = await processChesscomItem({
              username,
              existing: existingMap.get(username) ?? null,
              fetchFn,
              db,
              sleep,
              dryRun,
              nowIso,
              log,
              retryOptions,
              optouts: optoutSet,
            });
            stats.upserted += res.upserted;
            stats.unavailable += res.unavailable;
            stats.renames += res.renames;
            stats.skippedOptedOut += res.skippedOptedOut ?? 0;
          } catch (error) {
            stats.errors += 1;
            log(`Error processing chesscom:${username}: ${error.message}`);
          }
          stats.processed += 1;
        }
      }
    }
  }

  return stats;
}

export async function runSeedJob({
  options,
  fetchFn,
  db,
  sleep,
  nowFn = () => new Date(),
  log = console.log,
  retryOptions = {},
}) {
  const result = { titled: null, linked: null, queue: null };
  // Loaded once per run and shared by every phase below.
  const optoutSet = await loadOptouts(db);

  if (options.only === null || options.only === "titled") {
    result.titled = await seedTitledPlayers({
      fetchFn,
      db,
      sleep,
      dryRun: options.dryRun,
      limit: options.only === "titled" ? options.limit : null,
      log,
      retryOptions,
      optouts: optoutSet,
    });
  }

  if (options.only === null || options.only === "linked") {
    result.linked = await seedLinkedAccounts({
      db,
      dryRun: options.dryRun,
      limit: options.only === "linked" ? options.limit : null,
      log,
      optouts: optoutSet,
    });
  }

  if (options.only === null || options.only === "queue") {
    result.queue = await drainQueue({
      fetchFn,
      db,
      sleep,
      dryRun: options.dryRun,
      limit: options.limit,
      refreshDays: options.refreshDays,
      nowFn,
      log,
      retryOptions,
      optouts: optoutSet,
    });
  }

  return result;
}
