// SIG-1347: the player-games panel's "Prepare against" shortcut now opens the
// player's dossier in the Library instead of the retired Opponent prep panel.
import { after, afterEach, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { setupDom, teardownDom } from "../test-utils/dom.ts";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { PlayerHit } from "@/src/lib/player-types";
import { PlayerGamesPanel } from "./PlayerGamesPanel";
import { useDossierStore } from "./library/dossier/dossier-store";
import { useLibraryStore } from "./library/library-store";
import { useStudioStore } from "@/src/store/studio-store";
import { DEFAULT_SETTINGS } from "@/src/store/slices/settings.ts";
import { DEFAULT_LIBRARY_FILTERS } from "@/src/lib/library/types.ts";

const PLAYER: PlayerHit = {
  id: "lichess:magnus",
  source: "lichess",
  username: "magnus",
  displayName: "Magnus",
  subtitle: "Lichess",
};

const realFetch = globalThis.fetch;

before(() => setupDom());
after(() => teardownDom());
beforeEach(() => {
  // The panel fetches the player's games on mount; this test only needs the
  // shortcut, so keep it pending until unmount aborts the request.
  globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
    })) as typeof fetch;
  useStudioStore.setState({
    workspaceView: "studio",
    settings: { ...DEFAULT_SETTINGS, locale: "en" },
    playerProfile: PLAYER,
    playerColorFilter: "all",
    playerResultFilter: "all",
    playerGames: [],
    playerGamesLoading: false,
    playerGamesNotice: null,
  });
  useLibraryStore.setState({ mode: "games", filters: DEFAULT_LIBRARY_FILTERS, selectedKey: null });
  useDossierStore.getState().closePlayer();
});
afterEach(() => {
  cleanup();
  globalThis.fetch = realFetch;
});

test("Prepare against selects the player and switches to the Library's Players mode", () => {
  render(<PlayerGamesPanel />);

  fireEvent.click(screen.getByRole("button", { name: "Prepare against" }));

  assert.equal(useStudioStore.getState().workspaceView, "library");
  assert.equal(useLibraryStore.getState().mode, "players");
  assert.equal(useDossierStore.getState().player?.id, PLAYER.id);
});

test("the Studio games panel streams the full Chess.com history and shows the total at an unrelated position", async () => {
  useStudioStore.setState({ playerProfile: { ...PLAYER, id: "chesscom:magnus", source: "chesscom" } });
  act(() => {
    useStudioStore.getState().openListedGame({ title: "Current board", moves: "d4", openInNewBoard: true });
    useStudioStore.getState().goPath([0]);
  });

  const base = "https://api.chess.com/pub/player/magnus/games";
  let finishOlderMonth!: (response: Response) => void;
  const olderMonth = new Promise<Response>((resolve) => { finishOlderMonth = resolve; });
  function archive(start: number, length: number) {
    return Response.json({
      games: Array.from({ length }, (_, index) => ({
        url: `https://www.chess.com/game/live/${start + index}`, time_class: "bullet",
        white: { username: "magnus", rating: 2800, result: "win" },
        black: { username: "opponent", rating: 2750, result: "checkmated" },
        pgn: "1. e4 e5 1-0",
      })),
    });
  }
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url === `${base}/archives`) return Response.json({ archives: [`${base}/2015/01`, `${base}/2026/01`] });
    if (url === `${base}/2026/01`) return archive(1, 150);
    if (url === `${base}/2015/01`) return olderMonth;
    throw new Error(`Unexpected request ${url}`);
  };

  render(<PlayerGamesPanel />);
  assert.ok(await screen.findByText("150 games · 0 in this position"));
  assert.ok(screen.getByText("Loading games… 150"));
  await act(async () => finishOlderMonth(archive(151, 1107)));
  assert.ok(await screen.findByText("1,257 games · 0 in this position"));
  assert.equal(screen.queryByText("opponent"), null);
  assert.equal(screen.queryByText(/recent Chess.com games/), null);
  act(() => useStudioStore.getState().goPath([]));
  assert.ok(await screen.findByText("1,257 games · 1,257 in this position", {}, { timeout: 15_000 }));
});

test("the games tab shows only games at the board position that match both player filters", async () => {
  const player = { ...PLAYER, id: "lichess:position-test", username: "position-test" };
  const games = [
    { id: "1", moves: "e4 e5", winner: "white", color: "white", opponent: "White win" },
    { id: "2", moves: "e4 c5", winner: "black", color: "white", opponent: "White loss" },
    { id: "3", moves: "e4 e6", winner: "black", color: "black", opponent: "Black win" },
    { id: "4", moves: "d4 d5", winner: "white", color: "white", opponent: "Other position" },
  ];
  globalThis.fetch = async () => new Response(games.map(({ color, opponent, ...game }) => {
    const own = { user: { name: player.username }, rating: 2500 };
    const other = { user: { name: opponent }, rating: 2400 };
    return JSON.stringify({
      ...game, speed: "blitz", createdAt: Date.UTC(2025, 5, 1),
      players: color === "white" ? { white: own, black: other } : { white: other, black: own },
    });
  }).join("\n"));
  act(() => {
    useStudioStore.getState().openListedGame({ title: "Test board", moves: "e4", openInNewBoard: true });
    useStudioStore.getState().goPath([0]);
  });
  const panelId = "player-games:position-test";
  const view = render(<PlayerGamesPanel panelId={panelId} params={{ player }} />);
  await screen.findByText("4 games · 3 in this position", {}, { timeout: 5_000 });
  assert.ok(screen.getByText("White loss"));
  assert.ok(screen.getByText("Black win"));
  assert.equal(screen.queryByText("Other position"), null);

  view.rerender(<PlayerGamesPanel panelId={panelId} params={{ player, color: "white", result: "win" }} />);
  assert.ok(screen.getByText("4 games · 1 in this position"));
  assert.ok(screen.getByText("White win"));
  assert.equal(screen.queryByText("White loss"), null);
  assert.equal(screen.queryByText("Black win"), null);
  act(() => useStudioStore.getState().goPath([]));
  assert.ok(screen.getByText("Other position"));
});

test("studio PlayerGameRows renders White/Black Elo as separate right-aligned tabular-nums columns", async () => {
  const player = { ...PLAYER, id: "lichess:elo-cols", username: "elo-cols" };
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        id: "g1",
        moves: "e4 e5",
        winner: "white",
        speed: "blitz",
        createdAt: Date.UTC(2025, 5, 1),
        players: {
          white: { user: { name: "WhiteWinner" }, rating: 2610 },
          black: { user: { name: "BlackLoser" }, rating: 2540 },
        },
      }),
    );

  render(<PlayerGamesPanel panelId="player-games:elo-cols" params={{ player }} />);
  await screen.findByText("WhiteWinner");

  assert.ok(screen.getByText("W Elo"));
  assert.ok(screen.getByText("B Elo"));
  const whiteElo = screen.getByText("2610");
  const blackElo = screen.getByText("2540");
  assert.match(whiteElo.className, /\btext-right\b/);
  assert.match(whiteElo.className, /\btabular-nums\b/);
  assert.match(blackElo.className, /\btext-right\b/);
  assert.match(blackElo.className, /\btabular-nums\b/);
  assert.match(screen.getByTitle("WhiteWinner").className, /\bfont-semibold\b/);
});
