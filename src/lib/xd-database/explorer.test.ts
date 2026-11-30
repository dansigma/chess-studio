import assert from "node:assert/strict";
import { test } from "node:test";
import { Chess } from "chess.js";
import { applyXdGames, createXdExplorer, fetchXdGames, fetchXdMoves } from "./explorer.ts";

test("loads the database tree, SAN, opening, counts and optional game headers", async () => {
  const chess = new Chess();
  chess.move("e4");
  const fen = chess.fen();
  const paths: string[] = [];
  const fetchImpl: typeof fetch = async (input) => {
    const url = new URL(String(input), "https://example.test");
    assert.equal(url.searchParams.get("fen"), fen);
    paths.push(url.pathname);
    return Response.json(url.pathname.endsWith("/tree") ? {
      opening: { eco: "B00", name: "King's Pawn Opening" },
      total: 12,
      moves: [{ uci: "e7e5", white: 4, draws: 3, black: 2, averageRating: 2380, lastYear: 2025 }],
    } : {
      games: [{ id: 0, white: "White", black: "Black", result: "0-1", date: "2025.02.??" }],
      nextCursor: null,
    });
  };
  const request = createXdExplorer(fetchImpl).load(fen, {}, true, new AbortController().signal);
  const response = { ...await request.moves, ...(await request.games)! };
  assert.deepEqual(paths, ["/api/xd-database/tree", "/api/xd-database/games"]);
  assert.equal(response.source, "xadrez-digital");
  assert.equal(response.total, 12);
  assert.equal(response.opening?.eco, "B00");
  assert.deepEqual(response.moves, [{
    uci: "e7e5", san: "e5", games: 9, white: 4, draws: 3, black: 2, averageRating: 2380,
  }]);
  assert.equal(response.games[0].id, "0");
  assert.equal(response.games[0].winner, "black");
  assert.equal(response.games[0].month, 2);
});

test("an off-tree position returns an empty response without requesting games", async () => {
  let requests = 0;
  const fetchImpl: typeof fetch = async () => {
    requests++;
    return Response.json({ opening: null, total: 0, moves: [] });
  };
  const response = await fetchXdMoves(new Chess().fen(), new AbortController().signal, fetchImpl);
  assert.equal(requests, 1);
  assert.equal(response.total, 0);
  assert.deepEqual(response.moves, []);
  assert.deepEqual(response.games, []);
});

test("filters only game requests and collects a full page across scan windows", async () => {
  const fen = new Chess().fen();
  const cursors: (string | null)[] = [];
  const fetchImpl: typeof fetch = async (input) => {
    const url = new URL(String(input), "https://example.test");
    assert.equal(url.searchParams.get("fen"), fen);
    if (url.pathname.endsWith("/tree")) {
      assert.deepEqual([...url.searchParams.keys()], ["fen"]);
      return Response.json({
        opening: null,
        total: 50000,
        moves: [{ uci: "e2e4", white: 20000, draws: 10000, black: 20000, averageRating: 2380 }],
      });
    }
    assert.equal(url.pathname, "/api/xd-database/games");
    assert.equal(url.searchParams.get("minRating"), "2700");
    assert.equal(url.searchParams.get("minYear"), "2020");
    assert.equal(url.searchParams.get("maxYear"), "2025");
    const cursor = url.searchParams.get("cursor");
    cursors.push(cursor);
    const count = cursor === null ? 0 : cursor === "5461" ? 3 : 20;
    return Response.json({
      games: Array.from({ length: count }, (_, index) => ({ id: Number(cursor) + index, date: "2025" })),
      nextCursor: Number(cursor) + 5461,
    });
  };
  const request = createXdExplorer(fetchImpl).load(fen, {
    minRating: 2700, sinceYear: 2020, untilYear: 2025,
  }, true, new AbortController().signal);
  const { games: rows } = (await request.games)!;
  assert.deepEqual(cursors, [null, "5461", "10922"]);
  assert.equal(rows.length, 20);
  assert.equal(rows[0].id, "5461");
  assert.equal(rows.at(-1)?.id, "10938");
  const moves = await request.moves;
  assert.equal(moves.total, 50000);
  assert.equal(moves.moves[0].games, 50000);
});

test("caps sparse filtered searches at four game requests and leaves unfiltered searches at one", async () => {
  for (const [minRating, expectedRequests] of [[2700, 4], [0, 1]]) {
    let gamesRequests = 0;
    const fetchImpl: typeof fetch = async (input) => {
      if (String(input).includes("/tree?")) return Response.json({ opening: null, total: 50000, moves: [] });
      gamesRequests++;
      return Response.json({ games: [], nextCursor: gamesRequests * 5461 });
    };
    const rows = await fetchXdGames(new Chess().fen(), { minRating }, new AbortController().signal, fetchImpl);
    assert.equal(gamesRequests, expectedRequests);
    assert.deepEqual(rows, { games: [] });
  }
});

test("deduplicates each resource, survives one subscriber aborting and serves a revisit", async () => {
  const calls: string[] = [];
  const pendingGames = Promise.withResolvers<Response>();
  const explorer = createXdExplorer(async (input, init) => {
    assert.equal(init?.signal?.aborted, false);
    calls.push(String(input));
    if (String(input).includes("/games?")) return pendingGames.promise;
    return Response.json({ opening: null, total: 1, moves: [] });
  });
  const chess = new Chess();
  const fen = chess.fen();
  const first = new AbortController();
  const second = new AbortController();
  const a = explorer.load(fen, {}, true, first.signal);
  const b = explorer.load(fen, {}, true, second.signal);
  first.abort();
  await assert.rejects(a.moves, { name: "AbortError" });
  await assert.rejects(a.games!, { name: "AbortError" });
  assert.equal((await b.moves).total, 1);
  assert.equal(calls.length, 2);

  pendingGames.resolve(Response.json({ games: [], nextCursor: null }));
  assert.deepEqual(await b.games, { games: [] });
  chess.move("e4");
  await explorer.load(chess.fen(), {}, false, second.signal).moves;
  const revisit = explorer.load(fen, {}, true, second.signal);
  assert.equal(await revisit.moves, await b.moves);
  assert.equal(await revisit.games, await b.games);
  assert.equal(calls.length, 3);
});

test("prefetches only the three most played child positions at low priority and aborts unused reads", async () => {
  const calls: { fen: string; signal: AbortSignal; priority?: RequestPriority }[] = [];
  const explorer = createXdExplorer(async (input, init) => {
    const fen = new URL(String(input), "https://example.test").searchParams.get("fen")!;
    calls.push({ fen, signal: init!.signal!, priority: init?.priority });
    if (init?.priority === "low") {
      return new Promise<Response>((_, reject) => {
        init.signal!.addEventListener("abort", () => reject(init.signal!.reason), { once: true });
      });
    }
    return Response.json({
      opening: null, total: 23,
      moves: [["a2a3", 1], ["d2d4", 8], ["c2c4", 4], ["e2e4", 10]].map(([uci, white]) => ({
        uci, white, draws: 0, black: 0,
      })),
    });
  });
  const board = new Chess();
  const controller = new AbortController();
  const root = await explorer.load(board.fen(), {}, false, controller.signal).moves;
  const prefetch = explorer.prefetch(root, controller.signal);
  assert.deepEqual(calls.slice(1).map(({ fen }) => fen), ["e4", "d4", "c4"].map((san) => {
    const move = board.move(san);
    board.undo();
    return move.after;
  }));
  assert.ok(calls.slice(1).every(({ priority }) => priority === "low"));
  controller.abort();
  await prefetch;
  assert.ok(calls.slice(1).every(({ signal }) => signal.aborted));
  await explorer.prefetch(root, controller.signal);
  assert.equal(calls.length, 4);
});

test("requests and applies off-tree games by line even when the empty tree is cached", async () => {
  const fen = new Chess().move("e4").after;
  const lines: (string | null)[] = [];
  const explorer = createXdExplorer(async (input) => {
    const url = new URL(String(input), "https://example.test");
    if (url.pathname.endsWith("/tree")) {
      assert.equal(url.searchParams.has("line"), false);
      return Response.json({ opening: null, total: 0, moves: [] });
    }
    const line = url.searchParams.get("line");
    lines.push(line);
    if (line === "e2e4") {
      return Response.json({
        games: Array.from({ length: 21 }, (_, id) => ({ id, date: "2025" })),
        nextCursor: null, continuation: true,
      });
    }
    return Response.json({ games: [], nextCursor: null, continuation: true, truncated: true });
  });
  const signal = new AbortController().signal;
  const position = await explorer.load(fen, {}, false, signal).moves;
  assert.equal(explorer.load(fen, {}, true, signal).games, undefined);

  const line = "e2e4";
  const alternate = "g1f3,g8f6,f3g1,f6g8,e2e4";
  const first = (await explorer.load(fen, {}, true, signal, line).games)!;
  const second = (await explorer.load(fen, {}, true, signal, alternate).games)!;
  assert.deepEqual(lines, [line, alternate]);
  assert.equal(await explorer.load(fen, {}, true, signal, line).games, first);
  assert.equal(applyXdGames(position, first), position);
  const applied = applyXdGames(position, first, line);
  assert.equal(applied.games.length, 21);
  assert.equal(applied.total, 0);
  assert.equal(applied.continuation, true);
  assert.equal(applyXdGames(position, second, alternate).truncated, true);
});

test("sends the line only when the position is off the tree", async () => {
  const inTree = new Chess().move("d4").after;
  const offTree = new Chess().move("a4").after;
  const requests: { fen: string; line: string | null }[] = [];
  const explorer = createXdExplorer(async (input) => {
    const url = new URL(String(input), "https://example.test");
    const fen = url.searchParams.get("fen")!;
    if (url.pathname.endsWith("/tree")) {
      return Response.json({ opening: null, total: fen === inTree ? 2 : 0, moves: [] });
    }
    const line = url.searchParams.get("line");
    requests.push({ fen, line });
    return Response.json(line
      ? { games: [{ id: 7, date: "2025" }], nextCursor: null, continuation: true }
      : { games: fen === inTree ? [{ id: 1, date: "2025" }] : [], nextCursor: null });
  });
  const signal = new AbortController().signal;

  const tree = await explorer.load(inTree, {}, true, signal, "d2d4").games;
  assert.deepEqual(tree?.games.map(({ id }) => id), ["1"]);
  assert.equal(tree?.continuation, undefined);

  const off = await explorer.load(offTree, {}, true, signal, "a2a4").games;
  assert.deepEqual(off?.games.map(({ id }) => id), ["7"]);
  assert.equal(off?.continuation, true);

  assert.deepEqual(requests, [
    { fen: inTree, line: null },
    { fen: offTree, line: null },
    { fen: offTree, line: "a2a4" },
  ]);
});

test("v4 loads games for cached off-tree setup positions and never requests a continuation line", async () => {
  const fen = new Chess().move("e4").after;
  const calls: URL[] = [];
  const explorer = createXdExplorer(async (input) => {
    const url = new URL(String(input), "https://example.test");
    calls.push(url);
    if (url.pathname.endsWith("/tree")) {
      return Response.json({ opening: null, total: 0, moves: [], index: true });
    }
    return Response.json({ index: true, games: [{ id: 42, date: null }], nextCursor: "20-42" });
  });
  const signal = new AbortController().signal;
  const position = await explorer.load(fen, {}, false, signal).moves;
  const page = (await explorer.load(fen, {}, true, signal).games)!;
  assert.deepEqual(applyXdGames(position, page).games.map(({ id }) => id), ["42"]);
  assert.equal(page.nextCursor, "20-42");
  assert.equal(await explorer.load(fen, {}, true, signal, "e2e4").games, page);
  assert.equal(calls.length, 2);
  assert.ok(calls.every((url) => !url.searchParams.has("line")));
});

/** A server where every request waits until the test answers it. */
function heldRequests() {
  const calls: { url: URL; signal: AbortSignal; priority?: RequestPriority; reply: (body: unknown) => void }[] = [];
  const fetchImpl: typeof fetch = (input, init) => new Promise((resolve, reject) => {
    const signal = init!.signal!;
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    calls.push({
      url: new URL(String(input), "https://example.test"), signal, priority: init?.priority,
      reply: (body) => resolve(Response.json(body)),
    });
  });
  const of = (kind: "tree" | "games") => calls.filter(({ url }) => url.pathname.endsWith(`/${kind}`));
  return { calls, of, fetchImpl };
}

const afterMoves = (...sans: string[]) => {
  const board = new Chess();
  for (const san of sans) board.move(san);
  return board.fen();
};
const rootPosition = {
  fen: afterMoves(), source: "xadrez-digital" as const, opening: null, total: 30, white: 0, draws: 0, black: 0, games: [],
  moves: ([["d2d4", "d4", 12], ["e2e4", "e4", 10], ["c2c4", "c4", 8]] as const)
    .map(([uci, san, games]) => ({ uci, san, games, white: games, draws: 0, black: 0, averageRating: null })),
};

test("prefetches the games of the line's next move and the top move, under the keys load uses", async () => {
  const server = heldRequests();
  const explorer = createXdExplorer(server.fetchImpl);
  const filters = { minRating: 2500, sinceYear: 2020 };
  const lineMove = { uci: "a2a3", fen: afterMoves("a3") };
  const controller = new AbortController();
  const prefetch = explorer.prefetch(rootPosition, controller.signal, { filters, moves: [], next: lineMove });

  const gameRequests = server.of("games");
  assert.deepEqual(gameRequests.map(({ url }) => url.searchParams.get("fen")), [lineMove.fen, afterMoves("d4")]);
  for (const { url, priority } of gameRequests) {
    assert.equal(priority, "low");
    assert.equal(url.searchParams.get("minRating"), "2500");
    assert.equal(url.searchParams.get("minYear"), "2020");
    assert.ok(["line", "player", "playerQuery"].every((name) => !url.searchParams.has(name)));
  }
  // The three top moves and the line's move.
  assert.equal(server.of("tree").length, 4);

  // Navigating to the line's move keeps the requests already in flight.
  const navigation = new AbortController();
  controller.abort();
  const next = explorer.load(lineMove.fen, filters, true, navigation.signal, "a2a3");
  await Promise.resolve();
  assert.equal(server.calls.length, 6);
  const [tree, otherTree] = [lineMove.fen, afterMoves("d4")]
    .map((fen) => server.of("tree").find(({ url }) => url.searchParams.get("fen") === fen)!);
  assert.equal(tree.signal.aborted, false);
  assert.equal(gameRequests[0].signal.aborted, false);
  assert.equal(gameRequests[1].signal.aborted, true);
  assert.equal(otherTree.signal.aborted, true);

  tree.reply({ opening: null, total: 3, moves: [] });
  gameRequests[0].reply({ games: [{ id: 5, date: "2025" }], nextCursor: null });
  assert.deepEqual((await next.games)?.games.map(({ id }) => id), ["5"]);
  await prefetch;
  assert.equal(server.calls.length, 6);
});

test("aborts the games prefetch on navigation away and follows the line off the tree", async () => {
  const server = heldRequests();
  const explorer = createXdExplorer(server.fetchImpl);
  const next = { uci: "a2a3", fen: afterMoves("e4", "e5", "a3") };
  const position = { ...rootPosition, fen: afterMoves("e4", "e5"), total: 0, moves: [] };
  const controller = new AbortController();
  const prefetch = explorer.prefetch(position, controller.signal, { filters: {}, moves: ["e2e4", "e7e5"], next });
  assert.equal(server.calls.length, 2);
  server.of("games")[0].reply({ games: [], nextCursor: null });
  server.of("tree")[0].reply({ opening: null, total: 0, moves: [] });
  while (server.calls.length < 3) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(server.calls[2].url.searchParams.get("line"), "e2e4,e7e5,a2a3");
  assert.equal(server.calls[2].priority, "low");
  controller.abort();
  await prefetch;
  assert.equal(server.calls[2].signal.aborted, true);
});
