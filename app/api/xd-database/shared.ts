import { createHash, timingSafeEqual } from "node:crypto";
import { env } from "cloudflare:workers";
import { isExplorerFen } from "@/src/lib/request-validation";
import { clientIp, createRouteLimiter, rateLimitKey } from "@/src/lib/rate-limit";
import { tooManyRequests } from "@/src/lib/rate-limit-response";
import { XD_DATABASE_VERSION, XD_LEGACY_RELEASE } from "@/src/lib/xd-database/manifest";
import type { GameRecord } from "@/src/lib/xd-database/format";
import { treeKeyOfFen, XdDatabaseReader, type XdRangeSource } from "@/src/lib/xd-database/reader";

import { originAvailable, readOrigin, recordOriginResult, xdOrigin, type XdOriginEnv } from "./origin";
import { cacheXdRanges, xdEdgeCache } from "./range-cache";
import { deferCacheWrite, forcedOrigin, newTiming, originSkipped, serverTiming, timedDecode, timedOrigin, timedR2, withTiming } from "./timing";

type Bucket = {
  get(key: string, options?: { range: { offset: number; length: number } }):
    Promise<{ size?: number; arrayBuffer(): Promise<ArrayBuffer> } | null>;
};

const readers = new WeakMap<Bucket, Map<number, { origin: string; reader: XdDatabaseReader }>>();
const INDEXED_BENCHMARK_RELEASE = 4;
const NO_STORE = "private, no-store";

function validStagingKey(request: Request, secret?: string) {
  const key = request.headers.get("X-XD-Staging-Key");
  if (!secret || !key) return false;
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(key), digest(secret));
}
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
  offset = 0,
  full = false,
) {
  const postings = await reader.playerGameIds(player, offset, LINES_GAMES);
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
      moves: full ? moves : moves.split(" ").slice(0, LINES_PLIES).join(" "),
    }];
  });
  return { total: player.count, games };
}

function withServerTiming(response: Response, value: string, privateResponse: boolean): Response {
  // Responses from the cache may have immutable headers: build a new one.
  const headers = new Headers(response.headers);
  headers.set("Server-Timing", value);
  if (privateResponse) headers.set("Cache-Control", NO_STORE);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

/** One read: the São Paulo origin when configured and healthy, otherwise (and on any failure) R2. */
async function readRelease(bucket: Bucket, version: number, ...[file, range]: Parameters<XdRangeSource>) {
  const origin = xdOrigin(env as XdOriginEnv);
  const forced = forcedOrigin();
  // A forced benchmark read ignores the breaker.
  if (origin && forced !== false && (forced || (!originSkipped() && originAvailable()))) {
    try {
      const bytes = await timedOrigin(() => readOrigin(origin, version, file, range));
      recordOriginResult(true);
      return bytes;
    } catch (cause) {
      recordOriginResult(false);
      console.warn("[xd-database] origin read failed, using R2", cause);
    }
  }
  return timedR2(async () => {
    const object = await bucket.get(`xd-database/v${version}/${file}`, range && {
      range: { offset: range.start, length: range.end - range.start },
    });
    if (!object) throw new Error(`Missing database file ${file}`);
    const bytes = new Uint8Array(await object.arrayBuffer());
    // A whole file is cached as immutable: never accept a short read.
    if (!range && object.size !== undefined && bytes.byteLength !== object.size) {
      throw new Error(`Short read of database file ${file}`);
    }
    return bytes;
  }, Boolean(range));
}

export async function serve(
  request: Request,
  load: (reader: XdDatabaseReader) => Promise<Response>,
  { filtered = false, release }: { filtered?: boolean; release?: number } = {},
): Promise<Response> {
  const started = performance.now();
  const bindings = env as { XD_DATABASE?: Bucket; XD_STAGING_KEY?: string };
  const authorized = validStagingKey(request, bindings.XD_STAGING_KEY);
  const url = new URL(request.url);
  // The authenticated benchmark can bypass the response cache on either release.
  const benchmark = authorized ? url.searchParams.get("__xd_bench") : null;
  const selected = benchmark ?? (authorized ? url.searchParams.get("__xd_compare") : null);
  const comparisonRelease = selected === "3" ? XD_LEGACY_RELEASE : selected === "4" || (authorized && selected === null) ? INDEXED_BENCHMARK_RELEASE : undefined;
  // `__xd_origin=0|1` forces R2 or the origin, and is never cached.
  const originParam = authorized ? url.searchParams.get("__xd_origin") : null;
  const forceOrigin = originParam === "1" ? true : originParam === "0" ? false : undefined;
  const bypass = benchmark === "3" || benchmark === "4" || forceOrigin !== undefined;
  const version = release ?? comparisonRelease ?? XD_DATABASE_VERSION;
  const privateResponse = comparisonRelease !== undefined || bypass;
  const edge = bypass ? undefined : xdEdgeCache();
  const edgeState = edge ? "miss" : "off";
  url.searchParams.set("__xd_version", String(version));
  if (authorized) {
    url.searchParams.delete("__xd_bench");
    url.searchParams.delete("__xd_compare");
    url.searchParams.delete("__xd_origin");
  }
  // SIG-1582: the player search ignores case and spacing, so those share an entry.
  const playerQuery = url.searchParams.get("playerQuery");
  if (playerQuery !== null) url.searchParams.set("playerQuery", playerQuery.trim().replace(/\s+/g, " ").toLowerCase());
  url.searchParams.sort();
  const key = url.href;
  try {
    const cached = await edge?.match(key);
    if (cached) return withServerTiming(cached, serverTiming(undefined, performance.now() - started, "hit"), privateResponse);
  } catch {
    // The edge cache is optional. Serve from R2 when it is unavailable.
  }

  const verdict = await limiter.checkAsync(rateLimitKey("xd-database", clientIp(request.headers)));
  if (!verdict.ok) {
    const response = tooManyRequests(verdict);
    if (privateResponse) response.headers.set("Cache-Control", NO_STORE);
    return response;
  }
  const bucket = bindings.XD_DATABASE;
  if (!bucket) {
    const response = error("Database unavailable", 503);
    if (privateResponse) response.headers.set("Cache-Control", NO_STORE);
    return response;
  }

  // The reader is shared by the isolate; this request's timing reaches its source through AsyncLocalStorage.
  let versions = readers.get(bucket);
  if (!versions) readers.set(bucket, versions = new Map());
  let entry = versions.get(version);
  if (entry?.origin !== url.origin) {
    const reader = new XdDatabaseReader(
      cacheXdRanges(url.origin, (file, range) => readRelease(bucket, version, file, range), version),
      timedDecode,
    );
    entry = { origin: url.origin, reader };
    versions.set(version, entry);
  }
  const reader = entry.reader;
  const timing = newTiming(privateResponse);
  if (xdOrigin(env as XdOriginEnv)) timing.origin = { reads: 0, ms: 0, fallbacks: 0 };
  timing.forceOrigin = forceOrigin;
  // The origin is in São Paulo: from other continents R2 is closer, and timeouts would trip the breaker.
  const continent = (request as Request & { cf?: { continent?: string } }).cf?.continent;
  timing.skipOrigin = continent !== undefined && continent !== "SA";
  const timingHeader = () => serverTiming(timing, performance.now() - started, edgeState);

  let response: Response;
  try {
    response = await withTiming(timing, async () => {
      await reader.hasPositionIndex();
      return load(reader);
    });
  } catch (cause) {
    console.error("[xd-database] read failed", cause);
    return withServerTiming(error("Database unavailable", 503), timingHeader(), privateResponse);
  }
  if (!response.ok) return withServerTiming(response, timingHeader(), privateResponse);
  response.headers.set("Cache-Control", filtered ? FILTERED_CACHE : PUBLIC_CACHE);
  response.headers.set("X-XD-Database-Version", String(version));
  if (edge) {
    // Clone before Server-Timing is set: the cached copy carries no per-request header.
    const stored = response.clone();
    await deferCacheWrite(() => edge.put(key, stored));
  }
  if (privateResponse) response.headers.set("Cache-Control", NO_STORE);
  response.headers.set("Server-Timing", timingHeader());
  return response;
}
