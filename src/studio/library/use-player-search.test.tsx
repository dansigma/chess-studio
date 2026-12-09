// SIG-1333: the Players search merges local PGN players with the server hits.
import { after, afterEach, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { setupDom, teardownDom } from "../../test-utils/dom.ts";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { PlayerHit } from "@/src/lib/player-types";
import type { FileDatabase } from "@/src/lib/user-files";

const { usePlayerSearch, stabilizePlayerHits } = await import("./use-player-search.ts");
const { useStudioStore } = await import("@/src/store/studio-store.ts");
const { EMPTY_FILES } = await import("@/src/lib/user-files.ts");

const realFetch = globalThis.fetch;
let serverHits: PlayerHit[] = [];
let fail = false;

const databases: FileDatabase[] = [
  {
    id: "d1",
    remoteId: null,
    name: "mine",
    folderId: null,
    games: [
      { id: "1", white: "Carlsen, Magnus", black: "Zed", result: "1-0", event: "", date: "", pgn: "", title: "" },
      { id: "2", white: "Carlsen, Magnus", black: "Zed", result: "1-0", event: "", date: "", pgn: "", title: "" },
    ],
  },
];

before(() => setupDom());
after(() => teardownDom());
beforeEach(() => {
  serverHits = [];
  fail = false;
  globalThis.fetch = (async () => {
    if (fail) {
      return new Response("{}", { status: 500 });
    }
    return new Response(JSON.stringify({ players: serverHits }), { status: 200 });
  }) as typeof fetch;
  act(() => useStudioStore.setState({ files: { ...EMPTY_FILES, databases } }));
});
afterEach(() => {
  cleanup();
  globalThis.fetch = realFetch;
  useStudioStore.setState({ files: EMPTY_FILES });
});

test("finds local players without waiting for (or having) the server", async () => {
  fail = true;
  const { result } = renderHook(() => usePlayerSearch());
  act(() => result.current.setQuery("carls"));
  assert.deepEqual(result.current.hits.map((hit) => hit.id), ["studio:Carlsen, Magnus"]);
  await waitFor(() => assert.equal(result.current.loading, false), { timeout: 2000 });
  assert.deepEqual(result.current.hits.map((hit) => hit.id), ["studio:Carlsen, Magnus"], "kept after a server error");
});

test("a player found locally and on the server shows once", async () => {
  serverHits = [
    { id: "lichess:carlsen", source: "lichess", username: "carlsen", displayName: "carlsen", subtitle: "x" },
    { id: "studio:carlsen, magnus", source: "studio", username: "carlsen, magnus", displayName: "Magnus", subtitle: "Sample book" },
  ];
  const { result } = renderHook(() => usePlayerSearch());
  act(() => result.current.setQuery("carls"));
  await waitFor(() => assert.equal(result.current.hits.length, 2), { timeout: 2000 });
  // SIG-1755: the local hit rendered first, so it keeps its place (updated
  // in place from the server copy) and the late Lichess hit is appended.
  assert.deepEqual(result.current.hits.map((hit) => hit.id), ["studio:carlsen, magnus", "lichess:carlsen"]);
  assert.equal(result.current.hits[0].inDatabases, true);
  assert.equal(result.current.hits[0].displayName, "Magnus");
});

test("a short query returns no hits", () => {
  const { result } = renderHook(() => usePlayerSearch());
  act(() => result.current.setQuery("c"));
  assert.deepEqual(result.current.hits, []);
});

test("includeXd adds Base Xadrez Digital hits and survives an XD failure", async () => {
  serverHits = [{ id: "lichess:lima", source: "lichess", username: "lima", displayName: "lima", subtitle: "x" }];
  let xdDown = false;
  globalThis.fetch = (async (input: string) => {
    if (String(input).startsWith("/api/xd-database/players")) {
      if (xdDown) return new Response("{}", { status: 503 });
      return Response.json({ players: [{ id: "3-7", name: "Lima, Lucas", count: 1234, firstYear: 2003, lastYear: 2025 }] });
    }
    return Response.json({ players: serverHits });
  }) as typeof fetch;
  const settings = useStudioStore.getState().settings;
  useStudioStore.setState({ settings: { ...settings, locale: "pt-br" } });
  const { result, rerender } = renderHook(() => usePlayerSearch({ includeXd: true }));
  act(() => result.current.setQuery("lima"));
  await waitFor(() => assert.equal(result.current.hits.length, 2), { timeout: 2000 });
  assert.deepEqual(result.current.hits.map((hit) => hit.id), ["lichess:lima", "xadrez-digital:3-7"]);
  assert.equal(result.current.hits[1].subtitle, "Base Xadrez Digital · 1.234 partidas · 2003–2025");
  assert.deepEqual(result.current.failedSources, []);

  xdDown = true;
  act(() => result.current.setQuery("limas"));
  await waitFor(() => assert.deepEqual(result.current.failedSources, ["xadrez-digital"]), { timeout: 2000 });
  assert.deepEqual(result.current.hits.map((hit) => hit.id), ["lichess:lima"]);
  rerender();
  useStudioStore.setState({ settings });
});

test("stabilizePlayerHits keeps the shown order, refreshes in place and appends new hits", () => {
  const hit = (id: string, displayName = id): PlayerHit =>
    ({ id, source: "lichess", username: id, displayName, subtitle: "x" });
  const previous = [hit("a"), hit("b"), hit("c")];
  const candidate = [hit("c", "C updated"), hit("a", "A updated"), hit("d")];
  const stabilized = stabilizePlayerHits(previous, candidate);
  assert.deepEqual(stabilized.map((entry) => entry.id), ["a", "c", "d"]);
  assert.deepEqual(stabilized.map((entry) => entry.displayName), ["A updated", "C updated", "d"]);
  assert.deepEqual(stabilizePlayerHits(stabilized, candidate), stabilized, "idempotent for the same candidate");
});

test("stabilizePlayerHits matches studio hits by lower-cased name across local and server copies", () => {
  const local: PlayerHit = { id: "studio:Carlsen, Magnus", source: "studio", username: "Carlsen, Magnus", displayName: "Carlsen, Magnus", subtitle: "Studio database" };
  const server: PlayerHit = { id: "studio:carlsen, magnus", source: "studio", username: "carlsen, magnus", displayName: "Magnus", subtitle: "x", inDatabases: true };
  const lichess: PlayerHit = { id: "lichess:carlsen", source: "lichess", username: "carlsen", displayName: "carlsen", subtitle: "x" };
  assert.deepEqual(stabilizePlayerHits([local], [lichess, server]), [server, lichess]);
});

test("late server results append without reordering hits already shown", async () => {
  let resolveServer: (response: Response) => void = () => {};
  globalThis.fetch = (() => new Promise<Response>((resolve) => { resolveServer = resolve; })) as typeof fetch;
  const { result } = renderHook(() => usePlayerSearch());
  act(() => result.current.setQuery("carls"));
  // The local hit is on screen before the server answers.
  assert.deepEqual(result.current.hits.map((hit) => hit.id), ["studio:Carlsen, Magnus"]);
  await waitFor(() => assert.equal(result.current.loading, true), { timeout: 2000 });
  assert.deepEqual(result.current.hits.map((hit) => hit.id), ["studio:Carlsen, Magnus"]);
  act(() => {
    resolveServer(Response.json({
      players: [
        { id: "lichess:carlsen", source: "lichess", username: "carlsen", displayName: "carlsen", subtitle: "x" },
        { id: "studio:carlsen, magnus", source: "studio", username: "carlsen, magnus", displayName: "Magnus", subtitle: "x" },
      ],
    }));
  });
  await waitFor(() => assert.equal(result.current.hits.length, 2), { timeout: 2000 });
  assert.deepEqual(result.current.hits.map((hit) => hit.id), ["studio:carlsen, magnus", "lichess:carlsen"]);
  assert.equal(result.current.hits[0].displayName, "Magnus");
  assert.equal(result.current.hits[0].inDatabases, true);
});

test("dropping below the minimum query length clears the stabilized order (SIG-1755)", async () => {
  serverHits = [
    { id: "lichess:carlsen", source: "lichess", username: "carlsen", displayName: "carlsen", subtitle: "x" },
    { id: "studio:carlsen, magnus", source: "studio", username: "carlsen, magnus", displayName: "Magnus", subtitle: "Sample book" },
  ];
  const { result } = renderHook(() => usePlayerSearch());
  act(() => result.current.setQuery("carls"));
  await waitFor(() => assert.equal(result.current.hits.length, 2), { timeout: 2000 });
  // Stabilized order: the local hit rendered first, the late Lichess hit appended.
  assert.deepEqual(result.current.hits.map((hit) => hit.id), ["studio:carlsen, magnus", "lichess:carlsen"]);

  act(() => result.current.setQuery("c"));
  assert.equal(result.current.hits.length, 0, "no hits while the query is too short");

  act(() => result.current.setQuery("carls"));
  // Retyping the same query starts from the fresh candidate order; the
  // pre-clear stabilized order (studio first) must not be reconciled back in.
  assert.deepEqual(result.current.hits.map((hit) => hit.id), ["lichess:carlsen", "studio:carlsen, magnus"]);
  await waitFor(() => assert.equal(result.current.loading, false), { timeout: 2000 });
  assert.deepEqual(result.current.hits.map((hit) => hit.id), ["lichess:carlsen", "studio:carlsen, magnus"]);
});
