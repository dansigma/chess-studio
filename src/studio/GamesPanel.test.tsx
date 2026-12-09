// SIG-1385: the empty games row offers "Import games", which opens My Games
// via the same `setActivity("mygames")` the activity bar uses.
import { after, afterEach, before, test } from "node:test";
import assert from "node:assert/strict";
import { XD_DATABASE_VERSION } from "@/src/lib/xd-database/manifest";
import { setupDom, teardownDom } from "../test-utils/dom.ts";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { GamesPanel, gamesTableLayout } from "./GamesPanel";
import { useStudioStore } from "@/src/store/studio-store";

before(() => {
  setupDom();
  // SIG-1709: pin English — these specs assert EN copy; the site default is pt-BR.
  useStudioStore.setState({ settings: { ...useStudioStore.getState().settings, locale: "en" } });
});

afterEach(() => {
  cleanup();
  useStudioStore.setState({ explorer: null, explorerLoading: false, activity: "boards" });
});

after(() => {
  teardownDom();
});

test("SIG-1746: games columns hide progressively below their width thresholds", () => {
  const pick = (layout: ReturnType<typeof gamesTableLayout>) => ({
    event: layout.showEventColumn,
    date: layout.showDateColumn,
    eco: layout.showEcoColumn,
    gridCols: layout.gridCols,
  });
  assert.deepEqual(pick(gamesTableLayout(440, true)), {
    event: true,
    date: true,
    eco: true,
    gridCols: "grid-cols-[44px_minmax(0,1fr)_minmax(0,1fr)_minmax(0,0.8fr)_56px_36px]",
  });
  // No event in the rows: the event column never shows, even when wide.
  assert.deepEqual(pick(gamesTableLayout(1024, false)), {
    event: false,
    date: true,
    eco: true,
    gridCols: "grid-cols-[44px_minmax(0,1fr)_minmax(0,1fr)_56px_36px]",
  });
  assert.deepEqual(pick(gamesTableLayout(439, true)), {
    event: false,
    date: true,
    eco: true,
    gridCols: "grid-cols-[44px_minmax(0,1fr)_minmax(0,1fr)_56px_36px]",
  });
  assert.deepEqual(pick(gamesTableLayout(359, true)), {
    event: false,
    date: false,
    eco: true,
    gridCols: "grid-cols-[44px_minmax(0,1fr)_minmax(0,1fr)_36px]",
  });
  assert.deepEqual(pick(gamesTableLayout(319, true)), {
    event: false,
    date: false,
    eco: false,
    gridCols: "grid-cols-[44px_minmax(0,1fr)_minmax(0,1fr)]",
  });
});

test("empty state offers Import games and opens the My Games sidebar", async () => {
  useStudioStore.setState({
    explorer: {
      fen: "x",
      source: "masters",
      white: 0,
      draws: 0,
      black: 0,
      opening: null,
      games: [],
      moves: [],
    } as never,
    explorerLoading: false,
    explorerError: null,
    databaseSource: "masters",
    activity: "boards",
  });
  await act(async () => {
    render(<GamesPanel />);
  });
  assert.ok(screen.getByText("No games for this position."));
  fireEvent.click(screen.getByRole("button", { name: "Import games" }));
  assert.equal(useStudioStore.getState().activity, "mygames");
});

test("v4 loads the next page with the same position and filters and appends the rows", async (t) => {
  const fen = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1";
  const { settings } = useStudioStore.getState();
  t.after(() => useStudioStore.setState({ settings }));
  useStudioStore.setState({
    settings: { ...settings, xdExplorerFilters: { ...settings.xdExplorerFilters, minRating: 2500 } },
    explorer: {
      source: "xadrez-digital", fen, total: 0, index: true, xdRelease: XD_DATABASE_VERSION, nextCursor: "20-42",
      opening: null, moves: [], white: 0, draws: 0, black: 0,
      games: [{
        id: "42", winner: "white", whiteName: "First White", blackName: "First Black",
        whiteRating: 2600, blackRating: 2600, year: 2025, month: null, event: null, eco: null, opening: null,
      }],
    },
    databaseSource: "xadrez-digital",
    explorerError: null,
    explorerGamesLoading: false,
  });
  t.mock.method(globalThis, "fetch", async (input: string) => {
    const url = new URL(input, "https://app.test");
    assert.equal(url.searchParams.get("fen"), fen);
    assert.equal(url.searchParams.get("cursor"), "20-42");
    assert.equal(url.searchParams.get("minRating"), "2500");
    assert.equal(url.searchParams.has("line"), false);
    return Response.json({
      index: true, nextCursor: null,
      games: [{ id: 43, result: "1-0", white: "Next White", black: "Next Black", date: null }],
    });
  });
  render(<GamesPanel />);
  assert.ok(screen.getByRole("button", { name: /First White.*First Black/ }));
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Load more" })));
  assert.ok(screen.getByRole("button", { name: /First White.*First Black/ }));
  assert.ok(screen.getByRole("button", { name: /Next White.*Next Black/ }));
  assert.equal(screen.queryByRole("button", { name: "Load more" }), null);
});
