// SIG-1333: one hook for any player's games (local files first, else the API).
import { after, afterEach, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { setupDom, teardownDom } from "../../test-utils/dom.ts";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { PlayerGame, PlayerGamesResponse, PlayerHit } from "@/src/lib/player-types";
import { lichessDossierCache } from "@/src/lib/players/lichess-dossier-cache";
import { resetXdPlayerGamesCacheForTests } from "@/src/lib/xd-database/players";
import type { FileDatabase } from "@/src/lib/user-files";

const { usePlayerGames, useJoinedPlayerGames } = await import("./use-player-games.ts");
const { useStudioStore } = await import("@/src/store/studio-store.ts");
const { EMPTY_FILES } = await import("@/src/lib/user-files.ts");

const realFetch = globalThis.fetch;

const LICHESS: PlayerHit = { id: "lichess:magnus", source: "lichess", username: "magnus", displayName: "Magnus", subtitle: "2800" };
const CHESSCOM: PlayerHit = { ...LICHESS, id: "chesscom:magnus", source: "chesscom" };
const LOCAL: PlayerHit = { id: "studio:Local", source: "studio", username: "Local", displayName: "Local", subtitle: "Studio database", inDatabases: true };
const BOOK: PlayerHit = { id: "studio:Book", source: "studio", username: "Book", displayName: "Book", subtitle: "Sample" };
const XD: PlayerHit = { id: "xadrez-digital:3-7", source: "xadrez-digital", username: "3-7", displayName: "3-7", subtitle: "" };

function remoteGame(id: string): PlayerGame {
  return {
    id, winner: "white", whiteName: "A", whiteRating: null, blackName: "B", blackRating: null, year: 2024, month: 1,
    event: null, eco: null, opening: null, color: "white", playerResult: "win", playedAt: 1,
  };
}

const databases: FileDatabase[] = [
  {
    id: "d1", remoteId: null, name: "mine", folderId: null,
    games: [{
      id: "f1", white: "Local", black: "Other", result: "0-1", event: "Blitz", date: "2024.01.02",
      pgn: '[White "Local"]\n[Black "Other"]\n\n1. e4 e5 0-1\n', title: "",
    }],
  },
];

type Call = { url: URL; signal: AbortSignal | undefined; respond: (r: Response) => void; fail: (e: unknown) => void };
let calls: Call[] = [];

before(() => setupDom());
after(() => teardownDom());
beforeEach(() => {
  calls = [];
  resetXdPlayerGamesCacheForTests();
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>((resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true });
      calls.push({ url: new URL(String(input), "http://x"), signal: init?.signal ?? undefined, respond: resolve, fail: reject });
    })) as typeof fetch;
  act(() => useStudioStore.setState({ files: { ...EMPTY_FILES, databases } }));
});
afterEach(() => {
  cleanup();
  globalThis.fetch = realFetch;
  useStudioStore.setState({ files: EMPTY_FILES });
});

const json = (body: Partial<PlayerGamesResponse>, status = 200) =>
  new Response(JSON.stringify(body), { status });

test("a local player is read from memory without any request", () => {
  const { result } = renderHook(() => usePlayerGames(LOCAL));
  assert.equal(calls.length, 0);
  assert.equal(result.current.loading, false);
  assert.equal(result.current.games.length, 1);
  assert.equal(result.current.games[0].playerResult, "loss");
  assert.equal(result.current.games[0].timeClass, "blitz");
  assert.equal(result.current.noGames, false);
});

test("no player means nothing to load", () => {
  const { result } = renderHook(() => usePlayerGames(null));
  assert.equal(calls.length, 0);
  assert.equal(result.current.loading, false);
  assert.equal(result.current.noGames, false);
});

test("Chess.com opens directly in the dossier and aborts its monthly request on close", async () => {
  const { result, rerender } = renderHook(
    ({ player }) => usePlayerGames(player), { initialProps: { player: CHESSCOM as PlayerHit | null } },
  );
  assert.equal(result.current.loading, true);
  await waitFor(() => assert.equal(calls.length, 1));
  assert.equal(calls[0].url.href, "https://api.chess.com/pub/player/magnus/games/archives");
  await act(async () => calls[0].respond(Response.json({ archives: [
    "https://api.chess.com/pub/player/magnus/games/2025/01",
    "https://api.chess.com/pub/player/magnus/games/2025/02",
  ] })));
  await waitFor(() => assert.equal(calls.length, 2));
  await act(async () => calls[1].respond(Response.json({ games: [{
    url: "https://www.chess.com/game/live/123", white: { username: "Magnus" }, time_class: "blitz",
  }] })));
  await waitFor(() => assert.equal(calls.length, 3));
  assert.equal(result.current.games[0]?.id, "123");
  assert.equal(result.current.loading, true);
  rerender({ player: null });
  assert.equal(calls[2].signal?.aborted, true);
  assert.deepEqual(result.current.games, []);
});

test("an XD player loads from the lines endpoint and can retry an unavailable source", async () => {
  const { result } = renderHook(() => usePlayerGames(XD));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url.pathname, "/api/xd-database/players/3-7/lines");
  await act(async () => calls[0].respond(json({}, 503)));
  assert.match(result.current.error ?? "", /HTTP 503/);

  act(() => result.current.retry());
  assert.equal(calls.length, 2);
  assert.equal(result.current.loading, true);
  await act(async () => calls[1].respond(Response.json({
    name: "Lima, Lucas", total: 1, games: [{
      id: 12, white: "Lima, Lucas", black: "Other", whiteElo: null, blackElo: null, result: "1-0",
      date: "2025.01.01", event: null, eco: "C20", opening: "King's Pawn Game",
      moves: "e4 e5", color: "white", playerResult: "win",
    }],
  })));

  assert.equal(result.current.loading, false);
  assert.equal(result.current.error, null);
  assert.equal(result.current.displayName, "Lima, Lucas");
  assert.equal(result.current.total, 1);
  assert.equal(result.current.truncated, false);
  assert.equal(result.current.games[0].xdId, 12);
  assert.equal(result.current.games[0].opening, "King's Pawn Game");
});

function xdLinesPage(offset: number, count: number) {
  return Response.json({
    name: "Lima, Lucas",
    total: 201,
    games: Array.from({ length: count }, (_, i) => ({
      id: offset + i, white: "Lima, Lucas", black: "Other", whiteElo: null, blackElo: null, result: "1-0",
      date: "2025.01.01", event: null, eco: "C20", opening: null,
      moves: "e4 e5", color: "white", playerResult: "win",
    })),
  });
}

test("SIG-1754: two panels for the same XD player share each page fetch", async () => {
  const first = renderHook(() => usePlayerGames(XD, undefined, 2000, true));
  const second = renderHook(() => usePlayerGames(XD, undefined, 2000, true));
  assert.equal(calls.length, 1, "both panels join the first page fetch");
  assert.equal(calls[0].url.searchParams.get("offset"), "0");

  await act(async () => calls[0].respond(xdLinesPage(0, 200)));
  await waitFor(() => assert.equal(calls.length, 2));
  assert.equal(calls[1].url.searchParams.get("offset"), "200");

  await act(async () => calls[1].respond(xdLinesPage(200, 1)));
  await waitFor(() => {
    assert.equal(first.result.current.loading, false);
    assert.equal(second.result.current.loading, false);
  });
  assert.equal(first.result.current.games.length, 201);
  assert.equal(second.result.current.games.length, 201);
  assert.equal(calls.length, 2, "one request per page for both panels");
});

test("SIG-1754: unmounting one XD panel does not abort the shared page fetch", async () => {
  const first = renderHook(() => usePlayerGames(XD));
  const second = renderHook(() => usePlayerGames(XD));
  assert.equal(calls.length, 1);

  first.unmount();
  assert.equal(calls[0].signal?.aborted, false, "the other panel still needs the fetch");

  await act(async () => calls[0].respond(xdLinesPage(0, 1)));
  await waitFor(() => assert.equal(second.result.current.loading, false));
  assert.equal(second.result.current.games.length, 1);
  assert.equal(calls.length, 1);
});

test("SIG-1754: retry after a successful XD load bypasses the shared page cache", async () => {
  const { result } = renderHook(() => usePlayerGames(XD));
  await act(async () => calls[0].respond(xdLinesPage(0, 1)));
  await waitFor(() => assert.equal(result.current.loading, false));

  act(() => result.current.retry());
  await waitFor(() => assert.equal(calls.length, 2, "an explicit reload fetches again"));
  await act(async () => calls[1].respond(xdLinesPage(0, 1)));
  await waitFor(() => assert.equal(result.current.loading, false));
  assert.equal(result.current.games.length, 1);
});

test("a sample-book studio player not in the files goes to the API", async () => {
  const { result } = renderHook(() => usePlayerGames(BOOK));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url.searchParams.get("source"), "studio");
  await act(async () => calls[0].respond(json({ player: BOOK, games: [], truncated: false })));
  await waitFor(() => assert.equal(result.current.loading, false));
  assert.equal(result.current.noGames, true);
  assert.equal(result.current.error, null);
});

test("errors can be retried", async () => {
  const { result } = renderHook(() => usePlayerGames(BOOK));
  await act(async () => calls[0].respond(json({}, 500)));
  await waitFor(() => assert.ok(result.current.error));
  assert.equal(result.current.loading, false);
  assert.equal(result.current.noGames, false);

  act(() => result.current.retry());
  await waitFor(() => assert.equal(calls.length, 2));
  assert.equal(result.current.loading, true);
  assert.equal(result.current.error, null);
  await act(async () => calls[1].respond(json({ player: BOOK, games: [remoteGame("r2")], truncated: false })));
  await waitFor(() => assert.equal(result.current.loading, false));
  assert.deepEqual(result.current.games.map((g) => g.id), ["r2"]);
});

test("a network failure is an error too", async () => {
  const { result } = renderHook(() => usePlayerGames(BOOK));
  await act(async () => calls[0].fail(new TypeError("offline")));
  await waitFor(() => assert.equal(result.current.error, "offline"));
});

test("changing the player aborts the in-flight request and ignores its answer", async () => {
  const other: PlayerHit = { ...BOOK, id: "studio:SecondBook", username: "SecondBook", displayName: "Second Book" };
  const { result, rerender } = renderHook(({ player }) => usePlayerGames(player), { initialProps: { player: BOOK } });
  assert.equal(calls.length, 1);
  rerender({ player: other });
  assert.equal(calls[0].signal?.aborted, true);
  assert.equal(calls.length, 2);
  assert.equal(result.current.loading, true);
  await act(async () => calls[0].respond(json({ player: BOOK, games: [remoteGame("stale")], truncated: false })));
  assert.equal(result.current.loading, true, "stale answer ignored");
  await act(async () => calls[1].respond(json({ player: other, games: [remoteGame("fresh")], truncated: false })));
  await waitFor(() => assert.deepEqual(result.current.games.map((g) => g.id), ["fresh"]));
});

function lichessGames(startAt: number, count: number) {
  return Array.from({ length: count }, (_, index) => {
    const createdAt = startAt - index;
    return JSON.stringify({
      id: String(createdAt), createdAt, speed: "rapid",
      players: { black: { user: { id: "magnus" } } },
    });
  }).join("\n");
}

test("Lichess streams straight to the dossier, then extends the older game window", async () => {
  const { DEFAULT_OVERVIEW_FILTERS } = await import("@/src/lib/my-games/overview-filters.ts");
  const filters = { ...DEFAULT_OVERVIEW_FILTERS, color: "black" as const, timeClass: "rapid" };
  const { result, rerender } = renderHook(({ limit }) => usePlayerGames(LICHESS, filters, limit), {
    initialProps: { limit: 500 },
  });
  await waitFor(() => assert.equal(calls.length, 1));
  assert.equal(calls[0].url.origin, "https://lichess.org");
  assert.equal(calls[0].url.pathname, "/api/games/user/magnus");
  assert.equal(calls[0].url.searchParams.get("max"), "500");
  assert.equal(calls[0].url.searchParams.get("color"), "black");
  assert.equal(calls[0].url.searchParams.get("perfType"), "rapid");

  const encoder = new TextEncoder();
  let stream!: ReadableStreamDefaultController<Uint8Array>;
  await act(async () => calls[0].respond(new Response(new ReadableStream({
    start(controller) { stream = controller; },
  }))));
  await act(async () => stream.enqueue(encoder.encode(lichessGames(3000, 1) + "\n")));
  assert.equal(result.current.games.length, 1);
  assert.equal(result.current.loading, true);
  await act(async () => {
    stream.enqueue(encoder.encode(lichessGames(2999, 499)));
    stream.close();
  });
  await waitFor(() => assert.equal(result.current.loading, false));
  assert.equal(result.current.games.length, 500);
  assert.equal(result.current.download?.hasMore, true);

  rerender({ limit: 1000 });
  await waitFor(() => assert.equal(calls.length, 2));
  assert.equal(calls[1].url.searchParams.get("until"), "2501");
  assert.equal(calls[1].url.searchParams.get("max"), "500");
  await act(async () => calls[1].respond(new Response(lichessGames(2500, 500))));
  await waitFor(() => assert.equal(result.current.games.length, 1000));

  rerender({ limit: 2000 });
  await waitFor(() => assert.equal(calls.length, 3));
  assert.equal(calls[2].url.searchParams.get("until"), "2001");
  assert.equal(calls[2].url.searchParams.get("max"), "1000");
  await act(async () => calls[2].respond(new Response(lichessGames(2000, 1000))));
  await waitFor(() => assert.equal(result.current.loading, false));
  assert.equal(result.current.games.length, 2000);
  assert.equal(result.current.download?.hasMore, false);
});

test("a cached Lichess dossier renders before the refresh responds and closing aborts it", async (t) => {
  const cached = { ...remoteGame("cached"), playedAt: 2000 };
  const read = t.mock.method(lichessDossierCache, "read", async () => ({ games: [cached], exhausted: true }));
  const { result, rerender } = renderHook<ReturnType<typeof usePlayerGames>, { player: PlayerHit | null }>(
    ({ player }) => usePlayerGames(player),
    { initialProps: { player: LICHESS } },
  );
  await waitFor(() => assert.deepEqual(result.current.games, [cached]));
  await waitFor(() => assert.equal(calls.length, 1));
  assert.deepEqual(read.mock.calls[0].arguments, ["magnus", "all:blitz,rapid,classical,correspondence"]);
  assert.equal(calls[0].url.searchParams.get("since"), "2001");
  rerender({ player: null });
  assert.equal(calls[0].signal?.aborted, true);
  assert.deepEqual(result.current.games, []);
});

test("useJoinedPlayerGames combines accounts, tags sources, prefixes ids and keeps online perf unfiltered for presencial", async () => {
  const { result } = renderHook(() =>
    useJoinedPlayerGames([LOCAL, XD], { preset: "all", timeClass: "presencial", color: "all" }),
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url.pathname, "/api/xd-database/players/3-7/lines");
  await act(async () => calls[0].respond(Response.json({
    name: "Lima, Lucas",
    total: 1,
    games: [{
      id: 1,
      white: "Lima, Lucas",
      black: "Other",
      whiteElo: 2400,
      blackElo: 2300,
      result: "1-0",
      date: "2025.01.01",
      event: "Brasileiro",
      eco: "C50",
      opening: "Italian Game",
      moves: "e4 e5",
      color: "white",
      playerResult: "win",
    }],
  })));

  assert.equal(result.current.loading, false);
  assert.equal(result.current.games.length, 2);
  assert.deepEqual(
    result.current.games.map((g) => g.source),
    ["studio", "xadrez-digital"],
  );
  assert.ok(result.current.games[0]!.id.startsWith(`${LOCAL.id}:`));
  assert.ok(result.current.games[1]!.id.startsWith(`${XD.id}:`));
});
