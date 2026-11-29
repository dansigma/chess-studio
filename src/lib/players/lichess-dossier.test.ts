import assert from "node:assert/strict";
import test from "node:test";
import { downloadLichessDossierGames, mergeDossierGames, readLichessDossierStream } from "./lichess-dossier.ts";
import { lichessGamesSince } from "./lichess.ts";
import { mapLichessGame } from "./lichess-game.ts";
import type { PlayerGame } from "@/src/lib/player-types";

test("the streamed mapper matches the server on split lines, clocks and openings", async (t) => {
  const fixture = {
    id: "first",
    winner: "black",
    createdAt: 1_700_000_000_000,
    opening: { eco: "B01", name: "Défense scandinave" },
    clocks: [18000, 17990],
    clock: { initial: 180, increment: 2 },
    moves: "e4 d5",
    players: { black: { user: { id: "hikaru" } } },
  };
  const text = [JSON.stringify(fixture), JSON.stringify({ id: "second", status: "stalemate" })].join("\n");
  const bytes = new TextEncoder().encode(text);
  const split = bytes.indexOf(195) + 1;
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(bytes.slice(0, split));
      controller.enqueue(bytes.slice(split, split + 2));
      controller.enqueue(bytes.slice(split + 2));
      controller.close();
    },
  });
  t.mock.method(globalThis, "fetch", async () => new Response(text));
  const games: PlayerGame[] = [];
  const count = await readLichessDossierStream(body, "hikaru", new AbortController().signal, (batch) => games.push(...batch));
  assert.equal(count, 2);
  assert.deepEqual(games, await lichessGamesSince("hikaru", 0, 2));
  assert.equal(games[0].opening, "Défense scandinave");
  assert.match(games[0].pgn ?? "", /\[%clk 0:03:00\]/);
});

test("merging updates games by ID and keeps the newest first within the limit", () => {
  const cached = mapLichessGame({ id: "same", createdAt: 2 }, "hikaru", 0);
  const older = { ...cached, id: "older", playedAt: 1 };
  const newer = { ...cached, id: "newer", playedAt: 3 };
  const updated = { ...cached, rated: true };
  assert.deepEqual(mergeDossierGames([cached, older], [updated, newer], 2), [newer, updated]);
});

test("cancelling the stream cancels the reader and frees the download slot", async (t) => {
  let cancelled = false;
  let started!: () => void;
  const firstStreamStarted = new Promise<void>((resolve) => { started = resolve; });
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response(new ReadableStream({
    pull() { started(); },
    cancel() { cancelled = true; },
  })));
  const controller = new AbortController();
  const options = { username: "hikaru", color: "all", perfType: "blitz", max: 500, onBatch() {}, onPause() {} };
  const first = downloadLichessDossierGames({ ...options, signal: controller.signal });
  await firstStreamStarted;
  const next = new AbortController();
  const second = downloadLichessDossierGames({ ...options, signal: next.signal });
  await Promise.resolve();
  assert.equal(fetch.mock.callCount(), 1);
  controller.abort();
  await assert.rejects(first, { name: "AbortError" });
  assert.equal(cancelled, true);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(fetch.mock.callCount(), 2);
  next.abort();
  await assert.rejects(second, { name: "AbortError" });
});

test("HTTP 429 pauses for a full minute and retries only once", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 429 }));
  const pauses: boolean[] = [];
  const download = downloadLichessDossierGames({
    username: "hikaru", color: "all", perfType: "blitz", max: 500,
    signal: new AbortController().signal, onBatch() {}, onPause: (paused) => pauses.push(paused),
  });
  const rejection = assert.rejects(download, /rate limited/);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(pauses, [true]);
  assert.equal(fetch.mock.callCount(), 1);
  t.mock.timers.tick(59_999);
  assert.equal(fetch.mock.callCount(), 1);
  t.mock.timers.tick(1);
  await rejection;
  assert.equal(fetch.mock.callCount(), 2);
  assert.deepEqual(pauses, [true, false]);
});

test("a malformed NDJSON line is skipped instead of failing the download", async (t) => {
  t.mock.method(console, "warn", () => {});
  const text = [JSON.stringify({ id: "a", moves: "e4" }), "{not json", JSON.stringify({ id: "b", moves: "d4" })].join("\n");
  const body = new Response(text).body as ReadableStream<Uint8Array>;
  const games: PlayerGame[] = [];
  const count = await readLichessDossierStream(body, "someone", new AbortController().signal, (batch) => games.push(...batch));
  assert.equal(count, 2);
  assert.deepEqual(games.map((game) => game.id), ["a", "b"]);
});
