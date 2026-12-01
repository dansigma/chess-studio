import { after, afterEach, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { setupDom, teardownDom } from "../../test-utils/dom.ts";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { isFilteredPlayer, LibrarySummary } from "./LibrarySummary";
import { useLibraryStore } from "./library-store";
import { useStudioStore } from "@/src/store/studio-store";
import { overviewFromItems, type LibraryOverview, type OverviewRow } from "@/src/lib/library/overview";
import { DEFAULT_LIBRARY_FILTERS, type LibrarySourceAdapter } from "@/src/lib/library/types";
import { clearLibrarySources, registerLibrarySource } from "@/src/lib/library/sources";
import { syncFileSources } from "@/src/lib/library/file-source";
import { createXdDatabaseSource } from "@/src/lib/library/xd-database-source";

before(() => setupDom());
after(() => teardownDom());
afterEach(() => cleanup());

const row = (o: Partial<OverviewRow>): OverviewRow => ({
  white: "A", black: "B", whiteElo: null, blackElo: null, eco: null, opening: null, result: "*", date: null, ...o,
});
const pgn = (white: string, black: string, eco: string, opening: string, date?: string) =>
  `[White "${white}"]\n[Black "${black}"]\n[WhiteElo "2000"]\n[BlackElo "2200"]\n[ECO "${eco}"]\n[Opening "${opening}"]${
    date ? `\n[Date "${date}.01.01"]` : ""
  }\n\n1. e4 *`;
const file = (id: string, games: [string, string, string, string, string?, string?][]) => ({
  id, name: id, folderId: null, remoteId: null,
  games: games.map(([w, b, e, o, date, result], i) => ({
    id: `${id}-${i}`, white: w, black: b, result: result ?? "*", event: "", date: date ?? "", title: "",
    pgn: pgn(w, b, e, o, date),
  })),
});

function myGames(overview: Promise<LibraryOverview>): LibrarySourceAdapter {
  return {
    id: "my-games", label: () => "My Games", capabilities: () => ({}) as never,
    list: async () => ({ items: [], nextCursor: null, total: 0 }), loadPgn: async () => "",
    overview: () => overview,
  };
}

const setDatabases = (databases: unknown[]) => {
  // The filter summary queries the adapters, so they follow the store like in the app.
  syncFileSources(databases as never);
  useStudioStore.setState((s) => ({ files: { ...s.files, databases: databases as never } }));
};
const select = (sources: string[]) =>
  useLibraryStore.setState({ filters: { ...DEFAULT_LIBRARY_FILTERS, sources: sources as never } });
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const text = (testId: string) => screen.getByTestId(testId).textContent ?? "";

beforeEach(() => {
  clearLibrarySources();
  useStudioStore.setState((s) => ({ settings: { ...s.settings, locale: "en" } }));
  setDatabases([
    file("d1", [["Magnus", "Hikaru", "C65", "Ruy Lopez"], ["Magnus", "Nepo", "C65", "Ruy Lopez"], ["X", "Y", "A00", "Uncommon"]]),
    file("d2", [["magnus", "Z", "B01", "Scandinavian"]]),
  ]);
  select(["file:d1", "file:d2"]);
});

test("shows games, distinct players, average Elo and the summary sections", () => {
  render(<LibrarySummary />);
  const summary = text("library-summary");
  assert.match(summary, /Games\s*4/);
  assert.match(summary, /Players\s*6/); // Magnus, Hikaru, Nepo, X, Y, Z
  assert.match(summary, /Avg\. Elo\s*2,?100/);
  assert.match(summary, /All games in the selected sources, without filters/);

  const openings = within(screen.getByTestId("library-summary-openings")).getAllByRole("button");
  assert.equal(openings.length, 3);
  assert.match(openings[0].textContent!, /C65Ruy Lopez2/);
  assert.match(openings[1].textContent!, /A00/); // ties by code ascending
  assert.equal(openings[0].getAttribute("aria-pressed"), "false");

  const players = within(screen.getByTestId("library-summary-players")).getAllByRole("button");
  assert.equal(players.length, 6);
  assert.match(players[0].textContent!, /magnus\s*3/i);
});

test("results bar carries White wins, draws and Black wins counts", () => {
  setDatabases([
    file("dr", [
      ["A", "B", "C20", "King's Pawn", "2020", "1-0"],
      ["C", "D", "C20", "King's Pawn", "2020", "1/2-1/2"],
      ["E", "F", "C20", "King's Pawn", "2020", "0-1"],
    ]),
  ]);
  select(["file:dr"]);
  render(<LibrarySummary />);
  const results = screen.getByTestId("library-summary-results");
  assert.match(results.textContent!, /White wins\s*1/);
  assert.match(results.textContent!, /Draws\s*1/);
  assert.match(results.textContent!, /Black wins\s*1/);
  assert.ok(results.querySelector('[data-perspective="color"]'));
});

test("unfinished games count in Games but not in the results (SIG-1339 review)", () => {
  setDatabases([
    file("dr", [
      ["A", "B", "C20", "King's Pawn", "2020", "1-0"],
      ["C", "D", "C20", "King's Pawn", "2020", "*"],
    ]),
  ]);
  select(["file:dr"]);
  render(<LibrarySummary />);
  assert.match(text("library-summary-tiles"), /Games\s*2/);
  const results = screen.getByTestId("library-summary-results");
  assert.match(results.textContent!, /White wins\s*1/);
  assert.match(results.textContent!, /1 unfinished game is not counted/);
});

test("no results section when every game is unfinished (SIG-1339 review)", () => {
  setDatabases([file("dr", [["A", "B", "C20", "King's Pawn", "2020", "*"]])]);
  select(["file:dr"]);
  render(<LibrarySummary />);
  assert.match(text("library-summary-tiles"), /Games\s*1/);
  assert.equal(screen.queryByTestId("library-summary-results"), null);
});

test("clicking an opening sets the exact opening filter, clicking it again clears it", async () => {
  render(<LibrarySummary />);
  const button = () => within(screen.getByTestId("library-summary-openings")).getByRole("button", { name: /C65/ });
  fireEvent.click(button());
  assert.deepEqual(useLibraryStore.getState().filters.opening, { eco: "C65", name: "Ruy Lopez" });
  assert.equal(useLibraryStore.getState().filters.eco, "");
  await flush();
  assert.equal(button().getAttribute("aria-pressed"), "true");
  assert.match(text("library-summary"), /Games\s*2/);
  fireEvent.click(button());
  assert.equal(useLibraryStore.getState().filters.opening, null);
});

test("openings are listed per variant, and each row filters to exactly its count", async () => {
  setDatabases([
    file("dv", [
      ["A", "B", "B12", "Caro-Kann Defense: Advance Variation, Van der Wiel Attack"],
      ["A", "C", "B12", "Caro-Kann Defense: Advance Variation, Van der Wiel Attack"],
      ["A", "D", "B12", "Caro-Kann Defense: Advance Variation"],
      ["A", "E", "C20", "King's Pawn"],
    ]),
  ]);
  select(["file:dv"]);
  useLibraryStore.setState((s) => ({ filters: { ...s.filters, query: "a" } }));
  render(<LibrarySummary />);
  await flush();
  const rows = within(screen.getByTestId("library-summary-openings")).getAllByRole("button");
  assert.equal(rows.length, 3);
  assert.match(rows[0].textContent!, /Van der Wiel Attack\s*2/);
  fireEvent.click(within(screen.getByTestId("library-summary-openings")).getByRole("button", { name: /Advance Variation 1$/ }));
  assert.deepEqual(useLibraryStore.getState().filters.opening, { eco: "B12", name: "Caro-Kann Defense: Advance Variation" });
  assert.equal(useLibraryStore.getState().filters.query, "a");
  await flush();
  assert.match(text("library-summary"), /Games\s*1/);
  fireEvent.click(within(screen.getByTestId("library-summary-openings")).getByRole("button", { name: /Advance Variation 1$/ }));
  assert.equal(useLibraryStore.getState().filters.opening, null);
});

test("clicking a player adds it to filters.players and hides the selected player from the list", async () => {
  render(<LibrarySummary />);
  const players = () => within(screen.getByTestId("library-summary-players"));
  const player = (name: RegExp) => players().getByRole("button", { name });
  fireEvent.click(player(/Magnus/));
  assert.deepEqual(useLibraryStore.getState().filters.players, ["Magnus"]);
  await flush();
  assert.equal(players().queryByRole("button", { name: /Magnus/i }), null);
  assert.ok(player(/Hikaru/));
  act(() => useLibraryStore.getState().setFilter("players", []));
  await flush();
  assert.ok(player(/Magnus/));
});

test("with a search query, clicking an opponent keeps the query and filters head-to-head", async () => {
  useLibraryStore.setState((s) => ({ filters: { ...s.filters, query: "magnus" } }));
  render(<LibrarySummary />);
  await flush();
  const players = () => within(screen.getByTestId("library-summary-players"));
  fireEvent.click(players().getByRole("button", { name: /Hikaru/ }));
  const { filters } = useLibraryStore.getState();
  assert.equal(filters.query, "magnus");
  assert.deepEqual(filters.players, ["Hikaru"]);
  await flush();
  assert.match(text("library-summary"), /Games\s*1/);
  assert.equal(screen.queryByTestId("library-summary-players")?.textContent?.includes("Hikaru") ?? false, false);
});

test("with a search query, filtered players are omitted from the players list and opponents remain", async () => {
  useLibraryStore.setState((s) => ({ filters: { ...s.filters, query: "magnus" } }));
  render(<LibrarySummary />);
  await flush();
  const names = within(screen.getByTestId("library-summary-players"))
    .getAllByRole("button")
    .map((button) => button.textContent ?? "");
  assert.ok(!names.some((name) => /magnus/i.test(name)));
  assert.equal(names.length, 3); // Hikaru, Nepo, Z
  assert.ok(names.some((name) => /Hikaru/.test(name)));
  assert.ok(names.some((name) => /Nepo/.test(name)));
  assert.ok(names.some((name) => /Z/.test(name)));
});

test("isFilteredPlayer matches query tokens, player, and opponent case- and accent-insensitively", () => {
  assert.equal(isFilteredPlayer("Marra, Eduardo da Costa", DEFAULT_LIBRARY_FILTERS), false);
  assert.equal(
    isFilteredPlayer("Marra, Eduardo da Costa", { ...DEFAULT_LIBRARY_FILTERS, query: "marra, edu" }),
    true,
  );
  assert.equal(
    isFilteredPlayer("Marra, Eduardo da Costa", { ...DEFAULT_LIBRARY_FILTERS, query: "eduardo marra" }),
    true,
  );
  assert.equal(
    isFilteredPlayer("José da Silva", { ...DEFAULT_LIBRARY_FILTERS, query: "jose" }),
    true,
  );
  assert.equal(
    isFilteredPlayer("Jose da Silva", { ...DEFAULT_LIBRARY_FILTERS, query: "josé" }),
    true,
  );
  assert.equal(
    isFilteredPlayer("Marra, Eduardo da Costa", { ...DEFAULT_LIBRARY_FILTERS, player: "marra" }),
    true,
  );
  assert.equal(
    isFilteredPlayer("José da Silva", { ...DEFAULT_LIBRARY_FILTERS, opponent: "jose" }),
    true,
  );
  assert.equal(
    isFilteredPlayer("Jose da Silva", { ...DEFAULT_LIBRARY_FILTERS, players: ["José da Silva"] }),
    true,
  );
  assert.equal(
    isFilteredPlayer("Hikaru", { ...DEFAULT_LIBRARY_FILTERS, query: "magnus" }),
    false,
  );
});

test("clicking a year sets a single-year filter and clears it", async () => {
  setDatabases([
    file("dy", [
      ["A", "B", "C20", "King's Pawn", "2019"],
      ["C", "D", "C20", "King's Pawn", "2020"],
      ["E", "F", "C20", "King's Pawn", "2021"],
    ]),
  ]);
  select(["file:dy"]);
  render(<LibrarySummary />);
  const year = () => within(screen.getByTestId("library-summary-years")).getByRole("button", { name: /2020/ });
  fireEvent.click(year());
  assert.equal(useLibraryStore.getState().filters.yearFrom, 2020);
  assert.equal(useLibraryStore.getState().filters.yearTo, 2020);
  await flush();
  assert.equal(year().getAttribute("aria-pressed"), "true");
  fireEvent.click(year());
  assert.equal(useLibraryStore.getState().filters.yearFrom, null);
  assert.equal(useLibraryStore.getState().filters.yearTo, null);
});

test("years are shown oldest to newest, at most the last 15 with games", () => {
  setDatabases([
    file("dyears", Array.from({ length: 17 }, (_, i) => ["A", "B", "C20", "King's Pawn", String(2000 + i)] as [string, string, string, string, string])),
  ]);
  select(["file:dyears"]);
  render(<LibrarySummary />);
  const years = within(screen.getByTestId("library-summary-years")).getAllByRole("button");
  assert.equal(years.length, 15);
  assert.match(years[0].textContent!, /2002/);
  assert.match(years[14].textContent!, /2016/);
});

test("without filters it summarizes the whole base and follows database changes", () => {
  render(<LibrarySummary />);
  assert.match(text("library-summary"), /Database summary/);
  assert.equal(screen.getByTestId("library-summary").getAttribute("data-scope"), "base");
  assert.match(text("library-summary"), /Games\s*4/);
  act(() => setDatabases([file("d1", [["Q", "R", "D00", "QGD"]])]));
  assert.match(text("library-summary"), /Games\s*1/);
});

test("with a search or filters it summarizes the filtered set, and goes back without them", async () => {
  useLibraryStore.setState((s) => ({ filters: { ...s.filters, query: "magnus", eco: "C65" } }));
  render(<LibrarySummary />);
  await flush();
  const summary = screen.getByTestId("library-summary");
  assert.equal(summary.getAttribute("data-scope"), "filter");
  assert.match(text("library-summary"), /Filter summary/);
  assert.match(text("library-summary"), /Games matching the current search and filters/);
  assert.match(text("library-summary"), /Games\s*2/);
  act(() => useLibraryStore.getState().resetFilters());
  assert.match(text("library-summary"), /Database summary/);
  assert.match(text("library-summary"), /Games\s*4/);
  act(() => useStudioStore.setState((s) => ({ settings: { ...s.settings, locale: "pt-br" } })));
  act(() => useLibraryStore.setState((s) => ({ filters: { ...s.filters, eco: "A00" } })));
  await flush();
  assert.match(text("library-summary"), /Resumo do filtro/);
  assert.match(text("library-summary"), /Partidas\s*1/);
});

test("the Xadrez Digital filter summary localizes resolved and grouped legacy openings", async () => {
  registerLibrarySource(createXdDatabaseSource(async () => Response.json({
    games: [
      { id: 1, eco: "D00o", openingEco: "D01", openingName: "Rapport-Jobava System" },
      { id: 2, eco: "D00c", openingEco: null, openingName: null },
      { id: 3, eco: "D00", openingEco: null, openingName: null },
    ],
    nextCursor: null,
  })));
  useStudioStore.setState((s) => ({ settings: { ...s.settings, locale: "pt-br" } }));
  select(["xadrez-digital"]);
  useLibraryStore.setState((s) => ({ filters: { ...s.filters, query: "Magnus" } }));
  render(<LibrarySummary />);
  const openings = within(await screen.findByTestId("library-summary-openings")).getAllByRole("button");
  assert.deepEqual(openings.map((button) => button.textContent), [
    "D00Abertura do Peão da Dama2",
    "D01Sistema Rapport-Jobava1",
  ]);
});

test("public databases are excluded from a file summary", () => {
  select(["masters", "xadrez-digital", "file:d2"]);
  render(<LibrarySummary />);
  assert.match(text("library-summary"), /Games\s*1/);
});

for (const sources of [["masters"], ["xadrez-digital"], ["masters", "xadrez-digital"]]) {
  test(`shows the localized public database message for ${sources.join(" + ")}`, () => {
    select(sources);
    render(<LibrarySummary />);
    assert.ok(screen.getByText("Summary not available for public databases"));
    act(() => useStudioStore.setState((s) => ({ settings: { ...s.settings, locale: "pt-br" } })));
    assert.ok(screen.getByText("Resumo indisponível para bases públicas"));
  });
}

test("an empty selection shows only the title and the empty line", () => {
  select([]);
  render(<LibrarySummary />);
  const summary = text("library-summary");
  assert.match(summary, /Database summary/);
  assert.match(summary, /No games in this selection/);
  assert.equal(screen.queryByTestId("library-summary-tiles"), null);
  act(() => useStudioStore.setState((s) => ({ settings: { ...s.settings, locale: "pt-br" } })));
  assert.ok(screen.getByText("Nenhuma partida nesta seleção"));
});

test("My Games: skeleton while loading, then merged with files", async () => {
  let resolve!: (o: LibraryOverview) => void;
  registerLibrarySource(myGames(new Promise((r) => (resolve = r))));
  select(["my-games", "file:d2"]);
  render(<LibrarySummary />);
  await flush();
  assert.ok(screen.getByTestId("library-summary-skeleton"));
  assert.match(text("library-summary"), /Loading summary/);
  await act(async () => resolve(overviewFromItems([row({ white: "Magnus", black: "Me", eco: "B01" })])));
  assert.equal(screen.queryByTestId("library-summary-skeleton"), null);
  assert.match(text("library-summary"), /Games\s*2/);
  assert.match(text("library-summary"), /Players\s*3/);
});

test("Base Xadrez Digital with My Games shows the My Games summary", async () => {
  registerLibrarySource(myGames(Promise.resolve(overviewFromItems([row({ white: "Me", black: "Opponent" })]))));
  select(["xadrez-digital", "my-games"]);
  render(<LibrarySummary />);
  await flush();
  assert.match(text("library-summary-tiles"), /Games\s*1/);
});

test("My Games failure: file numbers plus a note; alone, just the note", async () => {
  registerLibrarySource(myGames(Promise.reject(new Error("signed out"))));
  select(["my-games", "file:d2"]);
  const { unmount } = render(<LibrarySummary />);
  await flush();
  assert.match(text("library-summary"), /Games\s*1/);
  assert.ok(screen.getByTestId("library-summary-failed"));
  unmount();
  select(["my-games"]);
  render(<LibrarySummary />);
  await flush();
  assert.match(text("library-summary"), /My Games summary unavailable/);
  assert.equal(screen.queryByTestId("library-summary-tiles"), null);
});

test("My Games failure with an unknown or empty PGN file selected keeps zero file numbers plus the note", async () => {
  registerLibrarySource(myGames(Promise.reject(new Error("signed out"))));
  select(["my-games", "file:gone"]);
  render(<LibrarySummary />);
  await flush();
  assert.match(text("library-summary"), /Games\s*0/);
  assert.ok(screen.getByTestId("library-summary-failed"));
});

test("My Games refetches after sign-in instead of keeping the signed-out failure", async () => {
  let calls = 0;
  registerLibrarySource({
    ...myGames(Promise.resolve(overviewFromItems([]))),
    overview: () => {
      calls += 1;
      return calls === 1
        ? Promise.reject(new Error("signed out"))
        : Promise.resolve(overviewFromItems([row({ white: "Me", black: "Opp", eco: "B01" })]));
    },
  });
  useStudioStore.setState({ user: null });
  select(["my-games"]);
  render(<LibrarySummary />);
  await flush();
  assert.match(text("library-summary"), /My Games summary unavailable/);
  act(() => useStudioStore.setState({ user: { id: "u1" } as never }));
  await flush();
  assert.equal(calls, 2);
  assert.match(text("library-summary"), /Games\s*1/);
  act(() => useStudioStore.setState({ user: null }));
});
