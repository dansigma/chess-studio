import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { importPgn } from "@/src/chess/pgn";
import { fenKey, getFenAt } from "@/src/chess/tree";
import { useStudioStore } from "@/src/store/studio-store";
import { setupDom, teardownDom } from "../test-utils/dom";
import { NotationModelGames } from "./NotationModelGames";

before(() => setupDom());
after(() => teardownDom());
afterEach(cleanup);

test("an empty weapon list reports that Base Xadrez Digital has no model games", () => {
  const view = render(<NotationModelGames games={[]} fen="" locale="pt-br" />);
  assert.ok(view.getByText("Sem partidas-modelo na Base Xadrez Digital"));
  assert.equal(view.queryByRole("button"), null);
});

test("Abrir partida opens the actual game on a new board at the transposed weapon position", async t => {
  const pgn = "1. g3 d5 2. Nf3 Nf6 3. Bg2 *";
  const fen = getFenAt(importPgn("1. Nf3 d5 2. g3 *").tree, [0, 0, 0]);
  const state = useStudioStore.getState();
  t.after(() => useStudioStore.setState(state, true));
  t.mock.method(globalThis, "fetch", async (url: string) => {
    assert.equal(url, "/api/xd-database/game/42?release=3");
    return new Response(pgn, { headers: { "X-XD-Database-Version": "3" } });
  });

  const view = render(<NotationModelGames fen={fen} locale="pt-br" games={[{
    id: 42, white: "Álvaro", black: "Beatriz", whiteElo: 2510, blackElo: 2440, year: 2023, result: "0-1",
  }]} />);
  for (const text of ["Álvaro", "Beatriz", "2510", "2440", "2023 · 0-1"]) assert.ok(view.getByText(text));
  fireEvent.click(view.getByRole("button", { name: "Abrir partida" }));

  await waitFor(() => {
    const opened = useStudioStore.getState();
    assert.equal(opened.boards.length, state.boards.length + 1);
    assert.equal(opened.active().title, "Álvaro vs Beatriz");
    assert.deepEqual(opened.active().path, [0, 0, 0]);
    assert.equal(fenKey(opened.fen()), fenKey(fen));
  });
});
