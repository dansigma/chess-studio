// SIG-1318: Library Players mode (search, open player, mode switch).
// SIG-1338: selecting a player opens the preparation dossier in place.
import { after, afterEach, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { setupDom, teardownDom } from "../../test-utils/dom.ts";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
const XD = { id: "3-7", name: "Lima, Lucas", count: 1234, firstYear: 2003, lastYear: 2025 };
const LOCAL: PlayerHit = {
  id: "studio:Sant'Anna, Eddie",
  source: "studio",
  username: "Sant'Anna, Eddie",
  displayName: "Sant'Anna, Eddie",
  subtitle: "Studio database",
  inDatabases: true,
};
const realFetch = globalThis.fetch;
const openListedGame = useStudioStore.getState().openListedGame;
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
const realMatchMedia = window.matchMedia;
function setPhone(matches: boolean) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }),
  });
}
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
  useStudioStore.setState({ openListedGame });
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: realMatchMedia,
  });
});

async function searchFor(value: string, text: string | RegExp = "Magnus") {
  fireEvent.change(screen.getByRole("textbox"), { target: { value } });
  return screen.findByText(text, {}, { timeout: 2000 });
}

test("debounces both source requests and opens the dossier in place", async () => {
  render(<LibraryPlayers />);
  assert.ok(screen.getByText(/Type at least two letters/));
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
  assert.equal(useDossierStore.getState().player?.id, HIT.id);
  // The Studio is not touched: the dossier lives in the Players tab.
  assert.equal(useStudioStore.getState().playerProfile, null);
  assert.equal(useStudioStore.getState().workspaceView, "library");
  const dossier = screen.getByTestId("library-player-dossier");
  assert.ok(within(dossier).getByRole("heading", { name: "Magnus" }));
  assert.match(within(dossier).getByTestId("dossier-player-meta").textContent ?? "", /Lichess/);
});

test("an XD search hit opens the capped dossier and its games open in preview and on the board", async () => {
  const fullPgn = '[White "Lima, Lucas"]\n[Black "Other"]\n[Result "1-0"]\n\n1. e4 e5 2. Nf3 1-0';
  const opened: string[] = [];
  useStudioStore.setState({ openListedGame: ({ pgn }) => { if (pgn) opened.push(pgn); } });
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    urls.push(url);
    if (url === "/api/xd-database/players?q=lima") return Response.json({ players: [XD] });
    if (url === "/api/xd-database/players/3-7/lines") {
      return Response.json({
        name: XD.name,
        total: XD.count,
        games: Array.from({ length: 200 }, (_, id) => ({
          id, white: XD.name, black: "Other", whiteElo: null, blackElo: null, result: "1-0",
          date: "2025.01.01", event: null, eco: "C20", opening: "King's Pawn Game",
          moves: "e4 e5", color: "white", playerResult: "win",
        })),
      });
    }
    if (url === "/api/xd-database/game/0") return new Response(fullPgn);
    return Response.json({ players: [] });
  }) as typeof fetch;

  render(<LibraryPlayers />);
  const hit = await searchFor("lima", XD.name);
  assert.ok(screen.getByText("Base Xadrez Digital · 1,234 games · 2003–2025"));
  fireEvent.click(hit);

  const dossier = within(screen.getByTestId("library-player-dossier"));
  assert.match(dossier.getByTestId("dossier-player-meta").textContent ?? "", /^Base Xadrez Digital/);
  assert.equal((await dossier.findByTestId("dossier-partial")).textContent, "Last 200 of 1,234 games");
  assert.equal(urls.filter((url) => url.includes("/lines")).length, 1);
  assert.ok(urls.every((url) => !url.startsWith("/api/players/games")));

  fireEvent.click(dossier.getAllByTestId("dossier-game-row")[0]);
  const preview = within(dossier.getByTestId("library-preview"));
  fireEvent.click(preview.getByRole("button", { name: "Open in Studio" }));
  await waitFor(() => assert.deepEqual(opened, [fullPgn]));
});

test("an unavailable XD search is reported alongside the other results", async () => {
  globalThis.fetch = (async (input: RequestInfo | URL) =>
    String(input).startsWith("/api/xd-database/")
      ? new Response(null, { status: 503 })
      : Response.json({ players: [HIT, CHESSCOM] })) as typeof fetch;
  render(<LibraryPlayers />);
  await searchFor("ma");
  assert.ok(await screen.findByText("Base Xadrez Digital could not be searched. Other sources are shown."));
  assert.ok(screen.getByText("Magnus"));
  assert.ok(screen.getByText("Hikaru"));
});

test("shows the empty state when nothing matches", async () => {
  globalThis.fetch = (async () => new Response(JSON.stringify({ players: [] }), { status: 200 })) as typeof fetch;
  render(<LibraryPlayers />);
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "zzz" } });
  assert.ok(await screen.findByText("No players found.", {}, { timeout: 2000 }));
  assert.ok(screen.getByTestId("library-player-dossier-hint"));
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

test("a player from the user's databases opens the dossier without touching Library filters", async () => {
  globalThis.fetch = (async (input: RequestInfo | URL) =>
    Response.json({ players: String(input).startsWith("/api/xd-database/") ? [] : [LOCAL] })) as typeof fetch;
  act(() => useLibraryStore.setState({ mode: "players", filters: { ...DEFAULT_LIBRARY_FILTERS, query: "old" } }));
  render(<LibraryPlayers />);
  fireEvent.click(await searchFor("sant", "Sant'Anna, Eddie"));
  const library = useLibraryStore.getState();
  assert.equal(library.mode, "players");
  assert.equal(library.filters.player, "");
  assert.equal(library.filters.query, "old");
  assert.equal(useStudioStore.getState().playerProfile, null);
  assert.equal(useStudioStore.getState().workspaceView, "library");
  assert.equal(useDossierStore.getState().player?.id, LOCAL.id);
  const dossier = screen.getByTestId("library-player-dossier");
  assert.match(within(dossier).getByTestId("dossier-player-meta").textContent ?? "", /Local database/);
});

test("the dossier header names the origin for Lichess, Chess.com and the local database", async () => {
  globalThis.fetch = (async (input: RequestInfo | URL) =>
    Response.json({ players: String(input).startsWith("/api/xd-database/") ? [] : [HIT, CHESSCOM, LOCAL] })) as typeof fetch;
  render(<LibraryPlayers />);
  await searchFor("ma");
  const list = () => screen.getByTestId("library-players-list");
  const dossier = () => screen.getByTestId("library-player-dossier");

  fireEvent.click(within(list()).getByText("Magnus"));
  assert.match(within(dossier()).getByTestId("dossier-player-meta").textContent ?? "", /Lichess/);

  fireEvent.click(within(list()).getByText("Hikaru"));
  assert.match(within(dossier()).getByTestId("dossier-player-meta").textContent ?? "", /Chess\.com/);

  fireEvent.click(within(list()).getByText("Sant'Anna, Eddie"));
  assert.match(within(dossier()).getByTestId("dossier-player-meta").textContent ?? "", /Local database/);
});

test("the W/B chips preselect the opposite side in the matchup control", async () => {
  act(() => useLibraryStore.setState({ mode: "players" }));
  render(<LibraryPlayers />);
  await searchFor("ma");

  fireEvent.click(screen.getByTitle(/white/i));
  assert.equal(useDossierStore.getState().filters.color, "white");
  const dossier = screen.getByTestId("library-player-dossier");
  const matchup = within(within(dossier).getByRole("group", { name: "I play:" }));
  assert.equal(matchup.getByRole("button", { name: "Black" }).getAttribute("aria-pressed"), "true");

  fireEvent.click(screen.getByTitle(/black/i));
  assert.equal(useDossierStore.getState().filters.color, "black");
  assert.equal(matchup.getByRole("button", { name: "White" }).getAttribute("aria-pressed"), "true");
});

test("Open in Studio runs the old online-player flow with the filters' colour", async () => {
  render(<LibraryPlayers />);
  await searchFor("ma");
  fireEvent.click(screen.getByTitle(/white/i));
  fireEvent.click(screen.getByRole("button", { name: "Open in Studio" }));
  assert.equal(useStudioStore.getState().playerProfile?.id, HIT.id);
  assert.equal(useStudioStore.getState().playerColorFilter, "white");
  assert.equal(useStudioStore.getState().workspaceView, "studio");
});

test("the search column collapses to a strip while a player is selected and reopens", async () => {
  render(<LibraryPlayers />);
  await searchFor("ma");
  assert.ok(screen.getByRole("textbox"));
  fireEvent.click(screen.getByText("Magnus"));
  assert.ok(screen.getByRole("textbox"));

  fireEvent.click(screen.getByRole("button", { name: "Hide player search" }));
  assert.equal(screen.queryByRole("textbox"), null);
  assert.ok(screen.getByTestId("library-players-strip"));
  assert.ok(screen.getByTestId("library-player-dossier"));

  fireEvent.click(screen.getByRole("button", { name: "Show player search" }));
  assert.ok(screen.getByRole("textbox"));
  assert.ok(screen.getByTestId("library-players-list"));
});

test("the selected player is highlighted in the list and closing the dossier clears it", async () => {
  render(<LibraryPlayers />);
  await searchFor("ma");
  const rowText = screen.getByText("Magnus");
  const row = rowText.closest("div.relative");
  fireEvent.click(rowText);
  assert.ok(row?.className.includes("bg-studio-accent-soft"));

  fireEvent.click(screen.getByRole("button", { name: "Close dossier" }));
  assert.equal(useDossierStore.getState().player, null);
  assert.ok(screen.getByTestId("library-player-dossier-hint"));
});

test("bookmarks still toggle without opening the dossier", async () => {
  render(<LibraryPlayers />);
  await searchFor("ma");
  fireEvent.click(screen.getByTitle("Bookmark player"));
  assert.equal(useStudioStore.getState().bookmarks.length, 1);
  assert.equal(useDossierStore.getState().player, null);
});

test("before typing, bookmarked players are listed and open the dossier in one click", () => {
  act(() => useStudioStore.setState({ bookmarks: [{ ...HIT, bookmarkedAt: 1 }] }));
  render(<LibraryPlayers />);

  assert.equal(screen.queryByText(/Type at least two letters/), null);
  const section = screen.getByTestId("library-players-bookmarked");
  assert.match(section.textContent ?? "", /Bookmarked players/);
  assert.equal(screen.queryByTestId("library-players-local"), null);

  fireEvent.click(within(section).getByText("Magnus"));
  assert.equal(useDossierStore.getState().player?.id, HIT.id);
  assert.ok(within(screen.getByTestId("library-player-dossier")).getByRole("heading", { name: "Magnus" }));

  // The row's bookmark button still only toggles the bookmark.
  fireEvent.click(within(section).getByTitle("Remove bookmark"));
  assert.equal(useStudioStore.getState().bookmarks.length, 0);
  assert.equal(useDossierStore.getState().player?.id, HIT.id);
});

test("before typing, frequent local players are listed with the local handoff", () => {
  act(() =>
    setDatabases([
      fileDatabase("d1", [
        ["Magnus", "Hikaru"],
        ["Magnus", "Nepo"],
        ["Magnus", "Hikaru"],
      ]),
    ]),
  );
  render(<LibraryPlayers />);

  const section = screen.getByTestId("library-players-local");
  assert.match(section.textContent ?? "", /Frequent in your PGN files/);
  // Most games first: Magnus (3) before Hikaru (2) and Nepo (1).
  assert.ok((section.textContent ?? "").indexOf("Magnus") < (section.textContent ?? "").indexOf("Hikaru"));

  fireEvent.click(within(section).getByText("Magnus"));
  assert.equal(useDossierStore.getState().player?.id, "studio:Magnus");
  const dossier = screen.getByTestId("library-player-dossier");
  assert.match(within(dossier).getByTestId("dossier-player-meta").textContent ?? "", /Local database/);
  assert.ok(within(dossier).getByRole("button", { name: "View in Games tab" }));
  // SIG-1405: the Studio cannot load a local-only player, so no broken handoff.
  assert.equal(within(dossier).queryByRole("button", { name: "Open in Studio" }), null);
});

test("a bookmarked local player is not repeated locally and keeps the local handoff", () => {
  act(() => {
    useStudioStore.setState({ bookmarks: [{ ...LOCAL, bookmarkedAt: 1 }] });
    setDatabases([fileDatabase("d1", [[LOCAL.username, "Other"]])]);
  });
  render(<LibraryPlayers />);

  const bookmarked = screen.getByTestId("library-players-bookmarked");
  assert.ok(within(bookmarked).getByText(LOCAL.username));
  const local = screen.getByTestId("library-players-local");
  assert.ok(within(local).getByText("Other"));
  assert.equal(within(local).queryByText(LOCAL.username), null);

  fireEvent.click(within(bookmarked).getByText(LOCAL.username));
  const dossier = screen.getByTestId("library-player-dossier");
  assert.equal(useDossierStore.getState().player?.id, LOCAL.id);
  assert.ok(within(dossier).getByRole("button", { name: "View in Games tab" }));
  assert.equal(within(dossier).queryByRole("button", { name: "Open in Studio" }), null);
});

test("mobile: full-width player list transitions to full-width dossier with back button", () => {
  setPhone(true);
  act(() => useStudioStore.setState({ bookmarks: [{ ...HIT, bookmarkedAt: 1 }] }));
  render(<LibraryPlayers />);

  const list = screen.getByTestId("library-players-list");
  assert.ok(list.className.includes("w-full"));
  assert.equal(screen.queryByTestId("library-player-dossier"), null);

  fireEvent.click(within(list).getByText("Magnus"));
  assert.equal(screen.queryByTestId("library-players-list"), null);
  const dossier = screen.getByTestId("library-player-dossier");
  assert.ok(within(dossier).getByRole("heading", { name: "Magnus" }));
  assert.equal(within(dossier).queryByRole("button", { name: "Close player dossier" }), null);

  const backButton = within(dossier).getByTestId("dossier-back-button");
  assert.equal(backButton.textContent, "Players");
  fireEvent.click(backButton);

  assert.equal(useDossierStore.getState().player, null);
  assert.ok(screen.getByTestId("library-players-list"));
  assert.equal(screen.queryByTestId("library-player-dossier"), null);
});
