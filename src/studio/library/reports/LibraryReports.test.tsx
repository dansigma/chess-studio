import { after, afterEach, before, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { setupDom, teardownDom } from "../../../test-utils/dom";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { PlayerGame, PlayerHit } from "@/src/lib/player-types";

const PLAYER: PlayerHit = {
  id: "lichess:ana", source: "lichess", username: "ana", displayName: "Ana", subtitle: "Lichess",
};
const ACCOUNT: PlayerHit = {
  id: "chesscom:ana", source: "chesscom", username: "ana", displayName: "Ana (Chess.com)", subtitle: "Chess.com",
};
const games: PlayerGame[] = ["win", "loss"].flatMap((result, group) =>
  [2023, 2024, 2024].map((year, index) => ({
    id: `${group}-${index}`, winner: result === "win" ? "black" as const : "white" as const,
    whiteName: "Rival", blackName: "Ana", whiteRating: 2000, blackRating: 2000,
    year, month: 1, event: null, eco: null, opening: group ? "Sicilian Defense" : "French Defense",
    moves: group ? "e4 c5 Nf3" : "d4 e6 c4", color: "black" as const,
    playerResult: result as "win" | "loss", playedAt: Date.UTC(year, 0, 1),
  })));

const loadPreparationGames = mock.fn<typeof import("../prep-refresh-loader").loadPreparationGames>(
  async (_accounts, filters) => filters.color === "black" ? games : [],
);
mock.module("../prep-refresh-loader", { namedExports: { loadPreparationGames } });
const openPreparationLayout = mock.fn<typeof import("../../open-preparation-layout").openPreparationLayout>();
mock.module("../../open-preparation-layout", { namedExports: { openPreparationLayout } });

const { LibraryView } = await import("../LibraryView");
const { reportSampleLimit, sampleText } = await import("./report-data");
const { useLibraryStore } = await import("../library-store");
const { usePlayerReportsStore } = await import("../player-reports-store");
const { useStudioStore } = await import("@/src/store/studio-store");
const store = usePlayerReportsStore.getState();
const USER = { id: "report-owner", email: null };
const FILTERS = { preset: "all", timeClass: "all", color: "black" } as const;

before(() => setupDom());
after(() => teardownDom());
const realFetch = globalThis.fetch;
beforeEach(async () => {
  await store.hydrate(null);
  window.localStorage.clear();
  useStudioStore.setState({ user: null, settings: { ...useStudioStore.getState().settings, locale: "en" }, bookmarks: [] });
  useLibraryStore.setState({ mode: "reports" });
  loadPreparationGames.mock.resetCalls();
  openPreparationLayout.mock.resetCalls();
});
afterEach(() => {
  cleanup();
  globalThis.fetch = realFetch;
});

async function signIn() {
  useStudioStore.setState({ user: USER, bookmarks: [{ ...PLAYER, bookmarkedAt: 1 }] });
  await store.hydrate(USER.id);
}

function saved(name: string) {
  const report = store.create({ name, accounts: [PLAYER], filters: FILTERS, myColor: "white", locale: "en", gameLimit: 500 });
  assert.ok(report);
  return report;
}

function click(name: string | RegExp) {
  fireEvent.click(screen.getByRole("button", { name }));
}

test("Reports is visible to guests and uses the Studio sign-in invite", async () => {
  await signIn();
  saved("Private report");
  useStudioStore.setState({ user: null });
  useStudioStore.getState().setLocale("pt-br");
  useLibraryStore.setState({ mode: "players" });
  render(<LibraryView />);
  fireEvent.click(screen.getByRole("tab", { name: "Relatórios" }));
  assert.ok(screen.getByText("Entre para preparar contra um jogador"));
  assert.equal(screen.getByRole("link", { name: "Entrar" }).getAttribute("href"), "/login?next=%2Fstudio");
  assert.equal(screen.queryByText("Private report"), null);
  assert.equal(screen.queryByRole("button", { name: "Novo relatório" }), null);
  assert.equal(loadPreparationGames.mock.callCount(), 0);
});

test("saved reports sort by update time, rename inline and require delete confirmation", async () => {
  await signIn();
  const first = saved("First");
  const second = saved("Second");
  store.touch(second.id);
  render(<LibraryView />);
  const items = screen.getAllByRole("listitem");
  assert.match(items[0].textContent ?? "", /Second/);
  assert.match(items[1].textContent ?? "", /First.*Lichess.*Updated.*I play White/);
  fireEvent.click(within(items[1]).getByRole("button", { name: "Rename report" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Rename report" }), { target: { value: "  Round 5  " } });
  click("Save");
  assert.equal(usePlayerReportsStore.getState().reports.find((item) => item.id === first.id)?.name, "Round 5");

  const row = screen.getByRole("button", { name: "Round 5" }).closest("li")!;
  fireEvent.click(within(row).getByRole("button", { name: "Delete report" }));
  let dialog = screen.getByRole("dialog", { name: "Delete report" });
  fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
  assert.ok(screen.getByRole("button", { name: "Round 5" }));
  fireEvent.click(within(row).getByRole("button", { name: "Delete report" }));
  dialog = screen.getByRole("dialog", { name: "Delete report" });
  fireEvent.click(within(dialog).getByRole("button", { name: "Delete report" }));
  assert.equal(screen.queryByText("Round 5"), null);
});

test("new report requires a colour, supports joining accounts and saves the selected filters", async () => {
  await signIn();
  globalThis.fetch = (async (input: RequestInfo | URL) =>
    Response.json({ players: String(input).startsWith("/api/xd-database") ? [] : [ACCOUNT] })) as typeof fetch;
  render(<LibraryView />);
  click("New report");
  assert.ok(screen.getByText("Choose a player"));
  click(/Ana Lichess/);
  assert.ok(await screen.findByText("As Black: 6 games · 2023–2024"));
  // SIG-1755: the colour cards explain the analysed sample and its period.
  assert.ok(await screen.findByText("Sample: 6 games · 2023–2024 (most recent games loaded, up to 500)"));
  assert.ok(screen.getByText("Score 50% · Performance 2,000"));
  assert.ok(screen.getByRole("button", { name: "Generate report" }).hasAttribute("disabled"));
  click("Add another account for this player");
  fireEvent.change(screen.getByRole("textbox", { name: "Add another account for this player" }), { target: { value: "ana" } });
  fireEvent.click(await screen.findByRole("button", { name: /Ana \(Chess.com\)/ }));
  assert.ok(screen.getByRole("button", { name: "Remove ana" }));
  click(/I’ll play White/);
  fireEvent.change(screen.getByRole("combobox", { name: "Period" }), { target: { value: "m6" } });
  fireEvent.change(screen.getByRole("combobox", { name: "Time control" }), { target: { value: "rapid" } });
  await waitFor(() => assert.equal(screen.getByRole("button", { name: "Generate report" }).hasAttribute("disabled"), false));
  click("Generate report");
  assert.ok(screen.getByRole("heading", { name: "Ana — as Black" }));
  const [created] = usePlayerReportsStore.getState().reports;
  assert.equal(created.myColor, "white");
  assert.deepEqual(created.accounts, [PLAYER, ACCOUNT]);
  assert.deepEqual(created.filters, { preset: "m6", timeClass: "rapid", color: "black" });
  click("Back to reports");
  assert.ok(screen.getByText(/Lichess · Chess.com · 6 games/));
});

test("report renders the fixture and opens the root, first move and both ranked lines in Studio", async () => {
  await signIn();
  const report = saved("Round 5");
  render(<LibraryView />);
  click("Round 5");
  assert.ok(await screen.findByText("Performance rating"));
  // SIG-1755: the sample actually analysed, with its period, is stated.
  assert.ok(screen.getByText("Sample: 6 games · 2023–2024 (most recent games loaded, up to 500)"));
  assert.ok(screen.getByText("50%"));
  assert.ok(screen.getByText("1…c5 (100%)"));
  assert.equal(screen.getAllByRole("img", { name: "2023: 1 game, 2024: 2 games" }).length, 2);
  const best = screen.getByRole("heading", { name: "Where they do best" }).closest("section")!;
  const worst = screen.getByRole("heading", { name: "Where they do worst" }).closest("section")!;
  fireEvent.click(within(best).getByRole("button", { name: /1\.d4 e6 2\.c4/ }));
  fireEvent.click(within(worst).getByRole("button", { name: /1\.e4 c5 2\.Nf3/ }));
  click("1.d4");
  click("Open the tree in Studio");
  assert.deepEqual(openPreparationLayout.mock.calls.map((call) => call.arguments[0]), [
    ["d4", "e6", "c4"], ["e4", "c5", "Nf3"], ["d4"], [],
  ].map((path) => ({ path, accounts: [PLAYER], displayName: "Ana", gameLimit: 500, opponentColor: "black", filters: FILTERS })));

  click("Refresh");
  await waitFor(() => assert.ok(usePlayerReportsStore.getState().reports[0].updatedAt > report.updatedAt));
  assert.equal(loadPreparationGames.mock.callCount(), 2);
});

test("Prepare from the player view opens a new report or reuses the saved report", async () => {
  await signIn();
  globalThis.fetch = async () => new Response("");
  useLibraryStore.setState({ mode: "players" });
  render(<LibraryView />);
  click(/Ana Lichess/);
  assert.equal(screen.getByRole("tab", { name: "Players" }).getAttribute("aria-selected"), "true");
  assert.ok(screen.getByRole("heading", { name: "Ana" }));
  click("Prepare");
  assert.equal(screen.getByRole("tab", { name: "Reports" }).getAttribute("aria-selected"), "true");
  assert.ok(screen.getByRole("heading", { name: "Ana" }));
  assert.ok(await screen.findByText("As Black: 6 games · 2023–2024"));

  act(() => { saved("Existing report"); });
  fireEvent.click(screen.getByRole("tab", { name: "Players" }));
  click("Prepare");
  assert.ok(screen.getByRole("heading", { name: "Existing report" }));
  assert.ok(await screen.findByText("Performance rating"));
});

test("sample text states the analysed count, period and loading cap in both locales (SIG-1755)", () => {
  const xdPlayer: PlayerHit = { ...PLAYER, id: "xadrez-digital:supi", source: "xadrez-digital", username: "supi" };
  assert.equal(reportSampleLimit([xdPlayer], 500), 200);
  assert.equal(reportSampleLimit([PLAYER, ACCOUNT], 500), 500);
  assert.equal(reportSampleLimit([PLAYER, xdPlayer], 500), null);
  const studioPlayer: PlayerHit = { ...PLAYER, source: "studio" };
  // Studio games served by /api/players/games are capped server-side at
  // MAX_PLAYER_GAMES (100) most recent games.
  assert.equal(reportSampleLimit([studioPlayer], 500), 100);
  assert.equal(
    sampleText("pt-br", { games: 42, firstYear: 2020, lastYear: 2024 }, reportSampleLimit([studioPlayer], 500)),
    "Amostra: 42 partidas · 2020–2024 (partidas mais recentes carregadas, até 100)",
  );
  // A Studio player found in the loaded PGN files is served from those
  // files uncapped, so there is no loading cap to state.
  const databases = [{
    id: "d1", remoteId: null, name: "mine", folderId: null,
    games: [{ id: "1", white: "Ana", black: "Zed", result: "1-0", event: "", date: "", pgn: "", title: "" }],
  }];
  assert.equal(reportSampleLimit([studioPlayer], 500, databases), null);
  assert.equal(
    sampleText("pt-br", { games: 99, firstYear: 2022, lastYear: 2026 }, 200),
    "Amostra: 99 partidas · 2022–2026 (partidas mais recentes carregadas, até 200)",
  );
  assert.equal(
    sampleText("en", { games: 101, firstYear: 2022, lastYear: 2026 }, 200),
    "Sample: 101 games · 2022–2026 (most recent games loaded, up to 200)",
  );
  assert.equal(
    sampleText("en", { games: 1, firstYear: 2026, lastYear: 2026 }, 200),
    "Sample: 1 game · 2026 (most recent games loaded, up to 200)",
  );
  assert.equal(
    sampleText("pt-br", { games: 6, firstYear: 2023, lastYear: 2024 }, null),
    "Amostra: 6 partidas · 2023–2024",
  );
});

test("the pt-BR report states the sample and keeps the best and worst lists on their own side of zero", async () => {
  await signIn();
  saved("Rodada 5");
  useStudioStore.getState().setLocale("pt-br");
  render(<LibraryView />);
  click("Rodada 5");
  assert.ok(await screen.findByText("Amostra: 6 partidas · 2023–2024 (partidas mais recentes carregadas, até 500)"));
  const best = screen.getByRole("heading", { name: "Onde ele vai melhor" }).closest("section")!;
  const worst = screen.getByRole("heading", { name: "Onde ele vai pior" }).closest("section")!;
  assert.ok(within(best).getByRole("button", { name: /1\.d4 e6 2\.c4/ }));
  assert.ok(within(worst).getByRole("button", { name: /1\.e4 c5 2\.Nf3/ }));
  assert.equal(within(best).queryByRole("button", { name: /1\.e4 c5/ }), null);
  assert.equal(within(worst).queryByRole("button", { name: /1\.d4 e6/ }), null);
});
