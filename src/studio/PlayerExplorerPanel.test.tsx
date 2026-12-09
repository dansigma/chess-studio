import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { DEFAULT_SETTINGS } from "@/src/store/slices/settings";
import { useStudioStore } from "@/src/store/studio-store";
import type { PlayerHit } from "@/src/lib/player-types";
import { resetXdPlayerGamesCacheForTests } from "@/src/lib/xd-database/players";
import { setupDom, teardownDom } from "../test-utils/dom";
import { ComparisonPlayerPanel } from "./PlayerExplorerPanel";
import type { PlayerPanelParams } from "./player-panel-params";

before(() => setupDom());
after(() => teardownDom());

function player(username: string): PlayerHit {
  return { id: `lichess:${username}`, source: "lichess", username, displayName: username, subtitle: "Lichess" };
}

function ndjson(games: object[]) {
  return new Response(games.map((game) => JSON.stringify(game)).join("\n"));
}

test("the comparison tree shows its position count and moves without game rows", async (t) => {
  useStudioStore.setState({ settings: { ...DEFAULT_SETTINGS, locale: "en" } });
  t.mock.method(globalThis, "fetch", async () => ndjson([
    { id: "g1", moves: "e4 e5", winner: "white", players: { white: { user: { name: "Pat" } }, black: { user: { name: "Opp one" } } } },
  ]));
  t.after(cleanup);
  const view = render(<ComparisonPlayerPanel panelId="player:a" params={{ player: player("Pat") }} />);
  await view.findByText("1 game · 1 in this position");
  assert.ok(view.getByRole("button", { name: /^e4/ }));
  assert.equal(view.queryByText("Opp one"), null);
  assert.equal(view.queryByText("Games in this position"), null);
});

test("SIG-1455: a locked comparison panel keeps its position while the board moves", async (t) => {
  const initial = useStudioStore.getState();
  useStudioStore.setState({ settings: { ...DEFAULT_SETTINGS, locale: "en" } });
  t.mock.method(globalThis, "fetch", async () => ndjson([
    { id: "g1", moves: "e4 e5", winner: "white", players: { white: { user: { name: "Pat" } }, black: { user: { name: "Opp one" } } } },
  ]));
  const params: PlayerPanelParams = { player: player("Pat"), color: "all", result: "all" };
  const view = render(<ComparisonPlayerPanel panelId="player:a" params={params} />);
  t.after(() => {
    cleanup();
    useStudioStore.setState({ boards: initial.boards });
  });
  await view.findByText("1 game · 1 in this position");
  fireEvent.click(view.getByRole("button", { name: "Lock position" }));
  assert.ok(view.getByRole("button", { name: "Locked at the starting position — click to unlock" }));
  act(() => assert.equal(useStudioStore.getState().makeUciMove("e2", "e4"), true));
  await view.findByText("1 game · 1 in this position");
  assert.ok(view.getByRole("button", { name: /^e4/ }));
  fireEvent.click(view.getByRole("button", { name: /Locked at/ }));
  // The player's own moves only: after 1.e4 the unlocked panel has no row.
  assert.equal(view.queryByRole("button", { name: /^e4/ }), null);
});

test("a Base Xadrez Digital panel loads additional pages of lines and shows the full total", async (t) => {
  resetXdPlayerGamesCacheForTests();
  useStudioStore.setState({ settings: { ...DEFAULT_SETTINGS, locale: "pt-br" } });
  const urls: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: string) => {
    urls.push(input);
    const offset = Number(new URL(input, "http://localhost").searchParams.get("offset"));
    return Response.json({
      total: 201,
      games: Array.from({ length: Math.min(200, 201 - offset) }, (_, i) => ({
        id: offset + i, white: offset + i === 0 ? "Lima, Lucas" : "Outro", black: "Rival", whiteElo: 2500, blackElo: 2400,
        result: "1-0", date: "2024.05.06", event: "Open", eco: "B00", moves: "e4 e5", color: "white", playerResult: "win",
      })),
    });
  });
  t.after(() => {
    useStudioStore.setState({ settings: DEFAULT_SETTINGS });
    cleanup();
  });
  const xd: PlayerHit = {
    id: "xadrez-digital:3-7", source: "xadrez-digital", username: "3-7", displayName: "Lima, Lucas", subtitle: "Base Xadrez Digital",
  };
  const view = render(<ComparisonPlayerPanel panelId="player:xd" params={{ player: xd, color: "all", result: "all" }} />);
  await view.findByText("201 partidas · 201 nesta posição");
  assert.deepEqual(urls, [
    "/api/xd-database/players/3-7/lines?offset=0&full=1",
    "/api/xd-database/players/3-7/lines?offset=200&full=1",
  ]);
  assert.equal(view.queryByText("Lima, Lucas"), null);
  assert.ok(view.getAllByText("e4").length > 0);
});
