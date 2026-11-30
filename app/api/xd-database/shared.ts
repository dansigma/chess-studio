import { env } from "cloudflare:workers";
import { isExplorerFen } from "@/src/lib/request-validation";
import { clientIp, createRouteLimiter, rateLimitKey } from "@/src/lib/rate-limit";
import { tooManyRequests } from "@/src/lib/rate-limit-response";
import { XD_DATABASE_PREFIX, XD_DATABASE_VERSION } from "@/src/lib/xd-database/manifest";
import type { GameRecord } from "@/src/lib/xd-database/format";
import { treeKeyOfFen, XdDatabaseReader } from "@/src/lib/xd-database/reader";

import { cacheXdRanges, xdEdgeCache } from "./range-cache";
import { deferCacheWrite, newTiming, serverTiming, timedR2, withTiming } from "./timing";

type Bucket = {
  get(key: string, options?: { range: { offset: number; length: number } }):
    Promise<{ size?: number; arrayBuffer(): Promise<ArrayBuffer> } | null>;
};

const readers = new WeakMap<Bucket, { origin: string; reader: XdDatabaseReader }>();
const limiter = createRouteLimiter({ limit: 60, windowMs: 60_000, bindingName: "RL_60_MIN" });
const PUBLIC_CACHE = "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400";
const FILTERED_CACHE = "public, max-age=30, s-maxage=60";

export const PAGE_SIZE = 20;
export type IdParams = { params: Promise<{ id: string }> };

export function error(message: string, status = 400): Response {
  return Response.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
}

export function positionQuery(query: URLSearchParams) {
  const fen = query.get("fen");
  if (!isExplorerFen(fen)) return null;
  const key = treeKeyOfFen(fen);
  return key === null ? null : { fen, key };
}

export function unsignedInteger(value: string): number {
  if (!/^\d{1,16}$/.test(value)) return NaN;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : NaN;
}

export function pageCursor(query: URLSearchParams): number {
  return unsignedInteger(query.get("cursor") ?? "0");
}

export function gameHeaders({ id, game }: { id: number; game: GameRecord }): { id: number } & Omit<GameRecord, "moves"> {
  const headers: Omit<GameRecord, "moves"> & { moves?: string } = { ...game };
  delete headers.moves;
  return { id, ...headers };
}

/** Games a player's lines are built from: the newest ones, cut to the tree's depth. */
export const LINES_GAMES = 200;
export const LINES_PLIES = 50;

export async function playerLines(
  reader: XdDatabaseReader,
  player: { start: number; count: number },
) {
  const postings = await reader.playerGameIds(player, 0, LINES_GAMES);
  const loaded = postings.length ? await reader.gamesById(postings.map((row) => row.id)) : [];
  const byId = new Map(loaded.map((row) => [row.id, row.game]));
  const games = postings.flatMap(({ id, color }) => {
    const game = byId.get(id);
    if (!game) return [];
    const { moves, white, black, whiteElo, blackElo, result, date, event, eco, openingEco, openingName } = game;
    const playerResult = result === "1/2-1/2"
      ? "draw" as const
      : (result === "1-0") === (color === "white") ? "win" as const : "loss" as const;
    return [{
      id, white, black, whiteElo, blackElo, result, date, event, eco: eco ?? openingEco, opening: openingName, color, playerResult,
      moves: moves.split(" ").slice(0, LINES_PLIES).join(" "),
    }];
  });
  return { total: player.count, games };
}

function withServerTiming(response: Response, value: string): Response {
  // Responses from the cache may have immutable headers: build a new one.
  const headers = new Headers(response.headers);
  headers.set("Server-Timing", value);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

export async function serve(
  request: Request,
  load: (reader: XdDatabaseReader) => Promise<Response>,
  { filtered = false, skipEdgeCache = false } = {},
): Promise<Response> {
  const started = performance.now();
  const edge = skipEdgeCache ? undefined : xdEdgeCache();
  const edgeState = edge ? "miss" : "off";
  const url = new URL(request.url);
  url.searchParams.set("__xd_version", String(XD_DATABASE_VERSION));
  url.searchParams.sort();
  const key = url.href;
  try {
    const cached = await edge?.match(key);
    if (cached) return withServerTiming(cached, serverTiming(undefined, performance.now() - started, "hit"));
  } catch {
    // The edge cache is optional. Serve from R2 when it is unavailable.
  }

  const verdict = await limiter.checkAsync(rateLimitKey("xd-database", clientIp(request.headers)));
  if (!verdict.ok) return tooManyRequests(verdict);
  const bucket = (env as unknown as { XD_DATABASE?: Bucket }).XD_DATABASE;
  if (!bucket) return error("Database unavailable", 503);

  // The reader is shared by the isolate; this request's timing reaches its source through AsyncLocalStorage.
  let entry = readers.get(bucket);
  if (entry?.origin !== url.origin) {
    const reader = new XdDatabaseReader(cacheXdRanges(url.origin, (file, range) => timedR2(async () => {
      const object = await bucket.get(`${XD_DATABASE_PREFIX}${file}`, range && {
        range: { offset: range.start, length: range.end - range.start },
      });
      if (!object) throw new Error(`Missing database file ${file}`);
      const bytes = new Uint8Array(await object.arrayBuffer());
      // A whole file is cached as immutable: never accept a short read.
      if (!range && object.size !== undefined && bytes.byteLength !== object.size) {
        throw new Error(`Short read of database file ${file}`);
      }
      return bytes;
    })));
    entry = { origin: url.origin, reader };
    readers.set(bucket, entry);
  }
  const reader = entry.reader;
  const timing = newTiming();
  const timingHeader = () => serverTiming(timing, performance.now() - started, edgeState);

  let response: Response;
  try {
    response = await withTiming(timing, async () => {
      await reader.hasPositionIndex();
      return load(reader);
    });
  } catch (cause) {
    console.error("[xd-database] read failed", cause);
    return withServerTiming(error("Database unavailable", 503), timingHeader());
  }
  if (!response.ok) return withServerTiming(response, timingHeader());
  response.headers.set("Cache-Control", filtered ? FILTERED_CACHE : PUBLIC_CACHE);
  response.headers.set("X-XD-Database-Version", String(XD_DATABASE_VERSION));
  if (edge) {
    // Clone before Server-Timing is set: the cached copy carries no per-request header.
    const stored = response.clone();
    await deferCacheWrite(() => edge.put(key, stored));
  }
  response.headers.set("Server-Timing", timingHeader());
  return response;
}
