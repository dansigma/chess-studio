import assert from "node:assert/strict";
import { after, afterEach, before, mock, test } from "node:test";
import { setupDom, teardownDom } from "../test-utils/dom";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { importPgn } from "@/src/chess/pgn";
import { getNodeAt } from "@/src/chess/tree";
import type { WeaponSearchInput, WeaponSearchResult } from "@/src/lib/prep/weapon-search";
import type { PrepPanelParams } from "./prep-panel-params";

const loadPreparationGames = mock.fn<typeof import("./library/prep-refresh-loader").loadPreparationGames>(async () => []);
const buildPreparationOpponentAsync = mock.fn<typeof import("./library/prep-refresh-loader").buildPreparationOpponentAsync>(
  async () => ({ rating: 2150, history: new Map() }),
);
mock.module("./library/prep-refresh-loader", { namedExports: {
  loadPreparationGames, buildPreparationOpponentAsync, resolveOpeningAnchor: async (input: WeaponSearchInput) => input,
} });
mock.module("@/src/lib/opening-book-counts", { namedExports: { loadCountsBook: async () => null } });
const runWeaponSearch = mock.fn<typeof import("@/src/engine/weapon-search").runWeaponSearch>();
const runPreparation = mock.fn<typeof import("@/src/engine/weapon-search").runPreparation>();
mock.module("@/src/engine/weapon-search", { namedExports: {
  runWeaponSearch, runPreparation, PREP_TABLE_UNAVAILABLE: "opening-prep-table-unavailable",
} });

const { PrepWeaponsPanel } = await import("./PrepWeaponsPanel");
const { useStudioStore, selectActiveBoard } = await import("@/src/store/studio-store");

const params: PrepPanelParams = {
  accounts: [{ id: "lichess:ana", source: "lichess", username: "ana", displayName: "Ana", subtitle: "Lichess" }],
  opponentColor: "white",
  displayName: "Ana",
  filters: { preset: "m6", timeClass: "rapid", color: "all" },
  gameLimit: 500,
};

before(() => setupDom());
afterEach(() => cleanup());
after(() => teardownDom());

test("guests see the sign-in invite without loading an opponent or showing search controls", () => {
  useStudioStore.setState({ user: null });
  useStudioStore.getState().setLocale("pt-br");
  const screen = render(<PrepWeaponsPanel params={params} />);
  assert.ok(screen.getByText("Entre para preparar contra um jogador"));
  assert.equal(screen.getByRole("link", { name: "Entrar" }).getAttribute("href"), "/login?next=%2Fstudio");
  assert.equal(screen.queryByRole("button", { name: "Buscar surpresas aqui" }), null);
  assert.equal(screen.queryByRole("button", { name: "Criar preparação" }), null);
  assert.equal(loadPreparationGames.mock.callCount(), 0);
});

test("loads the opponent once and searches the active variation only on demand", async () => {
  useStudioStore.getState().setLocale("pt-br");
  useStudioStore.setState({ user: { id: "account", email: null } });
  const pgn = "1. e4 e5 2. Nf3 (2. Nc3) *";
  useStudioStore.getState().openListedGame({ title: "Test", pgn, openInNewBoard: true });
  const original = selectActiveBoard(useStudioStore.getState());
  useStudioStore.getState().goPath([0]);

  let finishModel!: (opponent: Awaited<ReturnType<typeof buildPreparationOpponentAsync>>) => void;
  buildPreparationOpponentAsync.mock.mockImplementationOnce(() => new Promise(resolve => { finishModel = resolve; }));
  const screen = render(<PrepWeaponsPanel params={params} />);
  const button = () => screen.getByRole("button", { name: "Buscar surpresas aqui" });
  assert.equal(button().hasAttribute("disabled"), true);
  assert.ok(screen.getByText("Lendo as partidas do adversário…"));
  await waitFor(() => assert.ok(finishModel));
  await act(async () => finishModel({ rating: 2150, history: new Map() }));
  assert.equal(button().hasAttribute("disabled"), false);
  assert.equal(runWeaponSearch.mock.callCount(), 0);
  assert.deepEqual(loadPreparationGames.mock.calls[0].arguments.slice(0, 3), [
    params.accounts, { ...params.filters, color: "white" }, params.gameLimit,
  ]);

  runWeaponSearch.mock.mockImplementationOnce(async () => ({ results: [], timedOutOpenings: [], skippedBranches: 0 }));
  fireEvent.click(button());
  const empty = await screen.findByText(/Nenhuma surpresa/);
  assert.deepEqual(runWeaponSearch.mock.calls[0].arguments[0].lines[0].moves, ["e4"]);

  act(() => useStudioStore.getState().goPath([0, 0, 1]));
  assert.ok(screen.getByText("Nesta posição (depois de 2.Nc3)"));
  assert.equal(empty.isConnected, false);
  assert.equal(runWeaponSearch.mock.callCount(), 1);
  assert.equal(loadPreparationGames.mock.callCount(), 1);

  const fen = getNodeAt(original.tree, [0, 0, 1])!.fen;
  const result: WeaponSearchResult = { skippedBranches: 0, timedOutOpenings: [], results: [{
    opening: "Position", ply: 4, fen, move: "g8f6", mainMove: "b8c6", line: ["g8f6"],
    label: "dentro da variante", soundScore: 0.5, mainSoundScore: 0.51, expectedScore: 0.56,
    mainExpectedScore: 0.52, gain: 0.04, newMoves: 1, gainPerNewMove: 0.04, hardOnlyMoves: 1,
    findAllChance: 0.5, opponentErrorChance: 0.5, outOfPreparation: true, familiarFromOtherSide: false,
  }] };
  runWeaponSearch.mock.mockImplementationOnce(async () => result);
  runPreparation.mock.mockImplementationOnce(async () => importPgn("1. e4 e5 2. Nc3 Nf6 {[%prob 0.45]} *").tree);
  fireEvent.click(button());
  const create = await screen.findByRole("button", { name: "Criar preparação" });
  assert.deepEqual(runWeaponSearch.mock.calls[1].arguments[0].lines[0], {
    opening: "Position", moves: ["e4", "e5", "Nc3"], startFen: original.tree.startFen, searchAtEnd: true,
  });
  assert.equal(create.hasAttribute("disabled"), true);
  fireEvent.click(screen.getByRole("checkbox", { name: "Selecionar 2... Nf6" }));
  fireEvent.click(create);
  await waitFor(() => assert.notEqual(selectActiveBoard(useStudioStore.getState()).id, original.id));
  const annotated = selectActiveBoard(useStudioStore.getState());
  assert.equal(annotated.orientation, "black");
  assert.deepEqual(annotated.path, []);
  assert.equal(getNodeAt(annotated.tree, [0, 0, 0, 0])!.probability, 0.45);
  assert.deepEqual(runPreparation.mock.calls[0].arguments[0].weapons, result.results);
});
