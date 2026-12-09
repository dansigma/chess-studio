// SIG-1754: a page of an XD player's lines is fetched once per session and
// shared by every panel that opens the player.
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import type { PlayerHit } from "../player-types.ts";
import {
  XD_PLAYER_PAGE_CACHE_LIMIT,
  invalidateXdPlayerGames,
  loadXdPlayerGames,
  resetXdPlayerGamesCacheForTests,
} from "./players.ts";

const realFetch = globalThis.fetch;

function xdPlayer(username: string): PlayerHit {
  return {
    id: `xadrez-digital:${username}`,
    source: "xadrez-digital",
    username,
    displayName: username,
    subtitle: "Base Xadrez Digital",
  };
}

function linesGame(id: number) {
  return {
    id, white: "Supi, Luis Paulo", black: "Rival", whiteElo: 2500, blackElo: 2400,
    result: "1-0", date: "2024.05.06", event: "Open", eco: "B00", moves: "e4 e5",
    color: "white", playerResult: "win",
  };
}

type Call = { url: URL; signal: AbortSignal | undefined; respond: (r: Response) => void; fail: (e: unknown) => void };
let calls: Call[] = [];
let autoRespond = false;

function respondAuto(url: URL): Response {
  const offset = Number(url.searchParams.get("offset") ?? 0);
  return Response.json({ name: "Supi, Luis Paulo", total: 761, games: [linesGame(offset)] });
}

beforeEach(() => {
  calls = [];
  autoRespond = false;
  resetXdPlayerGamesCacheForTests();
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://x");
    if (autoRespond) {
      calls.push({ url, signal: init?.signal ?? undefined, respond: () => undefined, fail: () => undefined });
      return Promise.resolve(respondAuto(url));
    }
    return new Promise<Response>((resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true });
      calls.push({ url, signal: init?.signal ?? undefined, respond: resolve, fail: reject });
    });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  resetXdPlayerGamesCacheForTests();
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function isAbort(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

test("concurrent callers share one fetch per page, and the settled page is reused", async () => {
  const player = xdPlayer("supi");
  const first = loadXdPlayerGames(player, undefined, undefined, 0);
  const second = loadXdPlayerGames(player, undefined, undefined, 0);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url.href, "http://x/api/xd-database/players/supi/lines?offset=0&full=1");
  await calls[0].respond(Response.json({ name: "Supi, Luis Paulo", total: 761, games: [linesGame(0)] }));
  const [a, b] = await Promise.all([first, second]);
  assert.equal(a.games.length, 1);
  assert.equal(b.games.length, 1);
  assert.equal(a.total, 761);
  assert.equal(a.player.displayName, "Supi, Luis Paulo");

  // A later mount in the same session reuses the settled page.
  const third = await loadXdPlayerGames(player, undefined, undefined, 0);
  assert.equal(calls.length, 1);
  assert.equal(third.games[0].id, "0");
});

test("the un-paged lines request and a full page are different payloads", async () => {
  const player = xdPlayer("supi");
  autoRespond = true;
  await loadXdPlayerGames(player);
  await loadXdPlayerGames(player, undefined, undefined, 0);
  await loadXdPlayerGames(player, undefined, undefined, 200);
  assert.deepEqual(calls.map((call) => call.url.href), [
    "http://x/api/xd-database/players/supi/lines",
    "http://x/api/xd-database/players/supi/lines?offset=0&full=1",
    "http://x/api/xd-database/players/supi/lines?offset=200&full=1",
  ]);
});

test("a failed page is evicted so the next caller retries it", async () => {
  const player = xdPlayer("supi");
  const first = loadXdPlayerGames(player, undefined, undefined, 0);
  const second = loadXdPlayerGames(player, undefined, undefined, 0);
  assert.equal(calls.length, 1);
  await calls[0].respond(Response.json({}, { status: 503 }));
  await assert.rejects(first, /HTTP 503/);
  await assert.rejects(second, /HTTP 503/);

  const retry = loadXdPlayerGames(player, undefined, undefined, 0);
  assert.equal(calls.length, 2);
  await calls[1].respond(Response.json({ name: "Supi, Luis Paulo", total: 1, games: [linesGame(0)] }));
  assert.equal((await retry).total, 1);
});

test("aborting one caller rejects only that caller; the shared fetch runs for the other", async () => {
  const player = xdPlayer("supi");
  const leaving = new AbortController();
  const staying = new AbortController();
  const first = loadXdPlayerGames(player, undefined, leaving.signal, 0);
  const second = loadXdPlayerGames(player, undefined, staying.signal, 0);
  assert.equal(calls.length, 1);

  const firstRejects = assert.rejects(first, isAbort);
  leaving.abort();
  await firstRejects;
  assert.equal(calls[0].signal?.aborted, false, "shared fetch survives one consumer leaving");

  await calls[0].respond(Response.json({ name: "Supi, Luis Paulo", total: 1, games: [linesGame(0)] }));
  assert.equal((await second).games.length, 1);
  assert.equal(calls.length, 1);
});

test("when the last caller aborts, the shared fetch is aborted and forgotten", async () => {
  const player = xdPlayer("supi");
  const controller = new AbortController();
  const pending = loadXdPlayerGames(player, undefined, controller.signal, 0);
  const rejects = assert.rejects(pending, isAbort);
  controller.abort();
  await rejects;
  await tick();
  assert.equal(calls[0].signal?.aborted, true);

  const again = loadXdPlayerGames(player, undefined, undefined, 0);
  assert.equal(calls.length, 2, "an aborted page is refetched, not served from cache");
  await calls[1].respond(Response.json({ name: "Supi, Luis Paulo", total: 1, games: [linesGame(0)] }));
  assert.equal((await again).games.length, 1);
});

test("a caller that arrives in the same tick as an abort rejoins the in-flight fetch", async () => {
  const player = xdPlayer("supi");
  const controller = new AbortController();
  const first = loadXdPlayerGames(player, undefined, controller.signal, 0);
  const firstRejects = assert.rejects(first, isAbort);
  controller.abort();
  // Synchronous remount (StrictMode-style): joins before the deferred abort.
  const second = loadXdPlayerGames(player, undefined, undefined, 0);
  await firstRejects;
  await tick();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].signal?.aborted, false);
  await calls[0].respond(Response.json({ name: "Supi, Luis Paulo", total: 1, games: [linesGame(0)] }));
  assert.equal((await second).games.length, 1);
});

test("an already-aborted caller does not start a fetch", async () => {
  const player = xdPlayer("supi");
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(loadXdPlayerGames(player, undefined, controller.signal, 0), isAbort);
  assert.equal(calls.length, 0);
});

test("settled pages are bounded by an LRU cap", async () => {
  const player = xdPlayer("supi");
  autoRespond = true;
  const offsets = Array.from({ length: XD_PLAYER_PAGE_CACHE_LIMIT + 3 }, (_, i) => i * 200);
  for (const offset of offsets) {
    await loadXdPlayerGames(player, undefined, undefined, offset);
  }
  assert.equal(calls.length, offsets.length);

  const last = offsets.at(-1)!;
  await loadXdPlayerGames(player, undefined, undefined, last);
  assert.equal(calls.length, offsets.length, "the most recent page is still cached");

  await loadXdPlayerGames(player, undefined, undefined, 0);
  assert.equal(calls.length, offsets.length + 1, "the oldest page was evicted and refetches");
});

test("invalidateXdPlayerGames drops one player's pages and leaves others cached", async () => {
  autoRespond = true;
  await loadXdPlayerGames(xdPlayer("supi"), undefined, undefined, 0);
  await loadXdPlayerGames(xdPlayer("lima"), undefined, undefined, 0);
  assert.equal(calls.length, 2);

  invalidateXdPlayerGames("supi");
  await loadXdPlayerGames(xdPlayer("supi"), undefined, undefined, 0);
  await loadXdPlayerGames(xdPlayer("lima"), undefined, undefined, 0);
  assert.equal(calls.length, 3);
  assert.match(calls[2].url.href, /players\/supi\//);
});

test("an explicit fetchImpl bypasses the shared cache", async () => {
  const player = xdPlayer("supi");
  let fetches = 0;
  const fetchImpl = (async () => {
    fetches += 1;
    return Response.json({ name: "Supi, Luis Paulo", total: 1, games: [linesGame(0)] });
  }) as typeof fetch;
  await loadXdPlayerGames(player, fetchImpl, undefined, 0);
  await loadXdPlayerGames(player, fetchImpl, undefined, 0);
  assert.equal(fetches, 2);

  autoRespond = true;
  await loadXdPlayerGames(player, undefined, undefined, 0);
  assert.equal(calls.length, 1, "the bypassed loads did not populate the cache");
});
