// SIG-1318: Library Players mode (search, open player, mode switch).
import { after, afterEach, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { setupDom, teardownDom } from "../../test-utils/dom.ts";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { PlayerHit } from "@/src/lib/player-types";

const { LibraryPlayers } = await import("./LibraryPlayers.tsx");
const { LibraryView } = await import("./LibraryView.tsx");
const { useLibraryStore } = await import("./library-store.ts");
const { useDossierStore } = await import("./dossier/dossier-store.ts");
const { useStudioStore } = await import("@/src/store/studio-store.ts");
const { DEFAULT_SETTINGS } = await import("@/src/store/slices/settings.ts");
const { DEFAULT_LIBRARY_FILTERS } = await import("@/src/lib/library/types.ts");
const { clearLibrarySources } = await import("@/src/lib/library/sources.ts");

const HIT: PlayerHit = { id: "lichess:magnus", source: "lichess", username: "magnus", displayName: "Magnus", subtitle: "2800 blitz", title: "GM" };
const CHESSCOM: PlayerHit = { id: "chesscom:hikaru", source: "chesscom", username: "hikaru", displayName: "Hikaru", subtitle: "Chess.com" };
const LOCAL: PlayerHit = {
  id: "studio:Sant'Anna, Eddie",
  source: "studio",
  username: "Sant'Anna, Eddie",
  displayName: "Sant'Anna, Eddie",
  subtitle: "Studio database",
  inDatabases: true,
};
const realFetch = globalThis.fetch;
const urls: string[] = [];

const pgn = (white: string, black: string) =>
  `[White "${white}"]\n[Black "${black}"]\n[Result "*"]\n\n1. e4 *`;

function fileDatabase(id: string, games: Array<[string, string]>) {
  return {
    id,
    remoteId: null,
    name: id,
    folderId: null,
    games: games.map(([white, black], index) => ({
      id: `${id}-${index}`,
      white,
      black,
      result: "*",
      event: "",
      date: "",
      title: `${white} vs ${black}`,
      pgn: pgn(white, black),
    })),
  };
}

const setDatabases = (databases: unknown[]) =>
  useStudioStore.setState((state) => ({ files: { ...state.files, databases: databases as never } }));

before(() => setupDom());
after(() => teardownDom());
beforeEach(() => {
  urls.length = 0;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    urls.push(String(input));
    return Response.json({ players: String(input).startsWith("/api/xd-database/") ? [] : [HIT] });
  }) as typeof fetch;
  act(() => {
    useStudioStore.setState({ workspaceView: "library", settings: { ...DEFAULT_SETTINGS, locale: "en" }, playerProfile: null, bookmarks: [], files: { folders: [], databases: [] } });
    useLibraryStore.setState({ mode: "games", filters: DEFAULT_LIBRARY_FILTERS, selectedKey: null });
    useDossierStore.getState().closePlayer();
  });
});
afterEach(() => {
  cleanup();
  clearLibrarySources();
  globalThis.fetch = realFetch;

});

async function searchFor(value: string, text: string | RegExp = "Magnus") {
  fireEvent.change(screen.getByRole("textbox"), { target: { value } });
  return screen.findByText(text, {}, { timeout: 2000 });
}

test("debounces both source requests and sends the selected player to its action", async () => {
  const selected: PlayerHit[] = [];
  render(<LibraryPlayers onOpen={(player) => selected.push(player)} />);
  assert.ok(screen.getByText("Type at least two letters to search Lichess, Chess.com, FIDE, and your PGN files."));
  assert.equal(screen.queryByTestId("library-players-bookmarked"), null);
  assert.equal(screen.queryByTestId("library-players-local"), null);
  const input = screen.getByRole("textbox");
  fireEvent.change(input, { target: { value: "ma" } });
  fireEvent.change(input, { target: { value: "mag" } });
  assert.equal(urls.length, 0);
  assert.ok(await screen.findByText("Magnus", {}, { timeout: 2000 }));
  assert.deepEqual(urls, ["/api/players/search?q=mag", "/api/xd-database/players?q=mag"]);
  assert.ok(screen.getByText(/exact username/));
  fireEvent.click(screen.getByText("Magnus"));
  assert.deepEqual(selected, [HIT]);
});

test("an unavailable XD search is reported alongside the other results", async () => {
  globalThis.fetch = (async (input: RequestInfo | URL) =>
    String(input).startsWith("/api/xd-database/")
      ? new Response(null, { status: 503 })
      : Response.json({ players: [HIT, CHESSCOM] })) as typeof fetch;
  render(<LibraryPlayers onOpen={() => {}} />);
  await searchFor("ma");
  assert.ok(await screen.findByText("Base Xadrez Digital could not be searched. Other sources are shown."));
  assert.ok(screen.getByText("Magnus"));
  assert.ok(screen.getByText("Hikaru"));
});

test("shows the empty state when nothing matches", async () => {
  globalThis.fetch = (async () => new Response(JSON.stringify({ players: [] }), { status: 200 })) as typeof fetch;
  render(<LibraryPlayers onOpen={() => {}} />);
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "zzz" } });
  assert.ok(await screen.findByText("No players found.", {}, { timeout: 2000 }));
});

test("the mode switch toggles between Games and Players", async () => {
  await act(async () => {
    render(<LibraryView />);
  });
  assert.equal(screen.getByRole("tab", { name: "Games" }).getAttribute("aria-selected"), "true");
  assert.ok(screen.getByTestId("library-table-slot"));
  fireEvent.click(screen.getByRole("tab", { name: "Players" }));
  assert.equal(useLibraryStore.getState().mode, "players");
  assert.ok(screen.getByTestId("library-players"));
  assert.equal(screen.queryByTestId("library-table-slot"), null);
  fireEvent.click(screen.getByRole("tab", { name: "Games" }));
  assert.equal(useLibraryStore.getState().mode, "games");
});

test("bookmarks toggle without changing tabs", async () => {
  render(<LibraryPlayers onOpen={() => {}} />);
  await searchFor("ma");
  fireEvent.click(screen.getByTitle("Bookmark player"));
  assert.equal(useStudioStore.getState().bookmarks.length, 1);
  assert.equal(useLibraryStore.getState().mode, "games");
});

test("before typing, bookmarked players are listed and can be removed", () => {
  act(() => useStudioStore.setState({ bookmarks: [{ ...HIT, bookmarkedAt: 1 }] }));
  render(<LibraryPlayers onOpen={() => {}} />);
  const section = screen.getByTestId("library-players-bookmarked");
  assert.ok(within(section).getByText("Magnus"));
  fireEvent.click(within(section).getByTitle("Remove bookmark"));
  assert.equal(useStudioStore.getState().bookmarks.length, 0);
});

test("before typing, frequent local players are listed by game count", () => {
  act(() =>
    setDatabases([
      fileDatabase("d1", [
        ["Magnus", "Hikaru"],
        ["Magnus", "Nepo"],
        ["Magnus", "Hikaru"],
      ]),
    ]),
  );
  render(<LibraryPlayers onOpen={() => {}} />);

  const section = screen.getByTestId("library-players-local");
  assert.match(section.textContent ?? "", /Frequent in your PGN files/);
  // Most games first: Magnus (3) before Hikaru (2) and Nepo (1).
  assert.ok((section.textContent ?? "").indexOf("Magnus") < (section.textContent ?? "").indexOf("Hikaru"));


});

test("a bookmarked local player is not repeated locally", () => {
  act(() => {
    useStudioStore.setState({ bookmarks: [{ ...LOCAL, bookmarkedAt: 1 }] });
    setDatabases([fileDatabase("d1", [[LOCAL.username, "Other"]])]);
  });
  render(<LibraryPlayers onOpen={() => {}} />);

  const bookmarked = screen.getByTestId("library-players-bookmarked");
  assert.ok(within(bookmarked).getByText(LOCAL.username));
  const local = screen.getByTestId("library-players-local");
  assert.ok(within(local).getByText("Other"));
  assert.equal(within(local).queryByText(LOCAL.username), null);


});

function openLocalPlayer() {
  const fixtures = [
    { white: "Magnus", black: "White win opponent", result: "1-0", date: "2025.05.01", moves: "1. d4 e6 2. c4" },
    { white: "Black loss opponent", black: "Magnus", result: "1-0", date: "2025.06.01", moves: "1. d4 d5 2. c4" },
    { white: "Magnus", black: "Draw opponent", result: "1/2-1/2", date: "2024.12.01", moves: "1. e4 e5" },
  ];
  setDatabases([{
    id: "history", name: "Player games", remoteId: null,
    games: fixtures.map(({ moves, ...game }, index) => ({
      ...game, id: String(index), event: "", title: game.white,
      pgn: `[White "${game.white}"]\n[Black "${game.black}"]\n[Result "${game.result}"]\n\n${moves} ${game.result}`,
    })),
  }]);
  useStudioStore.setState({ user: null });
  useLibraryStore.setState({ mode: "players" });
  render(<LibraryView />);
  const suggestions = screen.getByTestId("library-players-local");
  return within(suggestions);
}

test("a guest can browse a player and navigate back to Players or into the report flow", () => {
  const suggestions = openLocalPlayer();
  fireEvent.click(suggestions.getByRole("button", { name: /^Magnus/ }));
  assert.equal(screen.getByRole("tab", { name: "Players" }).getAttribute("aria-selected"), "true");
  assert.ok(screen.getByRole("heading", { name: "Magnus" }));
  assert.equal(screen.queryByText("Sign in to prepare against a player"), null);

  fireEvent.click(screen.getByRole("button", { name: "Players" }));
  fireEvent.click(suggestions.getByRole("button", { name: /^Magnus/ }));
  fireEvent.click(screen.getByRole("button", { name: "Prepare" }));
  assert.equal(useLibraryStore.getState().mode, "reports");
  assert.ok(screen.getByText("Sign in to prepare against a player"));
});

test("the player tree filters and sorts games and opens a new Studio board at its position", async () => {
  const suggestions = openLocalPlayer();
  const hit = suggestions.getByRole("button", { name: /^Magnus/ }).parentElement!;
  fireEvent.click(within(hit).getByTitle("Games as Black"));

  const tree = within(screen.getByRole("region", { name: "Openings" }));
  const games = within(screen.getByRole("region", { name: "Games in this position" }));
  assert.ok(tree.getByRole("button", { name: "Black", pressed: true }));
  // The tree index is built off the render path.
  await games.findByText("Black loss opponent", {}, { timeout: 5_000 });
  assert.deepEqual(games.getAllByRole("button").map((row) => row.textContent?.includes("Black loss opponent")), [true]);

  fireEvent.click(within(tree.getByRole("group", { name: "Color" })).getByRole("button", { name: "All" }));
  await tree.findByRole("button", { name: /^e4 / }, { timeout: 5_000 });
  assert.match(games.getAllByRole("button")[0].textContent ?? "", /Black loss opponent/);
  fireEvent.click(await tree.findByRole("button", { name: /^d4 / }, { timeout: 5_000 }));
  assert.ok(tree.getByRole("button", { name: "1.d4", current: "location" }));
  assert.equal(games.queryByText("Draw opponent"), null);
  assert.equal(games.getAllByRole("button").length, 2);

  fireEvent.click(tree.getByRole("button", { name: "Won" }));
  assert.ok(await games.findByText("White win opponent", {}, { timeout: 5_000 }));
  assert.equal(games.queryByText("Black loss opponent"), null);
  fireEvent.click(await tree.findByRole("button", { name: /^e6 / }, { timeout: 5_000 }));
  assert.ok(tree.getByRole("button", { name: "1…e6", current: "location" }));
  fireEvent.click(tree.getByRole("button", { name: "1.d4" }));
  assert.ok(tree.getByRole("button", { name: /^e6 / }));
  fireEvent.click(tree.getByRole("button", { name: "Start" }));
  fireEvent.click(tree.getByRole("button", { name: "Draw" }));
  assert.ok(await games.findByText("Draw opponent", {}, { timeout: 5_000 }));
  assert.equal(games.queryByText("White win opponent"), null);

  fireEvent.click(await tree.findByRole("button", { name: /^e4 / }, { timeout: 5_000 }));
  const before = useStudioStore.getState();
  fireEvent.click(games.getByRole("button", { name: /Draw opponent/ }));
  const after = useStudioStore.getState();
  assert.equal(after.workspaceView, "studio");
  assert.equal(after.boards.length, before.boards.length + 1);
  assert.deepEqual(after.active().path, [0]);
  assert.equal(after.active().tree.children[0].san, "e4");
});
