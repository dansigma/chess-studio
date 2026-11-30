import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout } from "node:timers/promises";
import { START_FEN } from "@/src/chess/tree";
import { findModelGames } from "./model-games";

test("takes the strongest, most recent XD postings in wins, draws, then losses order for either side", async () => {
  const whiteWins = [
    { id: 1, result: "1-0", whiteElo: 2600, blackElo: 2400, date: "2024.01.01" },
    { id: 2, result: "1-0", whiteElo: 2450, blackElo: 2550, date: "2023.01.01" },
  ];
  const draw = { id: 3, result: "1/2-1/2", whiteElo: 2350, blackElo: 2750, date: "2025.01.01" };
  const blackWin = { id: 4, result: "0-1", whiteElo: 2800, blackElo: 2800, date: "2026.01.01" };
  const queries: string[] = [];
  let moreWhiteWins = false;
  const fetchImpl: typeof fetch = async url => {
    const query = new URL(String(url), "https://studio.test").searchParams;
    assert.equal(query.get("fen"), START_FEN);
    const result = query.get("result")!;
    const cursor = query.get("cursor");
    queries.push(cursor ? `${result}:${cursor}` : result);
    let games = result === "1-0" ? whiteWins : result === "0-1" ? [blackWin] : cursor ? [draw] : [];
    if (result === "1-0" && moreWhiteWins) {
      games = [...whiteWins,
        { id: 5, result, whiteElo: 2550, blackElo: 2400, date: "2024.01.01" },
        { id: 6, result, whiteElo: 2650, blackElo: 2200, date: "2026.01.01" },
      ];
    }
    return Response.json({
      games: games.map(game => ({ ...game, white: "White Player", black: "Black Player" })),
      nextCursor: result === draw.result && !cursor ? "20-40" : null,
    });
  };
  const signal = new AbortController().signal;
  assert.deepEqual((await findModelGames(START_FEN, "white", signal, fetchImpl)).map(game => game.id), [1, 2, 3]);
  assert.deepEqual(queries.splice(0), ["1-0", "1/2-1/2", "1/2-1/2:20-40"]);
  assert.deepEqual((await findModelGames(START_FEN, "black", signal, fetchImpl)).map(game => game.id), [4, 3, 1]);
  assert.deepEqual(queries.splice(0), ["0-1", "1/2-1/2", "1/2-1/2:20-40", "1-0"]);
  moreWhiteWins = true;
  assert.deepEqual((await findModelGames(START_FEN, "white", signal, fetchImpl)).map(game => game.id), [1, 2, 5]);
  assert.deepEqual(queries, ["1-0"]);
});

test("an unavailable XD API falls back to an empty list", async () => {
  const fetchImpl: typeof fetch = async () => new Response(null, { status: 503 });
  assert.deepEqual(await findModelGames(START_FEN, "white", new AbortController().signal, fetchImpl), []);
});

test("aborts a slow XD request and returns no model games", async t => {
  const timeout = AbortSignal.timeout;
  t.mock.method(AbortSignal, "timeout", () => timeout(10));
  let requestSignal: AbortSignal | undefined;
  const fetchImpl: typeof fetch = async (_, options) => {
    requestSignal = options?.signal ?? undefined;
    await setTimeout(1000, undefined, { signal: requestSignal });
    return Response.json({ games: [], nextCursor: null });
  };
  assert.deepEqual(await findModelGames(START_FEN, "white", new AbortController().signal, fetchImpl), []);
  assert.equal(requestSignal?.reason?.name, "TimeoutError");
});
