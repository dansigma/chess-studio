import { toDateOnly, trimToNull } from "./lib.mjs";

export const VALID_CHESSCOM_USERNAME_RE = /^[A-Za-z0-9_-]{2,30}$/;

const MONTH_NAMES = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

/**
 * Returns true when `value` matches Chess.com's username format.
 */
export function isValidChesscomUsername(value) {
  if (typeof value !== "string") {
    return false;
  }
  return VALID_CHESSCOM_USERNAME_RE.test(value.trim());
}

/**
 * Validates a Chess.com events index payload and throws a clear error on unexpected shape.
 */
export function validateIndexPayload(payload, context = "events index") {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error(`Unexpected ${context} payload: expected an object`);
  }
  if (!payload.index || typeof payload.index !== "object" || typeof payload.index.slug !== "string") {
    throw new Error(`Unexpected ${context} payload: missing index.slug`);
  }
  if (!Array.isArray(payload.rooms)) {
    throw new Error(`Unexpected ${context} payload: missing rooms array`);
  }
  for (const room of payload.rooms) {
    if (!room || typeof room !== "object" || typeof room.slug !== "string" || room.slug.length === 0) {
      throw new Error(`Unexpected ${context} payload: room entry missing slug`);
    }
  }
  return { index: payload.index, rooms: payload.rooms };
}

/**
 * Validates a Chess.com events room payload and throws a clear error on unexpected shape.
 */
export function validateRoomPayload(payload, context = "events room") {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error(`Unexpected ${context} payload: expected an object`);
  }
  if (!payload.room || typeof payload.room !== "object" || typeof payload.room.slug !== "string") {
    throw new Error(`Unexpected ${context} payload: missing room.slug`);
  }
  if (!Array.isArray(payload.games)) {
    throw new Error(`Unexpected ${context} payload: missing games array`);
  }
  return payload;
}

/**
 * Converts a YYYY-MM-DD date string to the PubAPI Titled Tuesday slug prefix,
 * e.g. `2026-02-17` -> `titled-tuesday-blitz-february-17-2026-`.
 */
export function tournamentSlugPrefixForDate(dateOnly) {
  if (typeof dateOnly !== "string") {
    return null;
  }
  const match = dateOnly.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) {
    return null;
  }
  const year = match[1];
  const monthIndex = Number(match[2]) - 1;
  const day = Number(match[3]);
  const monthName = MONTH_NAMES[monthIndex];
  if (!monthName || !Number.isInteger(day) || day < 1 || day > 31) {
    return null;
  }
  // PubAPI slugs pad the day ("november-03"); accept both forms.
  return `titled-tuesday-blitz-${monthName}-0?${day}-${year}-`;
}

/**
 * Finds the PubAPI tournament `@id` URL matching `roomDate` in a `/pub/player/{u}/tournaments` payload.
 */
export function findMatchingTournamentUrl(playerTournamentsPayload, roomDate) {
  return findMatchingTournamentUrls(playerTournamentsPayload, roomDate)[0] ?? null;
}

/**
 * All PubAPI tournament URLs for `roomDate` (a day can have an early and a
 * late Titled Tuesday, each its own tournament).
 */
export function findMatchingTournamentUrls(playerTournamentsPayload, roomDate) {
  const prefix = tournamentSlugPrefixForDate(roomDate);
  if (!prefix || !playerTournamentsPayload || typeof playerTournamentsPayload !== "object") {
    return [];
  }
  const urls = [];
  const pattern = new RegExp(`/${prefix}\\d+/?$`, "i");
  const buckets = [
    ...(Array.isArray(playerTournamentsPayload.finished) ? playerTournamentsPayload.finished : []),
    ...(Array.isArray(playerTournamentsPayload.in_progress) ? playerTournamentsPayload.in_progress : []),
  ];
  for (const entry of buckets) {
    const idUrl = trimToNull(entry?.["@id"]);
    if (idUrl && pattern.test(idUrl)) {
      if (!urls.includes(idUrl)) urls.push(idUrl);
      continue;
    }
    const webUrl = trimToNull(entry?.url);
    if (webUrl && pattern.test(webUrl)) {
      const slugMatch = webUrl.match(new RegExp(`(${prefix}\\d+)`, "i"));
      if (slugMatch) {
        const url = `https://api.chess.com/pub/tournament/${slugMatch[1].toLowerCase()}`;
        if (!urls.includes(url)) urls.push(url);
      }
    }
  }
  return urls;
}

/**
 * Extracts the trailing numeric game id from a PubAPI game URL.
 */
const END_TIME_TOLERANCE_SEC = 60;

/** Piece placement + side to move + castling + en passant; ignores move counters. */
export function fenKey(fen) {
  if (typeof fen !== "string") return null;
  const parts = fen.trim().split(/\s+/);
  return parts.length >= 4 ? parts.slice(0, 4).join(" ") : null;
}

export function extractPubapiGameId(url) {
  if (typeof url !== "string") {
    return null;
  }
  const match = url.trim().match(/\/(\d+)\/?$/);
  return match ? match[1] : null;
}

function normalizeRoomSide(person, sourceNameRaw) {
  if (!person || typeof person !== "object" || person.id == null) {
    return null;
  }
  const fideId =
    typeof person.fideId === "number" && Number.isInteger(person.fideId) && person.fideId > 0
      ? person.fideId
      : null;
  const sourceName = trimToNull(sourceNameRaw);
  const validSourceUsername =
    sourceName && isValidChesscomUsername(sourceName) ? sourceName.toLowerCase() : null;

  return {
    eventPersonId: person.id,
    fideId,
    name: trimToNull(person.name),
    fed: trimToNull(person.fed),
    title: trimToNull(person.title),
    sourceName,
    validSourceUsername,
  };
}

/**
 * Extracts normalized games, unique event persons, and valid probe usernames from an events room payload.
 */
export function playersFromRoom(room) {
  const validated = validateRoomPayload(room);
  const roomDate = toDateOnly(validated.room.startAt);
  const games = [];
  const playersById = new Map();
  const probeUsernamesSet = new Set();

  for (const rawGame of validated.games) {
    if (!rawGame || typeof rawGame !== "object") {
      continue;
    }
    const chesscomGameId =
      rawGame.metadata?.chesscomGameId != null ? String(rawGame.metadata.chesscomGameId) : null;
    const white = normalizeRoomSide(rawGame.white, rawGame.metadata?.sourceWhiteName);
    const black = normalizeRoomSide(rawGame.black, rawGame.metadata?.sourceBlackName);

    const endAtMs = Date.parse(rawGame.endAt ?? "");
    games.push({
      chesscomGameId,
      finalFenKey: fenKey(rawGame.currentFEN),
      endAtSec: Number.isFinite(endAtMs) ? Math.round(endAtMs / 1000) : null,
      roomDate,
      white,
      black,
    });

    for (const side of [white, black]) {
      if (!side) continue;
      if (side.validSourceUsername) {
        probeUsernamesSet.add(side.validSourceUsername);
      }
      if (!playersById.has(side.eventPersonId)) {
        playersById.set(side.eventPersonId, {
          eventPersonId: side.eventPersonId,
          fideId: side.fideId,
          name: side.name,
          fed: side.fed,
          title: side.title,
          sourceUsernames: new Set(),
        });
      }
      const existing = playersById.get(side.eventPersonId);
      if (side.validSourceUsername) {
        existing.sourceUsernames.add(side.validSourceUsername);
      }
      if (existing.fideId == null && side.fideId != null) {
        existing.fideId = side.fideId;
      }
    }
  }

  return {
    roomSlug: validated.room.slug,
    roomDate,
    games,
    players: [...playersById.values()].map((p) => ({
      ...p,
      sourceUsernames: [...p.sourceUsernames],
    })),
    probeUsernames: [...probeUsernamesSet],
  };
}

/**
 * Resolves current Chess.com usernames for events room games using PubAPI tournament games.
 */
export function resolveCurrentUsernames(roomGames, pubapiGames) {
  const pubapiByGameId = new Map();
  // Rooms before 2026-01-13 have no metadata.chesscomGameId; fall back to the
  // final position plus end time, which is unique within a tournament.
  const pubapiByFen = new Map();
  for (const game of pubapiGames ?? []) {
    const entry = {
      whiteUsername: trimToNull(game?.white?.username),
      blackUsername: trimToNull(game?.black?.username),
      endTime: Number.isFinite(game?.end_time) ? game.end_time : null,
    };
    const gameId = extractPubapiGameId(game?.url);
    if (gameId) pubapiByGameId.set(gameId, entry);
    const key = fenKey(game?.fen);
    if (key) {
      if (!pubapiByFen.has(key)) pubapiByFen.set(key, []);
      pubapiByFen.get(key).push(entry);
    }
  }

  const findByFinalPosition = (game) => {
    if (!game?.finalFenKey || game.endAtSec == null) return null;
    const candidates = (pubapiByFen.get(game.finalFenKey) ?? []).filter(
      (entry) => entry.endTime != null && Math.abs(entry.endTime - game.endAtSec) <= END_TIME_TOLERANCE_SEC,
    );
    return candidates.length === 1 ? candidates[0] : null;
  };

  const observations = [];
  let unresolvedGames = 0;

  for (const game of roomGames ?? []) {
    const pub = game?.chesscomGameId
      ? pubapiByGameId.get(String(game.chesscomGameId)) ?? null
      : findByFinalPosition(game);
    if (!pub) {
      unresolvedGames += 1;
      continue;
    }

    for (const [sideKey, pubKey] of [
      ["white", "whiteUsername"],
      ["black", "blackUsername"],
    ]) {
      const side = game[sideKey];
      const currentDisplay = pub[pubKey];
      if (!side || side.fideId == null || !currentDisplay || !isValidChesscomUsername(currentDisplay)) {
        continue;
      }
      observations.push({
        eventPersonId: side.eventPersonId,
        fideId: side.fideId,
        currentUsername: currentDisplay.toLowerCase(),
        currentDisplayUsername: currentDisplay,
        sourceUsername: side.validSourceUsername ?? null,
        roomDate: game.roomDate ?? null,
      });
    }
  }

  return { observations, unresolvedGames };
}

/**
 * Plans FIDE links, renames, and queue entries from resolved event observations.
 */
export function planEventLinks({
  observations,
  existingFideIds,
  existingLinks = new Map(),
  unavailableUsernames = new Set(),
}) {
  const personsMap = new Map();
  const usernameFideIds = new Map();
  const renamesByOld = new Map();
  const allCurrentUsernames = new Set();

  for (const obs of observations ?? []) {
    if (!obs || !obs.currentUsername || obs.fideId == null) {
      continue;
    }
    const username = obs.currentUsername.toLowerCase();
    allCurrentUsernames.add(username);

    if (!personsMap.has(obs.eventPersonId)) {
      personsMap.set(obs.eventPersonId, {
        eventPersonId: obs.eventPersonId,
        currentUsernames: new Set(),
        fideIds: new Set(),
      });
    }
    const person = personsMap.get(obs.eventPersonId);
    person.currentUsernames.add(username);
    person.fideIds.add(obs.fideId);

    if (!usernameFideIds.has(username)) {
      usernameFideIds.set(username, new Set());
    }
    usernameFideIds.get(username).add(obs.fideId);

    if (obs.sourceUsername && obs.sourceUsername !== username) {
      const prev = renamesByOld.get(obs.sourceUsername);
      const roomDate = obs.roomDate ?? null;
      if (!prev || (roomDate && (!prev.old_last_seen || roomDate > prev.old_last_seen))) {
        renamesByOld.set(obs.sourceUsername, {
          source: "chesscom",
          old_username: obs.sourceUsername,
          current_username: username,
          evidence: "event",
          old_last_seen: roomDate,
        });
      }
    }
  }

  const conflicts = [];
  const conflictingUsernames = new Set();
  for (const [username, fideIds] of usernameFideIds.entries()) {
    if (fideIds.size > 1) {
      conflictingUsernames.add(username);
      conflicts.push({
        username,
        fideIds: [...fideIds].sort((a, b) => a - b),
      });
    }
  }

  const linksToUpsert = [];
  const replacedLinks = [];
  const skippedMissingFide = [];
  const skippedUnavailable = [];
  let skippedConfirmed = 0;

  const candidatePairs = new Map();
  for (const person of personsMap.values()) {
    if (person.fideIds.size !== 1) {
      // If a single events person somehow had multiple FIDE ids, their usernames
      // are already in conflictingUsernames and will be skipped below.
      continue;
    }
    const [fideId] = person.fideIds;
    for (const username of person.currentUsernames) {
      if (!conflictingUsernames.has(username)) {
        candidatePairs.set(username, fideId);
      }
    }
  }

  for (const [username, fideId] of [...candidatePairs.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (!existingFideIds.has(fideId)) {
      skippedMissingFide.push({ username, fideId });
      continue;
    }
    if (unavailableUsernames.has(username)) {
      skippedUnavailable.push({ username, fideId });
      continue;
    }
    const existing = existingLinks.get(username);
    if (existing?.method === "confirmed") {
      skippedConfirmed += 1;
      continue;
    }
    if (existing && existing.fide_id !== fideId) {
      replacedLinks.push({
        username,
        oldFideId: existing.fide_id,
        oldMethod: existing.method,
        newFideId: fideId,
      });
    }
    linksToUpsert.push({
      source: "chesscom",
      username,
      fide_id: fideId,
      method: "chesscom-event",
    });
  }

  const renames = [...renamesByOld.values()].sort((a, b) =>
    a.old_username.localeCompare(b.old_username),
  );
  const queueUsernames = [...allCurrentUsernames]
    .filter((u) => !unavailableUsernames.has(u))
    .sort((a, b) => a.localeCompare(b));

  return {
    personCount: personsMap.size,
    linksToUpsert,
    renames,
    queueUsernames,
    conflicts,
    replacedLinks,
    skippedMissingFide,
    skippedUnavailable,
    skippedConfirmed,
  };
}
