import assert from "node:assert/strict";
import { test } from "node:test";
import { chesscomDossierCache, type ChesscomDossierMonth } from "./chesscom-dossier-cache";
import { downloadChesscomDossierGames, type ChesscomDossierSession } from "./chesscom-dossier";

const base = "https://api.chess.com/pub/player/magnus/games";
const session = (): ChesscomDossierSession => ({ months: null, entries: new Map() });
const options = {
  username: "Magnus", color: "white" as const, timeClass: "blitz", limit: 2,
  signal: new AbortController().signal, onProgress: () => {}, onPause: () => {},
};

function game(id: number, color = "white", timeClass = "blitz") {
  return { url: `https://www.chess.com/game/live/${id}`, [color]: { username: "MAGNUS" }, time_class: timeClass };
}

test("walks newest first to the target, retaining only matching games as it streams", async (t) => {
  const calls = t.mock.method(globalThis, "fetch", async (url: string) => {
    if (url.endsWith("/archives")) return Response.json({ archives: [`${base}/2025/01`, `${base}/2025/02`, `${base}/2025/03`] });
    if (url.endsWith("/03")) {
      // A raw tail of 2,000 would drop the matching game before filtering.
      const excluded = Array.from({ length: 2_000 }, (_, index) =>
        index % 2 === 0 ? game(index + 4, "black") : game(index + 4, "white", "rapid"));
      return Response.json({ games: [game(3), ...excluded] });
    }
    if (url.endsWith("/02")) return Response.json({ games: [game(1), game(2)] });
    assert.fail("stops before January");
  });
  const progress: string[][] = [];
  const active = session();
  const result = await downloadChesscomDossierGames(active, {
    ...options, onProgress: ({ games }) => progress.push(games.map(({ id }) => id)),
  });
  assert.deepEqual(progress, [["3"]]);
  assert.deepEqual(result.games.map(({ id }) => id), ["3", "2"]);
  assert.equal(result.hasMore, true);
  assert.equal(calls.mock.callCount(), 3);

  const extended = await downloadChesscomDossierGames(active, { ...options, limit: 3 });
  assert.deepEqual(extended.games.map(({ id }) => id), ["3", "2", "1"]);
  assert.equal(calls.mock.callCount(), 3);
});

test("walks at most 60 months and reports skipped months as partial", async (t) => {
  const archives = Array.from({ length: 72 }, (_, index) =>
    `${base}/${2015 + Math.floor(index / 12)}/${String(index % 12 + 1).padStart(2, "0")}`);
  const calls = t.mock.method(globalThis, "fetch", async (url: string) => {
    if (url.endsWith("/archives")) return Response.json({ archives });
    if (url === archives.at(-1)) return new Response(null, { status: 503 });
    return Response.json({ games: [game(1, "white", "bullet")] });
  });
  const result = await downloadChesscomDossierGames(session(), { ...options, timeClass: "all" });
  assert.deepEqual(result, { games: [], partial: true, hasMore: false });
  assert.equal(calls.mock.callCount(), 61);
  assert.equal(calls.mock.calls.at(-1)?.arguments[0], archives.at(-60));
});

test("reuses past months and revalidates the current month on the next visit", async (t) => {
  const entries = new Map<string, ChesscomDossierMonth>();
  t.mock.method(chesscomDossierCache, "read", async (key: string) => entries.get(key));
  t.mock.method(chesscomDossierCache, "write", async (key: string, entry: ChesscomDossierMonth) => entries.set(key, entry));
  const current = new Date().toISOString().slice(0, 7).replace("-", "/");
  const calls = t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (url.endsWith("/archives")) return Response.json({ archives: [`${base}/2025/01`, `${base}/${current}`] });
    if (url.endsWith(current)) {
      if (new Headers(init.headers).has("if-none-match")) {
        assert.equal(new Headers(init.headers).get("if-none-match"), '"month"');
        return new Response(null, { status: 304 });
      }
      return Response.json({ games: [game(2)] }, { headers: { etag: '"month"' } });
    }
    return Response.json({ games: [game(1)] });
  });

  const first = await downloadChesscomDossierGames(session(), options);
  assert.deepEqual(first.games.map(({ id }) => id), ["2", "1"]);
  assert.equal(calls.mock.callCount(), 3);
  assert.ok(entries.has("chesscom:magnus:2025-01:white:blitz"));

  const second = await downloadChesscomDossierGames(session(), options);
  assert.deepEqual(second, first);
  assert.equal(calls.mock.callCount(), 5);
  assert.equal(calls.mock.calls.at(-1)?.arguments[0], `${base}/${current}`);
});

test("waits one minute after a 429 and retries the same month", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  let attempts = 0;
  const calls = t.mock.method(globalThis, "fetch", async (url: string) => {
    if (url.endsWith("/archives")) return Response.json({ archives: [`${base}/2025/01`] });
    return ++attempts === 1 ? new Response(null, { status: 429 }) : Response.json({ games: [game(1)] });
  });
  const paused = Promise.withResolvers<void>();
  const changes: boolean[] = [];
  const result = downloadChesscomDossierGames(session(), {
    ...options,
    onPause: (value) => { changes.push(value); if (value) paused.resolve(); },
  });
  await paused.promise;
  t.mock.timers.tick(59_999);
  assert.equal(calls.mock.callCount(), 2);
  t.mock.timers.tick(1);
  assert.equal((await result).games[0]?.id, "1");
  assert.deepEqual(changes, [true, false]);
  assert.equal(calls.mock.callCount(), 3);
});
