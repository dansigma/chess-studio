// SIG-1338: Library player dossier frame (header, filters, cards, areas).
import { after, afterEach, before, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { setupDom, teardownDom } from "../../../test-utils/dom.ts";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { PlayerGame, PlayerHit } from "@/src/lib/player-types";
import type { PlayerGamesState } from "../use-player-games";

let state: PlayerGamesState;
let retryCalls = 0;
let searchHits: PlayerHit[] = [];
let lastJoinedPlayers: PlayerHit[] = [];

mock.module("@/src/studio/library/use-player-games", {
  namedExports: {
    usePlayerGames: () => state,
    useJoinedPlayerGames: (players: readonly PlayerHit[]) => {
      lastJoinedPlayers = [...players];
      return state;
    },
  },
});

mock.module("@/src/studio/library/use-player-search", {
  namedExports: {
    usePlayerSearch: () => ({
      query: "gm",
      setQuery: () => {},
      searching: true,
      hits: searchHits,
      loading: false,
      failedSources: [],
    }),
  },
});

mock.module("./use-my-games-for-dossier", {
  namedExports: {
    useMyGamesForDossier: () => ({ status: "ready", games: ownGames }),
  },
});

let ownGames: PlayerGame[] = [];

const { MyStatsFilterBar } = await import("../../MyStatsOverviewHeader.tsx");
const { LibraryPlayerDossier, dominantColor, playerYearRange } = await import("./LibraryPlayerDossier.tsx");
const { useDossierStore } = await import("./dossier-store.ts");
const { useStudioStore } = await import("@/src/store/studio-store.ts");
const { DEFAULT_SETTINGS } = await import("@/src/store/slices/settings.ts");
const { DEFAULT_OVERVIEW_FILTERS } = await import("@/src/lib/my-games/overview-filters.ts");

const HIT: PlayerHit = { id: "lichess:magnus", source: "lichess", username: "magnus", displayName: "Magnus", subtitle: "2800 blitz" };
const DAY = 86_400_000;

function game(id: string, overrides: Partial<PlayerGame> = {}): PlayerGame {
  return {
    id,
    winner: null,
    whiteName: "Magnus",
    whiteRating: null,
    blackName: "Other",
    blackRating: null,
    year: 2026,
    month: 10,
    event: null,
    eco: null,
    opening: "Italian Game",
    color: "white",
    playerResult: "win",
    playedAt: Date.now() - DAY,
    timeClass: "blitz",
    ...overrides,
  };
}

function gamesState(overrides: Partial<PlayerGamesState> = {}): PlayerGamesState {
  return {
    games: [],
    loading: false,
    error: null,
    noGames: false,
    truncated: false,
    partial: false,
    notice: null,
    fromLoadedFiles: false,
    retry: () => {
      retryCalls += 1;
    },
    ...overrides,
  };
}

function open() {
  useDossierStore.getState().openPlayer(HIT);
  return render(<LibraryPlayerDossier />);
}

before(() => setupDom());
after(() => teardownDom());
beforeEach(() => {
  retryCalls = 0;
  ownGames = [];
  searchHits = [];
  lastJoinedPlayers = [];
  window.localStorage.clear();
  state = gamesState();
  useStudioStore.setState({
    workspaceView: "library",
    settings: { ...DEFAULT_SETTINGS, locale: "en" },
    playerProfile: null,
    playerColorFilter: "all",
  });
  useDossierStore.setState({
    player: null,
    joinedAccounts: [],
    sourceFilter: "all",
    filters: DEFAULT_OVERVIEW_FILTERS,
    selectedLine: null,
    selectedOpening: null,
  });
});
afterEach(() => cleanup());

test("shows a hint until a player is selected", () => {
  render(<LibraryPlayerDossier />);
  assert.ok(screen.getByTestId("library-player-dossier-hint"));
  assert.match(screen.getByTestId("library-player-dossier-hint").textContent ?? "", /Search for a player/);
});

test("loading is shown inside the dossier under the header", () => {
  state = gamesState({ loading: true });
  open();
  assert.equal(screen.getByTestId("dossier-player-name").textContent, "Magnus");
  assert.equal(screen.getByTestId("dossier-player-meta").textContent, "Lichess · 0 games");
  assert.equal(screen.getByRole("status").textContent, "Loading games");
});

test("Lichess shows progress alongside incoming games and keeps the time control options available", () => {
  state = gamesState({ games: [game("g1")], loading: true, download: { paused: false, hasMore: true } });
  const { rerender } = open();
  assert.ok(screen.getByText("Loading games… 1 of 500"));
  assert.equal(screen.getByTestId("kpi-games").textContent, "1");
  const filterBar = within(screen.getByRole("group", { name: "Overview" }));
  assert.ok(filterBar.getByRole("option", { name: "rapid" }));

  state = { ...state, download: { paused: true, hasMore: true } };
  rerender(<LibraryPlayerDossier />);
  assert.ok(screen.getByText("Lichess asked us to pause; trying again in 1 minute"));

  state = { ...state, loading: false, download: { paused: false, hasMore: true } };
  rerender(<LibraryPlayerDossier />);
  fireEvent.click(screen.getByRole("button", { name: "Load more" }));
  assert.equal(useDossierStore.getState().gameLimit, 1_000);
});

test("error offers retry inside the dossier", () => {
  state = gamesState({ error: "boom" });
  open();
  const alert = screen.getByRole("alert");
  assert.match(alert.textContent ?? "", /Could not load this player's games: boom/);
  fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
  assert.equal(retryCalls, 1);
});

test("no games found is shown inside the dossier", () => {
  state = gamesState({ noGames: true });
  open();
  assert.equal(screen.getByRole("status").textContent, "No games found for this player.");
});

test("the partial-result notice is shown inside the dossier", () => {
  state = gamesState({ games: [game("g1")], partial: true });
  open();
  assert.match(screen.getByTestId("dossier-partial").textContent ?? "", /may be incomplete/);

  cleanup();
  state = gamesState({ games: [game("g1")], notice: "Some months were skipped." });
  open();
  assert.equal(screen.getByTestId("dossier-partial").textContent, "Some months were skipped.");
});

test("Ritmo is hidden when no game has a time class", () => {
  state = gamesState({ games: [game("g1", { timeClass: null })] });
  open();
  // Scope to the dossier filter bar: the move-by-move tree keeps its own
  // "Time control" filter (SIG-1341).
  const filterBar = within(screen.getByRole("group", { name: "Overview" }));
  assert.equal(filterBar.queryByLabelText("Time control"), null);
  assert.ok(filterBar.getByLabelText("Period"));

  cleanup();
  state = gamesState({ games: [game("g1", { timeClass: "rapid" })] });
  open();
  const filterBarWithTimeClasses = within(screen.getByRole("group", { name: "Overview" }));
  assert.ok(filterBarWithTimeClasses.getByLabelText("Time control"));
});

test("the matchup drives the summary, openings, tree, repertoires, own results and games list", () => {
  state = gamesState({
    games: [
      game("w1", { moves: "e4 e5", blackName: "First opponent" }),
      game("w2", { moves: "e4 e5", blackName: "Second opponent" }),
      game("b1", {
        whiteName: "Third opponent",
        blackName: "Magnus",
        year: 2025,
        playedAt: Date.now() - 400 * DAY,
        color: "black",
        playerResult: "loss",
        timeClass: "rapid",
        opening: "Queen's Gambit",
        moves: "d4 d5 c4",
      }),
    ],
  });
  ownGames = [
    game("own-b", { color: "black", moves: "e4 e5", playerResult: "loss" }),
    game("own-w", { color: "white", moves: "d4 d5 c4", playerResult: "win" }),
  ];
  open();
  const control = within(screen.getByRole("group", { name: "I play:" }));
  const white = control.getByRole("button", { name: "White" });
  const black = control.getByRole("button", { name: "Black" });
  const tree = within(screen.getByRole("region", { name: "Move-by-move lines" }));

  assert.equal(screen.getByTestId("dossier-player-meta").textContent, "Lichess · 3 games · 2025–2026");
  assert.equal(screen.queryByRole("group", { name: "Color" }), null);
  assert.equal(black.getAttribute("aria-pressed"), "true");
  assert.equal(screen.getByTestId("dossier-matchup").textContent, "You as Black against Magnus as White · 2 games");
  assert.equal(screen.getByTestId("kpi-games").textContent, "2");
  assert.equal(screen.getByTestId("kpi-score").textContent, "100%");
  assert.equal(screen.queryByTestId("kpi-accuracy"), null);
  assert.ok(screen.getByRole("button", { name: "Italian Game" }));
  assert.ok(tree.getByText("1. e4"));
  assert.match(screen.getByTestId("dossier-repertoire-gaps-no-repertoire").textContent ?? "", /your Black repertoire/);
  assert.match(screen.getByTestId("dossier-own-line").textContent ?? "", /0%/);
  assert.equal(screen.getAllByTestId("dossier-game-row").length, 2);
  fireEvent.click(screen.getByRole("button", { name: "Italian Game" }));
  assert.ok(screen.getByTestId("dossier-opening-chip"));

  fireEvent.click(white);
  assert.equal(useDossierStore.getState().filters.color, "black");
  assert.equal(white.getAttribute("aria-pressed"), "true");
  assert.equal(screen.getByTestId("dossier-matchup").textContent, "You as White against Magnus as Black · 1 game");
  assert.equal(screen.getByTestId("kpi-games").textContent, "1");
  assert.equal(screen.getByTestId("kpi-score").textContent, "0%");
  assert.ok(screen.getByRole("button", { name: "Queen's Gambit" }));
  assert.equal(tree.queryByText("1. e4"), null);
  assert.ok(tree.getByText("1. d4"));
  assert.match(screen.getByTestId("dossier-repertoire-gaps-no-repertoire").textContent ?? "", /your White repertoire/);
  assert.match(screen.getByTestId("dossier-own-line").textContent ?? "", /100%/);
  assert.equal(screen.queryByTestId("dossier-opening-chip"), null);
  assert.match(screen.getByTestId("dossier-game-row").textContent ?? "", /Third opponent/);

  fireEvent.click(black);
  assert.equal(useDossierStore.getState().filters.color, "white");
  assert.equal(screen.getByTestId("kpi-games").textContent, "2");
});

test("dominantColor returns the side the player used most", () => {
  assert.equal(dominantColor([]), "white");
  assert.equal(dominantColor([game("a")]), "white");
  assert.equal(dominantColor([game("a"), game("b", { color: "black" })]), "white");
  assert.equal(
    dominantColor([game("a"), game("b", { color: "black" }), game("c", { color: "black" })]),
    "black",
  );
});

test("My Stats still offers all three colour choices", () => {
  const onChange = mock.fn();
  render(<MyStatsFilterBar locale="en" filters={DEFAULT_OVERVIEW_FILTERS} onChange={onChange} timeClasses={[]} />);
  const color = within(screen.getByRole("group", { name: "Color" }));
  assert.equal(color.getByRole("button", { name: "All" }).getAttribute("aria-pressed"), "true");
  assert.ok(color.getByRole("button", { name: "White" }));
  fireEvent.click(color.getByRole("button", { name: "Black" }));
  assert.deepEqual(onChange.mock.calls[0]?.arguments, [{ ...DEFAULT_OVERVIEW_FILTERS, color: "black" }]);
});

test("Open in Studio runs the online-player flow with the filters' colour", () => {
  state = gamesState({ games: [game("g1")] });
  open();
  fireEvent.click(screen.getByRole("button", { name: "White" }));
  fireEvent.click(screen.getByRole("button", { name: "Open in Studio" }));
  assert.equal(useStudioStore.getState().playerProfile?.id, HIT.id);
  assert.equal(useStudioStore.getState().playerColorFilter, "black");
  assert.equal(useStudioStore.getState().workspaceView, "studio");
});

test("playerYearRange takes the first and last dated year", () => {
  assert.deepEqual(playerYearRange([]), null);
  assert.deepEqual(playerYearRange([game("a", { year: 2020 }), game("b", { year: 2018 })]), [2018, 2020]);
  assert.deepEqual(playerYearRange([game("c", { year: null, playedAt: Date.UTC(2021, 5, 1) })]), [2021, 2021]);
  assert.deepEqual(playerYearRange([game("d", { year: null, playedAt: null })]), null);
});

test("a local player keeps a path to the Games tab; online players have none", async () => {
  const { useLibraryStore } = await import("../library-store.ts");
  state = gamesState({ games: [game("g1")] });
  open();
  assert.equal(screen.queryByRole("button", { name: "View in Games tab" }), null);
  cleanup();

  const local: PlayerHit = {
    id: "studio:Local Player",
    source: "studio",
    username: "Local Player",
    displayName: "Local Player",
    subtitle: "Studio database",
    inDatabases: true,
  };
  state = gamesState({ games: [game("g1")], fromLoadedFiles: true });
  useLibraryStore.setState({ mode: "players" });
  useDossierStore.getState().openPlayer(local, "black");
  render(<LibraryPlayerDossier />);
  assert.equal(within(screen.getByRole("group", { name: "I play:" }))
    .getByRole("button", { name: "White" }).getAttribute("aria-pressed"), "true");
  // SIG-1405: the Studio cannot load a local-only player, so its handoff is
  // absent and the Games tab is the only route.
  assert.equal(screen.queryByRole("button", { name: "Open in Studio" }), null);
  fireEvent.click(screen.getByRole("button", { name: "View in Games tab" }));
  const library = useLibraryStore.getState();
  assert.equal(library.mode, "games");
  assert.equal(library.filters.player, "Local Player");
  assert.equal(library.filters.playerColor, "black");
});

test("a studio player whose games come from the server keeps Open in Studio", () => {
  // Server Studio hits and players restored from the URL carry `inDatabases`
  // too; the handoff follows where the games were loaded from instead.
  state = gamesState({ games: [game("g1")], fromLoadedFiles: false });
  useDossierStore.getState().openPlayer({
    id: "studio:Sample Player",
    source: "studio",
    username: "Sample Player",
    displayName: "Sample Player",
    subtitle: "",
    inDatabases: true,
  });
  render(<LibraryPlayerDossier />);
  assert.ok(screen.getByRole("button", { name: "Open in Studio" }));
  assert.equal(screen.queryByRole("button", { name: "View in Games tab" }), null);
});

test("adds and removes joined accounts in the header, keeping primary unremovable", () => {
  const xdHit: PlayerHit = {
    id: "xadrez-digital:10-1",
    source: "xadrez-digital",
    username: "10-1",
    displayName: "Magnus Carlsen",
    subtitle: "Base Xadrez Digital",
  };
  const chesscomHit: PlayerHit = {
    id: "chesscom:magnuscarlsen",
    source: "chesscom",
    username: "magnuscarlsen",
    displayName: "MagnusCarlsen",
    subtitle: "Chess.com",
  };
  searchHits = [xdHit, chesscomHit];
  state = gamesState({ games: [game("g1", { source: "lichess" })] });
  open();

  fireEvent.click(screen.getByTestId("dossier-add-account"));
  const picker = screen.getByTestId("dossier-account-picker");
  fireEvent.click(within(picker).getByRole("button", { name: /Magnus Carlsen/ }));

  assert.deepEqual(lastJoinedPlayers.map((p) => p.id), [HIT.id, xdHit.id]);
  const joinedList = screen.getByTestId("dossier-joined-accounts");
  assert.ok(within(joinedList).getByText("Magnus"));
  assert.ok(within(joinedList).getByText("Magnus Carlsen"));
  // Primary cannot be removed; joined account can be removed.
  assert.equal(within(joinedList).queryByRole("button", { name: "Remove Magnus" }), null);
  fireEvent.click(within(joinedList).getByRole("button", { name: "Remove Magnus Carlsen" }));
  assert.equal(screen.queryByTestId("dossier-joined-accounts"), null);
  assert.deepEqual(lastJoinedPlayers.map((p) => p.id), [HIT.id]);
});

test("Source filter narrows KPIs, openings and games list, and OTB games get the OTB/Presencial chip", () => {
  const xdHit: PlayerHit = {
    id: "xadrez-digital:10-1",
    source: "xadrez-digital",
    username: "10-1",
    displayName: "Magnus Carlsen",
    subtitle: "Base Xadrez Digital",
  };
  state = gamesState({
    games: [
      game("lichess:g1", { source: "lichess", opening: "Italian Game", timeClass: "blitz" }),
      game("xadrez-digital:g2", { source: "xadrez-digital", opening: "Sicilian Defence", eco: "B20", timeClass: null }),
    ],
  });
  useDossierStore.getState().openPlayer(HIT);
  useDossierStore.getState().addJoinedAccount(xdHit);
  render(<LibraryPlayerDossier />);

  // Union of both sources is shown initially.
  assert.equal(screen.getByTestId("kpi-games").textContent, "2");
  assert.equal(screen.getAllByTestId("dossier-game-row").length, 2);
  assert.equal(screen.getAllByTestId("dossier-opening-card").length, 2);
  const sources = screen.getAllByTestId("dossier-game-source").map((el) => el.textContent);
  assert.deepEqual(sources, ["Lichess", "Base XD"]);

  // OTB / Presencial chip is present in the time-class filter.
  const overview = within(screen.getByRole("group", { name: "Overview" }));
  const timeSelect = overview.getByLabelText("Time control");
  assert.ok(overview.getByRole("option", { name: "OTB" }));
  fireEvent.change(timeSelect, { target: { value: "presencial" } });
  assert.equal(screen.getByTestId("kpi-games").textContent, "1");
  assert.equal(screen.getAllByTestId("dossier-game-row").length, 1);
  assert.equal(screen.getByTestId("dossier-game-source").textContent, "Base XD");

  // Reset time class and narrow by Source filter.
  fireEvent.change(timeSelect, { target: { value: "all" } });
  const sourceGroup = within(screen.getByTestId("dossier-source-filter"));
  fireEvent.click(sourceGroup.getByRole("button", { name: "Lichess" }));
  assert.equal(screen.getByTestId("kpi-games").textContent, "1");
  assert.equal(screen.getAllByTestId("dossier-game-row").length, 1);
  assert.equal(screen.getByTestId("dossier-game-source").textContent, "Lichess");
  assert.equal(screen.getAllByTestId("dossier-opening-card").length, 1);
});

test("reopening a joined account restores the joined dossier and storage failure leaves a working dossier", () => {
  const xdHit: PlayerHit = {
    id: "xadrez-digital:10-1",
    source: "xadrez-digital",
    username: "10-1",
    displayName: "Magnus Carlsen",
    subtitle: "Base Xadrez Digital",
  };
  useDossierStore.getState().openPlayer(HIT);
  useDossierStore.getState().addJoinedAccount(xdHit);
  useDossierStore.getState().closePlayer();

  // Reopen via the joined account id.
  useDossierStore.getState().openPlayer(xdHit);
  assert.equal(useDossierStore.getState().player?.id, HIT.id);
  assert.deepEqual(useDossierStore.getState().joinedAccounts.map((a) => a.id), [xdHit.id]);

  // Storage failure during add/open does not break the dossier.
  const original = window.localStorage;
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: {
      getItem() {
        throw new Error("blocked");
      },
      setItem() {
        throw new Error("quota");
      },
      clear() {},
    },
  });
  try {
    useDossierStore.getState().openPlayer(HIT);
    useDossierStore.getState().addJoinedAccount(xdHit);
    state = gamesState({ games: [game("g1", { source: "lichess" })] });
    render(<LibraryPlayerDossier />);
    assert.equal(screen.getByTestId("kpi-games").textContent, "1");
    assert.equal(useDossierStore.getState().joinedAccounts.length, 1);
  } finally {
    Object.defineProperty(window, "localStorage", { configurable: true, value: original });
  }
});
