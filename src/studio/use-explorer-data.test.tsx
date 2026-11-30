import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { act, cleanup, renderHook } from "@testing-library/react";
import { setupDom, teardownDom } from "../test-utils/dom.ts";
import { useExplorerData } from "./use-explorer-data";
import { trackGamesList } from "./games-list-visibility";

before(() => setupDom());
after(() => {
  cleanup();
  teardownDom();
});

test("publishes XD moves while games are pending across the shell and a second panel", async (t) => {
  const tree = Promise.withResolvers<Response>();
  const games = Promise.withResolvers<Response>();
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", (input: string, init?: RequestInit) => {
    if (init?.priority === "low") return Promise.resolve(Response.json({ total: 0, opening: null, moves: [] }));
    calls.push(input.split("?")[0]);
    return input.includes("/tree?") ? tree.promise : games.promise;
  });
  const { result } = renderHook(() => ({
    shell: useExplorerData("xadrez-digital", 0, true),
    panel: useExplorerData("xadrez-digital"),
  }));
  assert.deepEqual(calls, ["/api/xd-database/tree", "/api/xd-database/games"]);
  assert.equal(result.current.shell.gamesLoading, true);

  await act(async () => tree.resolve(Response.json({
    total: 12, opening: null,
    moves: [{ uci: "e2e4", white: 12, draws: 0, black: 0 }],
  })));
  assert.equal(result.current.shell.loading, false);
  assert.equal(result.current.shell.gamesLoading, true);
  assert.equal(result.current.shell.explorer?.moves[0].san, "e4");
  assert.equal(result.current.panel.explorer?.moves[0].san, "e4");
  assert.deepEqual(result.current.shell.explorer?.games, []);

  await act(async () => games.resolve(Response.json({ games: [{ id: 42, date: null }], nextCursor: null })));
  assert.equal(result.current.shell.gamesLoading, false);
  const rows = result.current.shell.explorer?.games as { id: string }[] | undefined;
  assert.equal(rows?.[0].id, "42");
});

test("publishes v4 games for a setup position with no tree moves", async (t) => {
  const fen = "rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1";
  t.mock.method(globalThis, "fetch", async (input: string) => {
    const url = new URL(input, "https://app.test");
    assert.equal(url.searchParams.get("fen"), fen);
    assert.equal(url.searchParams.has("line"), false);
    return url.pathname.endsWith("/tree")
      ? Response.json({ index: true, total: 0, opening: null, moves: [] })
      : Response.json({ index: true, games: [{ id: 42, date: null }], nextCursor: null });
  });
  const { result } = renderHook(() => useExplorerData("xadrez-digital", 0, true, fen));
  await act(async () => {});
  assert.equal(result.current.gamesLoading, false);
  assert.equal(result.current.explorer?.total, 0);
  assert.deepEqual(result.current.explorer?.games.map(({ id }) => id), ["42"]);
});

test("prefetches games only while a games list that follows the board is shown", async (t) => {
  const prefetched: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: string, init?: RequestInit) => {
    const url = new URL(input, "https://app.test");
    if (init?.priority === "low" && url.pathname.endsWith("/games")) prefetched.push(url.searchParams.get("fen")!);
    return url.pathname.endsWith("/tree")
      ? Response.json({ total: 12, opening: null, moves: [{ uci: "e7e5", white: 12, draws: 0, black: 0 }] })
      : Response.json({ games: [], nextCursor: null });
  });
  const hidden = renderHook(() => useExplorerData("xadrez-digital", 0, true));
  await act(async () => {});
  assert.equal(prefetched.length, 0);
  hidden.unmount();

  // The default board is at the start, and its line goes on with 1.e4.
  const list = document.body.appendChild(document.createElement("div"));
  const untrack = trackGamesList(list);
  const shown = renderHook(() => useExplorerData("xadrez-digital", 0, true));
  await act(async () => {});
  assert.deepEqual(prefetched.map((fen) => fen.split(" ")[0]), ["rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR"]);
  shown.unmount();
  untrack?.();
  list.remove();
});
