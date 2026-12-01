import { readGames } from "../opening-book/pgn.mjs";

export const LICHESS_BROADCAST_LIST_URL = "https://database.lichess.org/broadcast/list.txt";
export const LICHESS_BROADCAST_BASE_URL = "https://database.lichess.org/broadcast/";
export const LICHESS_GAMES_EXPORT_URL = "https://lichess.org/api/games/export/_ids?moves=false";
export const LICHESS_USERS_URL = "https://lichess.org/api/users";

const LICHESS_SITE_RE = /^https:\/\/lichess\.org\/([A-Za-z0-9]{8})$/;
const BROADCAST_FILE_RE = /lichess_db_broadcast_(\d{4}-\d{2})\.pgn\.zst$/;
const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

export function parseFideId(raw) {
  if (typeof raw === "number") {
    return Number.isInteger(raw) && raw > 0 ? raw : null;
  }
  if (typeof raw !== "string") {
    return null;
  }
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function trimOrNull(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed !== "?" ? trimmed : null;
}

/**
 * Extracts Lichess-played broadcast player records from a single game's PGN headers.
 */
export function extractBroadcastRecordsFromHeaders(headers) {
  const siteMatch = LICHESS_SITE_RE.exec((headers?.Site ?? "").trim());
  if (!siteMatch) {
    return [];
  }
  const gameId = siteMatch[1];
  const records = [];

  const whiteFideId = parseFideId(headers.WhiteFideId);
  if (whiteFideId !== null) {
    records.push({
      gameId,
      color: "white",
      fideId: whiteFideId,
      pgnName: trimOrNull(headers.White),
      title: trimOrNull(headers.WhiteTitle),
    });
  }

  const blackFideId = parseFideId(headers.BlackFideId);
  if (blackFideId !== null) {
    records.push({
      gameId,
      color: "black",
      fideId: blackFideId,
      pgnName: trimOrNull(headers.Black),
      title: trimOrNull(headers.BlackTitle),
    });
  }

  return records;
}

/**
 * Streams PGN lines, parsing only headers (movetext is skipped) and collecting
 * Lichess-played games that carry WhiteFideId and/or BlackFideId.
 */
export async function collectBroadcastRecords(lines) {
  let totalGames = 0;
  let lichessGames = 0;
  const records = [];

  for await (const { headers } of readGames(lines, () => "skip-moves")) {
    totalGames += 1;
    if (LICHESS_SITE_RE.test((headers.Site ?? "").trim())) {
      lichessGames += 1;
      const gameRecords = extractBroadcastRecordsFromHeaders(headers);
      if (gameRecords.length > 0) {
        records.push(...gameRecords);
      }
    }
  }

  return { totalGames, lichessGames, records };
}

/**
 * Parses NDJSON output from POST /api/games/export/_ids into a Map<gameId, game>.
 */
export function parseNdjsonGames(ndjsonText) {
  const gamesById = new Map();
  for (const rawLine of ndjsonText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const game = JSON.parse(line);
    if (game && typeof game.id === "string" && game.id.length > 0) {
      gamesById.set(game.id, game);
    }
  }
  return gamesById;
}

/**
 * Joins PGN broadcast records with Lichess game payloads and groups by lowercase Lichess username.
 * Accounts with >1 distinct FIDE id are reported as conflicts and excluded from candidates.
 */
export function groupRecordsByUsername(records, gamesById) {
  const byUsername = new Map();
  let anonymousSkipped = 0;
  let missingGames = 0;

  for (const record of records) {
    const game = gamesById.get(record.gameId);
    if (!game) {
      missingGames += 1;
      continue;
    }
    const user = game.players?.[record.color]?.user;
    const rawUsername = trimOrNull(user?.id) ?? trimOrNull(user?.name);
    if (!rawUsername) {
      anonymousSkipped += 1;
      continue;
    }
    const username = rawUsername.toLowerCase();

    let entry = byUsername.get(username);
    if (!entry) {
      entry = {
        username,
        fideIds: new Set(),
        pgnNames: new Set(),
        titles: new Set(),
        gameIds: new Set(),
      };
      byUsername.set(username, entry);
    }
    entry.fideIds.add(record.fideId);
    if (record.pgnName) entry.pgnNames.add(record.pgnName);
    if (record.title) entry.titles.add(record.title);
    entry.gameIds.add(record.gameId);
  }

  const candidates = [];
  const conflicts = [];

  for (const entry of byUsername.values()) {
    const fideIds = [...entry.fideIds].sort((a, b) => a - b);
    const pgnNames = [...entry.pgnNames];
    const titles = [...entry.titles];
    const gameIds = [...entry.gameIds];

    if (fideIds.length === 1) {
      candidates.push({
        username: entry.username,
        fideId: fideIds[0],
        pgnNames,
        titles,
        gameIds,
      });
    } else {
      conflicts.push({
        username: entry.username,
        fideIds,
        pgnNames,
        gameIds,
      });
    }
  }

  candidates.sort((a, b) => a.username.localeCompare(b.username));
  conflicts.sort((a, b) => a.username.localeCompare(b.username));

  return { candidates, conflicts, anonymousSkipped, missingGames };
}

/**
 * Filters candidates to those whose FIDE id exists in `fide_players`.
 */
export function partitionByExistingFide(candidates, existingFideIds) {
  const validCandidates = [];
  const missingFideIds = [];

  for (const candidate of candidates) {
    if (existingFideIds.has(candidate.fideId)) {
      validCandidates.push(candidate);
    } else {
      missingFideIds.push(candidate);
    }
  }

  return { validCandidates, missingFideIds };
}

/**
 * Applies precedence rules against existing `online_player_fide_links` rows:
 * - Never overwrites `confirmed`.
 * - Replaces `titled-auto` / `national-auto` when `fide_id` differs, and reports it.
 * - Queues every broadcast-linked account with reason `broadcast`.
 */
export function planBroadcastLinks(candidates, existingLinksByUsername) {
  const linksToUpsert = [];
  const rowsToQueue = [];
  const skippedConfirmed = [];
  const replacedAutoLinks = [];
  let alreadyLinkedSameFide = 0;

  for (const candidate of candidates) {
    const existing = existingLinksByUsername.get(candidate.username);
    if (existing?.method === "confirmed") {
      skippedConfirmed.push({
        username: candidate.username,
        existingFideId: existing.fide_id,
        candidateFideId: candidate.fideId,
      });
      continue;
    }

    if (
      existing &&
      (existing.method === "titled-auto" || existing.method === "national-auto") &&
      existing.fide_id !== candidate.fideId
    ) {
      replacedAutoLinks.push({
        username: candidate.username,
        oldMethod: existing.method,
        oldFideId: existing.fide_id,
        newFideId: candidate.fideId,
      });
    }

    if (existing?.method === "broadcast" && existing.fide_id === candidate.fideId) {
      alreadyLinkedSameFide += 1;
    } else {
      linksToUpsert.push({
        source: "lichess",
        username: candidate.username,
        fide_id: candidate.fideId,
        method: "broadcast",
      });
    }

    rowsToQueue.push({
      source: "lichess",
      username: candidate.username,
      reason: "broadcast",
    });
  }

  return {
    linksToUpsert,
    rowsToQueue,
    skippedConfirmed,
    replacedAutoLinks,
    alreadyLinkedSameFide,
  };
}

/**
 * Expands `YYYY-MM..YYYY-MM` or comma-separated `YYYY-MM` into an array of `YYYY-MM`.
 */
export function expandMonthsSpec(spec) {
  if (typeof spec !== "string" || !spec.trim()) {
    throw new Error("Empty --months value. Expected YYYY-MM..YYYY-MM or YYYY-MM.");
  }
  const trimmed = spec.trim();
  if (trimmed.includes("..")) {
    const parts = trimmed.split("..");
    if (parts.length !== 2) {
      throw new Error(`Invalid --months range: ${spec}`);
    }
    const startMatch = MONTH_RE.exec(parts[0].trim());
    const endMatch = MONTH_RE.exec(parts[1].trim());
    if (!startMatch || !endMatch) {
      throw new Error(`Invalid --months range: ${spec}. Expected YYYY-MM..YYYY-MM.`);
    }
    let year = Number(startMatch[1]);
    let month = Number(startMatch[2]);
    const endYear = Number(endMatch[1]);
    const endMonth = Number(endMatch[2]);
    if (year > endYear || (year === endYear && month > endMonth)) {
      throw new Error(`Invalid --months range (start after end): ${spec}`);
    }
    const months = [];
    while (year < endYear || (year === endYear && month <= endMonth)) {
      months.push(`${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`);
      month += 1;
      if (month > 12) {
        month = 1;
        year += 1;
      }
    }
    return months;
  }

  const months = [];
  for (const part of trimmed.split(",")) {
    const m = part.trim();
    if (!MONTH_RE.test(m)) {
      throw new Error(`Invalid month: ${m}. Expected YYYY-MM.`);
    }
    months.push(m);
  }
  return months;
}

/**
 * Selects dump URLs from `broadcast/list.txt` matching the requested `YYYY-MM` list.
 */
export function selectBroadcastUrls(listText, requestedMonths) {
  const byMonth = new Map();
  for (const rawLine of listText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = BROADCAST_FILE_RE.exec(line);
    if (!match) continue;
    const url = /^https?:\/\//i.test(line) ? line : `${LICHESS_BROADCAST_BASE_URL}${line}`;
    byMonth.set(match[1], url);
  }

  const urls = [];
  const missingMonths = [];
  for (const month of requestedMonths) {
    const url = byMonth.get(month);
    if (url) {
      urls.push({ month, url });
    } else {
      missingMonths.push(month);
    }
  }

  return { urls, missingMonths };
}
