import { GAME_RESULTS, POSITION_GAME_BYTES, averageGameRating } from "@/src/lib/xd-database/format";
import type { XdDatabaseReader } from "@/src/lib/xd-database/reader";
import { error, gameHeaders, pageCursor, PAGE_SIZE, positionQuery, serve, unsignedInteger } from "../shared";

import { indexedPlayerGames, PLAYER_ID, playerOffsets, playerQueryGames } from "./player-query";

const SCAN_LIMIT = Math.floor(64 * 1024 / POSITION_GAME_BYTES);

function filters(query: URLSearchParams) {
  const player = query.get("player");
  const playerQuery = query.get("playerQuery")?.trim() ?? null;
  const color = query.get("color");
  const result = query.get("result");
  const minRating = unsignedInteger(query.get("minRating") ?? "0");
  const maxRating = unsignedInteger(query.get("maxRating") ?? "65535");
  const minYear = unsignedInteger(query.get("minYear") ?? "0");
  const maxYear = unsignedInteger(query.get("maxYear") ?? "9999");
  if (!(minRating <= maxRating && maxRating <= 65535 && minYear <= maxYear && maxYear <= 9999) ||
    (player !== null && !PLAYER_ID.test(player)) ||
    (playerQuery !== null && (player !== null || !playerQuery || playerQuery.length > 120)) ||
    (color !== null && ((!player && !playerQuery) || (color !== "white" && color !== "black"))) ||
    (result !== null && !GAME_RESULTS.some((value) => value === result))) {
    return null;
  }
  return { player, playerQuery, color, result, minRating, maxRating, minYear, maxYear };
}

const INDEX_CURSOR = /^(\d{1,10})-(\d{1,10})$/;

async function indexedGames(
  reader: XdDatabaseReader, key: bigint, query: URLSearchParams, filter: NonNullable<ReturnType<typeof filters>>,
) {
  const raw = query.get("cursor");
  const parsed = raw === null || raw === "0" ? null : INDEX_CURSOR.exec(raw);
  if (raw !== null && raw !== "0" && !parsed) return error("Invalid position index cursor");
  const cursor = parsed ? { offset: Number(parsed[1]), id: Number(parsed[2]) } : { offset: 0, id: -1 };

  const { ids, nextCursor, verified } = await reader.positionPostings(key, { ...filter, cursor, limit: PAGE_SIZE });
  const games = (verified ?? (ids.length ? await reader.gamesById(ids) : [])).map(gameHeaders);
  return Response.json({
    index: true,
    games,
    nextCursor: nextCursor ? `${nextCursor.offset}-${nextCursor.id}` : null,
  });
}

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const positionRequest = positionQuery(query);
  if (!positionRequest) return error("fen is not a valid position");
  const filter = filters(query);
  if (!filter) return error("Invalid game filters");
  const { player, playerQuery, color, result, minRating, maxRating, minYear, maxYear } = filter;
  const matches = ({ whiteElo, blackElo, result: gameResult }: {
    whiteElo: number | null; blackElo: number | null; result: string;
  }, year: number) => {
    const rating = averageGameRating(whiteElo ?? 0, blackElo ?? 0);
    return (!result || gameResult === result) &&
      rating >= minRating && rating <= maxRating && year >= minYear && year <= maxYear;
  };

  if (playerQuery !== null) {
    const raw = query.get("cursor");
    const offsets = playerOffsets(raw);
    if (!offsets && raw !== "0") return error("Invalid playerQuery cursor");
    return serve(request, async (reader) => {
      if (await reader.hasPositionIndex()) {
        return indexedPlayerGames(reader, positionRequest.key, positionRequest.fen, raw, filter);
      }
      if (!offsets) return error("Invalid playerQuery cursor");
      return playerQueryGames(reader, positionRequest.key, positionRequest.fen, playerQuery, offsets, color, matches);
    }, { filtered: true });
  }

  const rawCursor = query.get("cursor");
  const cursor = pageCursor(query);
  if (player !== null) {
    if (rawCursor !== "0" && !playerOffsets(rawCursor) && Number.isNaN(cursor)) {
      return error("Invalid player cursor");
    }
  } else if (Number.isNaN(cursor) && !INDEX_CURSOR.test(rawCursor ?? "")) {
    return error("cursor must be a nonnegative integer");
  }
  const filtered = ["player", "result", "minRating", "maxRating", "minYear", "maxYear"].some((name) => query.has(name));

  return serve(request, async (reader) => {
    if (await reader.hasPositionIndex()) {
      if (player !== null) {
        return indexedPlayerGames(reader, positionRequest.key, positionRequest.fen, rawCursor, filter);
      }
      return indexedGames(reader, positionRequest.key, query, filter);
    }
    if (Number.isNaN(cursor)) return error("cursor must be a nonnegative integer");
    // Retained for v3 benchmark comparisons and rollback.
    const position = await reader.position(positionRequest.key);
    if (!position || cursor >= position.total) return Response.json({ games: [], nextCursor: null });

    const firstPageSize = Math.min(PAGE_SIZE, position.total);
    if (!filtered && !query.has("cursor") && position.gameIds.length >= firstPageSize) {
      const games = (await reader.gamesById(position.gameIds.slice(0, firstPageSize))).map(gameHeaders);
      return Response.json({ games, nextCursor: firstPageSize < position.total ? firstPageSize : null });
    }

    let playerIds: Set<number> | undefined;
    if (player) {
      const entry = await reader.playerById(player);
      if (!entry) return error("Player not found", 404);
      const postings = await reader.playerGameIds(entry, 0, entry.count);
      playerIds = new Set(postings.filter((row) => !color || row.color === color).map(({ id }) => id));
    }

    const postings = await reader.positionGames(position, cursor, filtered ? SCAN_LIMIT : PAGE_SIZE);
    const ids: number[] = [];
    let next = cursor;
    for (const row of postings) {
      next += 1;
      if ((!playerIds || playerIds.has(row.id)) && matches(row, row.year)) {
        ids.push(row.id);
        if (ids.length === PAGE_SIZE) break;
      }
    }
    const games = ids.length ? (await reader.gamesById(ids)).map(gameHeaders) : [];
    return Response.json({ games, nextCursor: next < position.total ? next : null });
  }, { filtered });
}
