import assert from "node:assert/strict";
import test from "node:test";
import { Chess } from "chess.js";
import { bookKey } from "@/src/chess/opening-book";
import type { CountsBook, CountsPosition } from "@/src/chess/opening-book-counts-format";
import type { PlayerGame } from "@/src/lib/player-types";
import { preparationDepth } from "./preparation-depth";

function game(moves: string, overrides: Partial<PlayerGame> = {}): PlayerGame {
  return {
    id: moves,
    winner: null,
    whiteName: "White",
    blackName: "Black",
    whiteRating: null,
    blackRating: null,
    year: null,
    month: null,
    event: null,
    eco: null,
    opening: null,
    color: "white",
    playedAt: null,
    playerResult: null,
    moves,
    ...overrides,
  };
}

function fixtureBook(entries: [prefix: string, move: string, games?: number][], maxPly = 40): CountsBook {
  const positions = new Map<bigint, CountsPosition>();
  for (const [prefix, san, games = 100] of entries) {
    const board = new Chess();
    for (const move of prefix.split(" ").filter(Boolean)) {
      board.move(move);
    }
    const key = bookKey(board.fen());
    const position = positions.get(key) ?? { moves: [], total: 100 };
    position.moves.push({ uci: board.move(san).lan, games });
    positions.set(key, position);
  }
  return { maxPly, keyCount: positions.size, entryCount: entries.length, positionFor: (key) => positions.get(key) ?? null };
}

test("counts the first player departure, including missing positions and moves under 5%", () => {
  const book = fixtureBook([["", "e4", 5], ["e4 e5", "Nf3", 4], ["e4 e5", "Nc3", 5]]);
  assert.equal(preparationDepth([game("e4 e5 Nf3")], book, "white")?.theoryMove, 2);
  assert.equal(preparationDepth([game("e4 e5 Nc3 Nc6 Bb5")], book, "white")?.theoryMove, 3);
  assert.equal(preparationDepth([game("e4 e5 Nf3")], book, "black")?.theoryMove, 1);
  assert.equal(preparationDepth([game("e4 e5 Nc3")], book, "white"), null);
  assert.equal(preparationDepth([game("e4 e5 Nf3")], fixtureBook([["", "e4"]], 1), "white"), null);
});

test("transposed positions share the same book continuation", () => {
  const book = fixtureBook([
    ["", "Nf3", 50], ["", "g3", 50], ["Nf3 d5", "g3"], ["g3 Nf6", "Nf3"],
    ["Nf3 d5 g3 Nf6", "Bg2"],
  ]);
  for (const moves of ["Nf3 d5 g3 Nf6 Bg2 e6 O-O", "g3 Nf6 Nf3 d5 Bg2 e6 O-O"]) {
    assert.equal(preparationDepth([game(moves)], book, "white")?.theoryMove, 4);
  }
});

test("consistency uses the modal player moves through the median exit, over the whole group", () => {
  const book = fixtureBook([["", "e4"]]);
  const games = [
    game("e4 e5 Nf3"), game("e4 e5 Nf3"), game("e4 e5 Nf3"),
    game("e4 c5 Nc3"), game("e4"),
  ];
  assert.deepEqual(preparationDepth(games, book, "white"), {
    theoryMove: 2, consistencyPct: 60, firstLongThinkMove: null,
  });
  assert.equal(preparationDepth([...games, game("d4")], book, "white")?.theoryMove, 2);
});

test("clock signal needs five timed rapid or classical games and counts the player's moves with increment", () => {
  const book = fixtureBook([]);
  function timed(firstLongThink: 2 | 3, timeClass = "rapid") {
    const clocks = firstLongThink === 2 ? ["0:09:24", "0:09:24"] : ["0:09:55", "0:09:27"];
    return game("e4 e5 Nf3 Nc6 Bb5 a6", {
      timeClass,
      pgn: `[TimeControl "600+2"]\n\n1. e4 {[%clk 0:09:52]} e5 {[%clk 0:09:00]} 2. Nf3 {[%clk ${clocks[0]}]} Nc6 {[%clk 0:08:55]} 3. Bb5 {[%clk ${clocks[1]}]} a6 *`,
    });
  }
  const games = [timed(2), timed(2), timed(3), timed(3, "classical")];
  const excluded = [timed(2, "blitz"), game("e4 e5", { timeClass: "rapid", pgn: '1. e4 {[%clk 0:09:00]} e5 *' })];
  assert.equal(preparationDepth([...games, ...excluded], book, "white")?.firstLongThinkMove, null);
  assert.equal(preparationDepth([...games, timed(3)], book, "white")?.firstLongThinkMove, 3);
  assert.equal(preparationDepth([...games, timed(3)], book, "black")?.firstLongThinkMove, 1);
  assert.equal(preparationDepth([...games, timed(3)], null, "white"), null);
});
