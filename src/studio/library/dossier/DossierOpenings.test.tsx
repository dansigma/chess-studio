// SIG-1341: the dossier's openings area — cards, selection and
// the "Prepare line" flow (board oriented to the user's side + Studio view).
import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, mock, test } from "node:test";
import { setupDom, teardownDom } from "../../../test-utils/dom.ts";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Chess } from "chess.js";
import type { WeaponSearchResult } from "@/src/lib/prep/weapon-search";
import type { CountsBook } from "@/src/chess/opening-book-counts-format";
import type { PlayerGame } from "@/src/lib/player-types";

const openBoardPanel = mock.fn();
const revealExplorerPanel = mock.fn();
const openStudioPanel = mock.fn();
mock.module("../../dock-api", { namedExports: { openBoardPanel, revealExplorerPanel, openStudioPanel } });

const loadCountsBook = mock.fn(async (): Promise<CountsBook | null> => null);
mock.module("@/src/lib/opening-book-counts", { namedExports: { loadCountsBook } });

const PREP_TABLE_UNAVAILABLE = "opening-prep-table-unavailable";
const runWeaponSearch = mock.fn<typeof import("@/src/engine/weapon-search").runWeaponSearch>();
const runPreparation = mock.fn<typeof import("@/src/engine/weapon-search").runPreparation>();
mock.module("@/src/engine/weapon-search", { namedExports: { runPreparation, runWeaponSearch, PREP_TABLE_UNAVAILABLE } });
const readCachedWeaponSearch = mock.fn<typeof import("@/src/engine/weapon-search-cache").readCachedWeaponSearch>(async () => undefined);
mock.module("@/src/engine/weapon-search-cache", { namedExports: { readCachedWeaponSearch } });

const { DossierOpenings } = await import("./DossierOpenings.tsx");
const { useDossierStore } = await import("./dossier-store.ts");
const { useStudioStore, selectActiveBoard } = await import("@/src/store/studio-store.ts");
const { importPgn } = await import("@/src/chess/pgn");
const { DEFAULT_SETTINGS } = await import("@/src/store/slices/settings.ts");

const realImportPlayerGame = useStudioStore.getState().importPlayerGame;
const realFlip = useStudioStore.getState().flip;

function game(id: string, overrides: Partial<PlayerGame> = {}): PlayerGame {
  return {
    id,
    winner: null,
    whiteName: "Player",
    whiteRating: null,
    blackName: "Other",
    blackRating: null,
    year: 2024,
    month: 1,
    event: null,
    eco: "C50",
    opening: "Italian Game",
    color: "white",
    playerResult: "win",
    playedAt: Date.UTC(2024, 0, 1),
    timeClass: "blitz",
    moves: "e4 e5 Nf3",
    ...overrides,
  };
}

function prepareButtons() {
  return screen.getAllByTestId("dossier-opening-card").map((card) => within(card).getByTestId("dossier-opening-prepare"));
}

before(() => setupDom());
after(() => teardownDom());
afterEach(() => cleanup());
beforeEach(() => {
  runWeaponSearch.mock.resetCalls();
  runPreparation.mock.resetCalls();
  readCachedWeaponSearch.mock.resetCalls();
  openBoardPanel.mock.resetCalls();
  revealExplorerPanel.mock.resetCalls();
  const state = useStudioStore.getState();
  const active = selectActiveBoard(state);
  useStudioStore.setState({
    user: { id: "account", email: null },
    workspaceView: "library",
    settings: { ...DEFAULT_SETTINGS, locale: "en" },
    importPlayerGame: realImportPlayerGame,
    flip: realFlip,
    boards: state.boards.map((board) =>
      board.id === active.id ? { ...board, orientation: "white" as const } : board,
    ),
  });
  useDossierStore.getState().clearOpening();
});

/** The search button waits until the opponent's games have been read. */
async function readySearch(name: string, scope: Pick<typeof screen, "getByRole"> = screen): Promise<HTMLButtonElement> {
  return waitFor(() => {
    const button = scope.getByRole<HTMLButtonElement>("button", { name });
    assert.equal(button.disabled, false);
    return button;
  }, { timeout: 15000 });
}

test("renders one card per opening for the filtered colour", () => {
  render(
    <DossierOpenings
      opponentColor="white"
      games={[
        game("i1"),
        game("i2", { playedAt: Date.UTC(2024, 2, 1) }),
        game("s1", { opening: "Sicilian Defense", eco: "B20", moves: "e4 c5" }),
        game("f1", { color: "black", opening: "French Defense", eco: "C00", moves: "e4 e6" }),
      ]}
    />,
  );
  const cards = screen.getAllByTestId("dossier-opening-card");
  assert.equal(cards.length, 2);
  assert.match(cards[0]!.textContent ?? "", /Italian Game/);
  assert.match(cards[1]!.textContent ?? "", /Sicilian Defense/);
  assert.equal(screen.queryByText("French Defense"), null);
  assert.ok(screen.getByText("Move-by-move lines"));
});

test("clicking a card toggles the dossier's opening selection", () => {
  render(<DossierOpenings opponentColor="white" games={[game("i1")]} />);
  const card = screen.getByTestId("dossier-opening-card");
  fireEvent.click(card);
  assert.equal(useDossierStore.getState().selectedOpening, "italian game");
  assert.deepEqual(useDossierStore.getState().selectedLine, ["e4", "e5", "Nf3"]);
  assert.equal(card.getAttribute("aria-pressed"), "true");

  fireEvent.click(card);
  assert.equal(useDossierStore.getState().selectedOpening, null);
  assert.equal(useDossierStore.getState().selectedLine, null);
  assert.equal(card.getAttribute("aria-pressed"), "false");
});

test("Prepare line opens the line for the user's side and switches to the Studio", () => {
  const importPlayerGame = mock.fn();
  const flip = mock.fn();
  useStudioStore.setState({ importPlayerGame: importPlayerGame as never, flip: flip as never });
  render(<DossierOpenings opponentColor="white" games={[game("i1")]} />);

  fireEvent.click(prepareButtons()[0]!);
  assert.equal(importPlayerGame.mock.callCount(), 1);
  const [imported, options] = importPlayerGame.mock.calls[0]!.arguments as [PlayerGame, unknown];
  assert.equal(imported.color, "black");
  assert.equal(imported.moves, "e4 e5 Nf3");
  // SIG-1345: synthetic lines name the tab/header after the line, not after
  // the "Opening line" placeholder players.
  assert.equal(imported.whiteName, "?");
  assert.equal(imported.blackName, "?");
  assert.equal(imported.opening, "Preparation line · 1. e4 e5 2. Nf3");
  assert.deepEqual(options, {
    openInNewBoard: true,
    title: "Preparation line · 1. e4 e5 2. Nf3",
  });
  assert.equal(flip.mock.callCount(), 1);
  assert.equal(openBoardPanel.mock.callCount(), 1);
  assert.equal(revealExplorerPanel.mock.callCount(), 1);
  assert.equal(useStudioStore.getState().workspaceView, "studio");
});

test("Prepare line for a black opponent's line imports it as White", () => {
  const importPlayerGame = mock.fn();
  const flip = mock.fn();
  useStudioStore.setState({ importPlayerGame: importPlayerGame as never, flip: flip as never });
  render(
    <DossierOpenings
      opponentColor="black"
      games={[game("f1", { color: "black", opening: "French Defense", eco: "C00", moves: "e4 e6 d4" })]}
    />,
  );

  fireEvent.click(prepareButtons()[0]!);
  const [imported] = importPlayerGame.mock.calls[0]!.arguments as [PlayerGame, unknown];
  assert.equal(imported.color, "white");
  assert.equal(flip.mock.callCount(), 0);
  assert.equal(openBoardPanel.mock.callCount(), 1);
  assert.equal(revealExplorerPanel.mock.callCount(), 1);
  assert.equal(useStudioStore.getState().workspaceView, "studio");
});

test("shows the empty state when no opening passes the filters", () => {
  render(<DossierOpenings opponentColor="white" games={[game("f1", { color: "black", opening: "French Defense" })]} />);
  assert.equal(screen.getByTestId("dossier-openings-empty").textContent, "No openings with these filters");
  assert.equal(screen.queryAllByTestId("dossier-opening-card").length, 0);
});

test("sort and min games follow the My Stats controls", () => {
  render(
    <DossierOpenings
      opponentColor="white"
      games={[
        game("i1", { playerResult: "loss" }),
        game("i2", { playerResult: "loss" }),
        game("i3", { playerResult: "loss" }),
        game("s1", { opening: "Sicilian Defense", eco: "B20", playerResult: "win" }),
      ]}
    />,
  );
  assert.match(screen.getAllByTestId("dossier-opening-card")[0]!.textContent ?? "", /Italian Game/);
  fireEvent.click(screen.getByRole("button", { name: "Score" }));
  assert.match(screen.getAllByTestId("dossier-opening-card")[0]!.textContent ?? "", /Sicilian Defense/);
  fireEvent.click(screen.getByRole("button", { name: "3" }));
  assert.equal(screen.getAllByTestId("dossier-opening-card").length, 1);
  assert.match(screen.getAllByTestId("dossier-opening-card")[0]!.textContent ?? "", /Italian Game/);
  fireEvent.click(screen.getByRole("button", { name: "5" }));
  assert.ok(screen.getByTestId("dossier-openings-empty"));
});

test("renders opening signals and sorts the rated groups by lowest performance", () => {
  const now = Date.now();
  const games = [
    ...Array.from({ length: 8 }, (_, i) => game(`u${i}`, { opening: "Unrated", eco: null, playedAt: null, year: null })),
    ...Array.from({ length: 5 }, (_, i) => game(`b${i}`, {
      opening: "Below Expected",
      eco: null,
      blackRating: 2000,
      whiteRating: 2000,
      playerResult: "loss",
      playedAt: now,
      moves: i < 3 ? "e4 e5 Nf3" : "e4 e5 Nc3",
    })),
    ...Array.from({ length: 7 }, (_, i) => game(`a${i}`, {
      opening: "Above Expected",
      eco: null,
      blackRating: 2000,
      whiteRating: 2000,
      playedAt: now,
    })),
    game("b5", { opening: "Below Expected", eco: null, moves: "d4 d5", playedAt: now }),
  ];
  render(<DossierOpenings opponentColor="white" games={games} />);
  const below = within(screen.getByRole("button", { name: "Below Expected" }));
  const performance = below.getByText("Performance: −50% vs expected");
  assert.match(performance.title, /rating difference/);
  assert.ok(below.getByText("New"));
  assert.ok(below.getByText("Predictable: Plays 2.Nf3 60% of the time"));
  const unrated = within(screen.getByRole("button", { name: "Unrated" }));
  assert.equal(unrated.queryByText(/Performance:|Predictable:|Active|New|Abandoned/), null);

  fireEvent.click(screen.getByRole("button", { name: "Most exploitable" }));
  assert.deepEqual(
    screen.getAllByTestId("dossier-opening-card").map((card) => card.getAttribute("data-key")),
    ["below expected", "above expected", "unrated"],
  );
});

test("shows preparation metrics after the counts book loads", async () => {
  loadCountsBook.mock.mockImplementationOnce(async () => ({
    maxPly: 40,
    keyCount: 0,
    entryCount: 0,
    positionFor: () => null,
  }));
  render(<DossierOpenings opponentColor="white" games={[game("i1")]} />);
  const card = within(screen.getByTestId("dossier-opening-card"));
  assert.ok(await card.findByText("Theory until move 1 (median)"));
  assert.ok(card.getByText("Repeats the same line in 100% of games"));
  assert.equal(card.queryByText(/First long think/), null);
});

test("keeps the opening card usable when the counts book is unavailable", async () => {
  loadCountsBook.mock.resetCalls();
  render(<DossierOpenings opponentColor="white" games={[game("i1")]} />);
  await waitFor(() => assert.equal(loadCountsBook.mock.callCount(), 1));
  const card = within(screen.getByTestId("dossier-opening-card"));
  assert.ok(card.getByTestId("dossier-opening-prepare"));
  assert.equal(card.queryByText(/Theory until move|Repeats the same line|First long think/), null);
});

const weaponFen = new Chess().move("e4").after;
const weaponFixture: WeaponSearchResult = {
  timedOutOpenings: [],
  skippedBranches: 0,
  results: [{
    opening: "italian game", ply: 2, fen: weaponFen, move: "c7c5", mainMove: "e7e5",
    label: "evita a abertura dele", line: ["c7c5", "g1f3", "d7d6"],
    soundScore: 0.51, mainSoundScore: 0.52, expectedScore: 0.56, mainExpectedScore: 0.51,
    gain: 0.05, newMoves: 9, gainPerNewMove: 0.05 / 9, hardOnlyMoves: 2, findAllChance: 0.31,
    opponentErrorChance: 0.14, outOfPreparation: true, familiarFromOtherSide: false,
  }],
};

test("guests get a sign-in invite and signing in reveals the surprise controls", async () => {
  useStudioStore.setState({ user: null });
  render(<DossierOpenings games={[game("i1")]} opponentColor="white" />);
  assert.ok(screen.getByText("Sign in to prepare against a player"));
  assert.equal(screen.getByRole("link", { name: "Sign in" }).getAttribute("href"), "/login?next=%2Fstudio");
  assert.equal(screen.queryByRole("button", { name: "Find surprises" }), null);
  assert.equal(screen.queryByRole("button", { name: "Create preparation" }), null);
  assert.equal(screen.queryByLabelText("Goal"), null);
  assert.equal(runWeaponSearch.mock.callCount(), 0);

  act(() => useStudioStore.setState({ user: { id: "account", email: null } }));
  assert.ok(await readySearch("Find surprises"));
  assert.ok(screen.getByLabelText("Goal"));
  assert.equal(screen.queryByText("Sign in to prepare against a player"), null);
});

test("weapons go from idle through progress to localized results and open the line as Black", async () => {
  useStudioStore.getState().setLocale("pt-br");
  loadCountsBook.mock.mockImplementationOnce(async () => ({
    maxPly: 40, keyCount: 1, entryCount: 1,
    positionFor: () => ({ total: 100, moves: [{ uci: "c7c5", games: 18 }] }),
  }));
  let finish!: (result: WeaponSearchResult) => void;
  runWeaponSearch.mock.mockImplementationOnce(async (_input, options) => {
    options?.onProgress?.({ opening: "italian game", stage: "deep", done: 1, total: 3 });
    return new Promise((resolve) => { finish = resolve; });
  });
  render(<DossierOpenings games={[game("i1"), game("i2", { moves: "e4 c5 Nf3", opening: "Sicilian Defense" })]} opponentColor="white" />);
  const section = within(screen.getAllByRole("region", { name: "Surpresas contra ele" })[0]!);
  assert.equal(runWeaponSearch.mock.callCount(), 0);
  fireEvent.click(await readySearch("Buscar surpresas", section));
  assert.ok(await section.findByText("Analisando lances candidatos… 1/3", {}, { timeout: 15000 }));
  assert.ok(section.getByRole("button", { name: "Cancelar" }));
  assert.equal(runWeaponSearch.mock.calls[0]!.arguments[0].soundMargin, 0.03);

  await act(async () => finish(weaponFixture));
  for (const text of [
    "1... c5", "1. e4 c5 2. Nf3 d6", "Evita a abertura", "fora da preparação dele",
    "Ele tem 1 partida aqui · 18% no livro magistral", "51,0% vs 52,0% na linha principal",
    "2 lances únicos à frente · acha todos em 31%", "+5 pp vs linha principal", "9 lances novos",
  ]) assert.ok(section.getByText(text));

  fireEvent.click(section.getByRole("button", { name: "Ver no tabuleiro" }));
  const active = selectActiveBoard(useStudioStore.getState());
  assert.equal(active.orientation, "black");
  assert.match(active.title, /1\. e4 c5 2\. Nf3 d6/);
  assert.equal(useStudioStore.getState().workspaceView, "studio");
  assert.equal(useDossierStore.getState().selectedOpening, null);
});

test("weapon controls feed the search and Cancel aborts it", async () => {
  runWeaponSearch.mock.mockImplementationOnce(async (_, options) => new Promise((_, reject) => {
    options?.signal?.addEventListener("abort", () => reject(options.signal?.reason));
  }));
  render(<DossierOpenings games={[game("i1", { whiteRating: 2300, moves: "e4 e5 Nf3 Nc6 Bc4 Bc5" })]} opponentColor="white" />);
  fireEvent.change(screen.getByLabelText("Goal"), { target: { value: "win" } });
  fireEvent.change(screen.getByLabelText("Soundness margin"), { target: { value: "0.5" } });
  fireEvent.change(screen.getByLabelText("How much I want to study"), { target: { value: "9" } });
  fireEvent.click(screen.getByLabelText("Avoid their opening"));
  fireEvent.click(await readySearch("Find surprises"));
  await waitFor(() => assert.equal(runWeaponSearch.mock.callCount(), 1), { timeout: 15000 });
  const [input, options] = runWeaponSearch.mock.calls[0]!.arguments;
  assert.deepEqual(input.lines, [{ opening: "italian game", moves: ["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5"], openingPly: 5 }]);
  assert.equal(input.opponent.rating, 2300);
  assert.equal(input.userRating, DEFAULT_SETTINGS.maiaElo);
  assert.equal(input.userColor, "black");
  assert.equal(input.goal, "win");
  assert.equal(input.soundMargin, 0.05);
  assert.equal(input.maxNewMoves, 9);
  assert.equal(input.avoidOpening, true);
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  assert.ok(options?.signal?.aborted);
  assert.ok(screen.getByRole("button", { name: "Find surprises" }));
});

test("cached surprises are looked up only after sign-in and render without starting a search", async (t) => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");
  Object.defineProperty(globalThis, "indexedDB", { value: {}, configurable: true });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "indexedDB", previous);
    else Reflect.deleteProperty(globalThis, "indexedDB");
  });
  readCachedWeaponSearch.mock.mockImplementationOnce(async () => weaponFixture);
  useStudioStore.setState({ user: null });
  await act(async () => {
    render(<DossierOpenings games={[game("i1")]} opponentColor="white" />);
  });
  assert.equal(readCachedWeaponSearch.mock.callCount(), 0);

  act(() => useStudioStore.setState({ user: { id: "account", email: null } }));
  await waitFor(() => assert.equal(readCachedWeaponSearch.mock.callCount(), 1));
  assert.ok(await screen.findByRole("button", { name: "View on board" }));
  assert.equal(runWeaponSearch.mock.callCount(), 0);
});

test("a missing opening table leaves the rest of the dossier usable", async () => {
  runWeaponSearch.mock.mockImplementationOnce(async () => { throw new Error(PREP_TABLE_UNAVAILABLE); });
  render(<DossierOpenings games={[game("i1")]} opponentColor="white" />);
  fireEvent.click(await readySearch("Find surprises"));
  assert.ok(await screen.findByText("Surprises are unavailable right now because the opening table could not be loaded.", {}, { timeout: 15000 }));
  fireEvent.click(screen.getByRole("button", { name: "Italian Game" }));
  assert.equal(useDossierStore.getState().selectedOpening, "italian game");
});

test("Criar preparação requires a selected weapon and opens a new annotated board", async () => {
  useStudioStore.getState().setLocale("pt-br");
  runWeaponSearch.mock.mockImplementationOnce(async () => weaponFixture);
  runPreparation.mock.mockImplementationOnce(async (_input, options) => {
    options.onProgress(4);
    return importPgn("1. e4 c5 2. Nf3 $1 {[%prob 0.45] Melhor defesa dele.} *").tree;
  });
  render(<DossierOpenings games={[game("i1", { source: "lichess" })]} opponentColor="white" playerName="Ana" />);
  fireEvent.click(await readySearch("Buscar surpresas"));
  const create = await screen.findByRole<HTMLButtonElement>("button", { name: "Criar preparação" }, { timeout: 15000 });
  assert.equal(create.disabled, true);
  const pick = screen.getByRole("checkbox", { name: "Selecionar 1... c5" });
  fireEvent.click(pick);
  assert.equal(create.disabled, false);
  fireEvent.click(pick);
  assert.equal(create.disabled, true);
  fireEvent.click(pick);
  const before = selectActiveBoard(useStudioStore.getState());
  fireEvent.click(create);
  await waitFor(() => assert.equal(useStudioStore.getState().workspaceView, "studio"));
  const [input] = runPreparation.mock.calls[0]!.arguments;
  assert.deepEqual(input.weapons, weaponFixture.results);
  assert.deepEqual(input.sources, ["Lichess"]);
  const active = selectActiveBoard(useStudioStore.getState());
  assert.notEqual(active.id, before.id);
  assert.equal(active.title, input.title);
  assert.match(active.title, /^Preparação: Ana — /);
  assert.equal(active.orientation, "black");
  assert.deepEqual(active.path, []);
  assert.equal(active.tree.children[0].children[0].children[0].probability, 0.45);
  assert.equal(openBoardPanel.mock.callCount(), 1);
});
