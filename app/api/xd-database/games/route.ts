import { GAME_RESULTS, POSITION_GAME_BYTES, averageGameRating, type PlayerEntry } from "@/src/lib/xd-database/format";
import type { DirectoryPlayer, XdDatabaseReader } from "@/src/lib/xd-database/reader";
import { error, gameHeaders, pageCursor, PAGE_SIZE, positionQuery, serve, unsignedInteger } from "../shared";

import { PLAYER_ID, playerOffsets, playerQueryGames, replayReaches, targetShape } from "./player-query";
import { continuationPosition } from "./continuation";

const CONTINUATION_LIMIT = 256;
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

  const { player, playerQuery, color } = filter;
  let found: DirectoryPlayer[] | undefined;
  let missing = false;
  const playerGameIds = async () => {
    let entries: PlayerEntry[];
    if (player) {
      const entry = await reader.playerById(player);
      missing = !entry;
      entries = entry ? [entry] : [];
    } else {
      found = await reader.searchPlayersByWords(playerQuery!, 21);
      entries = found.slice(0, 20);
    }
    const chunks = entries.flatMap((entry) => Array.from(
      { length: Math.ceil(entry.count / 16384) },
      (_, i) => reader.playerGameIds(entry, i * 16384, 16384),
    ));
    const playerIds = new Set<number>();
    for (const rows of await Promise.all(chunks)) {
      for (const { id, color: side } of rows) {
        if (!color || side === color) playerIds.add(id);
      }
    }
    return playerIds;
  };
  // The position is looked up while the player's games load.
  const playerIds = player || playerQuery ? playerGameIds() : undefined;
  const { ids, nextCursor, verified } = await reader.positionPostings(key, { ...filter, cursor, playerIds, limit: PAGE_SIZE });
  if (missing) return error("Player not found", 404);
  const games = (verified ?? (ids.length ? await reader.gamesById(ids) : [])).map(gameHeaders);
  return Response.json({
    index: true,
    games,
    nextCursor: nextCursor ? `${nextCursor.offset}-${nextCursor.id}` : null,
    ...(found && {
      players: found.slice(0, 20).map(({ id, name, count }) => ({ id, name, count })),
      playersCapped: found.length > 20,
    }),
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
    if (!offsets && raw !== "0" && !INDEX_CURSOR.test(raw ?? "")) return error("Invalid playerQuery cursor");
    return serve(request, async (reader) => {
      if (await reader.hasPositionIndex()) return indexedGames(reader, positionRequest.key, query, filter);
      if (!offsets) return error("Invalid playerQuery cursor");
      return playerQueryGames(reader, positionRequest.key, positionRequest.fen, playerQuery, offsets, color, matches);
    }, { filtered: true });
  }

  const cursor = pageCursor(query);
  if (Number.isNaN(cursor) && !INDEX_CURSOR.test(query.get("cursor") ?? "")) return error("cursor must be a nonnegative integer");
  const filtered = ["player", "result", "minRating", "maxRating", "minYear", "maxYear"].some((name) => query.has(name));

  return serve(request, async (reader) => {
    if (await reader.hasPositionIndex()) return indexedGames(reader, positionRequest.key, query, filter);
    if (Number.isNaN(cursor)) return error("cursor must be a nonnegative integer");
    const indexed = await reader.position(positionRequest.key);
    const line = query.get("line");
    const prefix = !indexed && line ? await continuationPosition(reader, line, positionRequest.key) : null;
    const position = indexed ?? prefix;
    if (!position || cursor >= position.total) return Response.json({ games: [], nextCursor: null });

    if (prefix && prefix.total > CONTINUATION_LIMIT) {
      return Response.json({ games: [], nextCursor: null, continuation: true, truncated: true });
    }

    const firstPageSize = Math.min(PAGE_SIZE, position.total);
    if (!prefix && !filtered && !query.has("cursor") && position.gameIds.length >= firstPageSize) {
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

    if (prefix) {
      const postings = await reader.positionGames(prefix, 0, prefix.total);
      // The posting list already has the tree's rating/date order.
      const candidates = postings.filter((row) => (!playerIds || playerIds.has(row.id)) && matches(row, row.year));
      const target = targetShape(positionRequest.fen);
      const records = candidates.length ? await reader.gamesById(candidates.map(({ id }) => id)) : [];
      const games = records
        .filter(({ game }) => replayReaches(game.moves, Infinity, positionRequest.key, target))
        .map(gameHeaders);
      return Response.json({ games, nextCursor: null, continuation: true });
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
