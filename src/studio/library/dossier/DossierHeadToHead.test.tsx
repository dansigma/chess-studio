import { after, afterEach, before, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { setupDom, teardownDom } from "../../../test-utils/dom.ts";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { PlayerGame, PlayerHit } from "@/src/lib/player-types";
import type { XdPlayerSummary } from "@/src/lib/xd-database/players";
import type { DossierMyGamesState } from "./use-my-games-for-dossier";

let myGamesState: DossierMyGamesState & { retry: () => void } = {
  status: "ready",
  games: [],
  error: null,
  retry: () => {},
};

let xdSearchResults: XdPlayerSummary[] = [];

mock.module("./use-my-games-for-dossier", {
  namedExports: {
    useMyGamesForDossier: () => myGamesState,
  },
});

const realXdClient = await import("@/src/lib/xd-database/client");

mock.module("@/src/lib/xd-database/client", {
  namedExports: {
    ...realXdClient,
    searchXdPlayers: async () => xdSearchResults,
  },
});

const { DossierHeadToHead } = await import("./DossierHeadToHead.tsx");
const { useDossierStore } = await import("./dossier-store.ts");
const { useStudioStore } = await import("@/src/store/studio-store.ts");
const { DEFAULT_SETTINGS } = await import("@/src/store/slices/settings.ts");

const LICHESS_PLAYER: PlayerHit = {
  id: "lichess:magnus",
  source: "lichess",
  username: "magnus",
  displayName: "Magnus",
  subtitle: "2800 blitz",
};

const XD_PLAYER: PlayerHit = {
  id: "xadrez-digital:1",
  source: "xadrez-digital",
  username: "1",
  displayName: "Leitao, Rafael",
  subtitle: "Base Xadrez Digital",
};

function makeGame(id: string, overrides: Partial<PlayerGame> = {}): PlayerGame {
  return {
    id,
    source: "lichess",
    winner: "white",
    whiteName: "Me",
    whiteRating: 2100,
    blackName: "Magnus",
    blackRating: 2800,
    year: 2026,
    month: 10,
    event: null,
    eco: "C50",
    opening: "Italian Game",
    pgn: '[White "Me"]\n[Black "Magnus"]\n\n1. e4 e5 *',
    color: "white",
    playerResult: "win",
    playedAt: Date.UTC(2026, 9, 20),
    ...overrides,
  };
}

before(() => setupDom());
after(() => teardownDom());
beforeEach(() => {
  myGamesState = { status: "ready", games: [], error: null, retry: () => {} };
  xdSearchResults = [];
  useStudioStore.setState({
    settings: { ...DEFAULT_SETTINGS, locale: "pt-br", xdIdentity: null },
  });
  useDossierStore.getState().openPlayer(LICHESS_PLAYER);
});
afterEach(() => cleanup());

test("signed out shows the own-games sign-in hint", () => {
  myGamesState = { status: "signedOut", games: [], error: null, retry: () => {} };
  render(<DossierHeadToHead player={LICHESS_PLAYER} opponentGames={[]} gamesLoading={false} />);
  const signIn = screen.getByTestId("dossier-h2h-signin");
  assert.match(signIn.textContent ?? "", /Entre na sua conta/);
});

test("empty state renders one collapsed line when no games exist", () => {
  myGamesState = { status: "ready", games: [], error: null, retry: () => {} };
  render(<DossierHeadToHead player={LICHESS_PLAYER} opponentGames={[]} gamesLoading={false} />);
  const empty = screen.getByTestId("dossier-h2h-empty");
  assert.equal(empty.textContent, "Vocês ainda não se enfrentaram");
  assert.equal(screen.queryAllByTestId("dossier-h2h-row").length, 0);
});

test("renders score from user's side, games newest first, and opens preview on click", () => {
  const older = makeGame("g-old", {
    color: "black",
    whiteName: "Magnus",
    blackName: "Me",
    winner: "white",
    playerResult: "loss",
    playedAt: Date.UTC(2026, 1, 5),
  });
  const newer = makeGame("g-new", {
    color: "white",
    whiteName: "Me",
    blackName: "Magnus",
    winner: "white",
    playerResult: "win",
    playedAt: Date.UTC(2026, 8, 15),
  });
  myGamesState = { status: "ready", games: [older, newer], error: null, retry: () => {} };

  render(<DossierHeadToHead player={LICHESS_PLAYER} opponentGames={[]} gamesLoading={false} />);
  assert.equal(screen.getByTestId("dossier-h2h-score").textContent, "Você 1 · Empates 0 · Ele 1");

  const rows = screen.getAllByTestId("dossier-h2h-row");
  assert.equal(rows.length, 2);
  assert.match(rows[0].textContent ?? "", /2026-09-15/);
  assert.match(rows[1].textContent ?? "", /2026-02-05/);

  fireEvent.click(rows[0]);
  assert.equal(useDossierStore.getState().previewGame?.id, "g-new");
});

test("Base Xadrez Digital lets the user pick their XD identity, saves it, and lists matching games", async () => {
  xdSearchResults = [{ id: "42", name: "Silva, Danilo", count: 15, firstYear: 2022, lastYear: 2025 }];
  const xdGames: PlayerGame[] = [
    makeGame("xd-101", {
      source: "xadrez-digital",
      xdId: 101,
      whiteName: "Leitao, Rafael",
      blackName: "Silva, Danilo",
      color: "white",
      winner: "draw",
      playerResult: "draw",
      playedAt: Date.UTC(2025, 3, 10),
    }),
  ];

  useDossierStore.getState().openPlayer(XD_PLAYER);
  render(<DossierHeadToHead player={XD_PLAYER} opponentGames={xdGames} gamesLoading={false} />);

  assert.equal(screen.getByTestId("dossier-h2h-xd-prompt").textContent, "Quem é você na Base Xadrez Digital?");
  const input = screen.getByLabelText("Quem é você na Base Xadrez Digital?");
  fireEvent.change(input, { target: { value: "Silva" } });

  await waitFor(() => {
    assert.equal(screen.getAllByTestId("dossier-h2h-xd-option").length, 1);
  }, { timeout: 2000 });

  fireEvent.click(screen.getByTestId("dossier-h2h-xd-option"));

  assert.deepEqual(useStudioStore.getState().settings.xdIdentity, { id: "42", name: "Silva, Danilo" });
  assert.equal(screen.getByTestId("dossier-h2h-score").textContent, "Você 0 · Empates 1 · Ele 0");
  assert.equal(screen.getAllByTestId("dossier-h2h-row").length, 1);

  fireEvent.click(screen.getByTestId("dossier-h2h-xd-change"));
  assert.ok(screen.getByTestId("dossier-h2h-xd-prompt"));
});
