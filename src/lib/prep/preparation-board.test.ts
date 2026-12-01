import assert from "node:assert/strict";
import { test } from "node:test";
import { Chess } from "chess.js";
import { exportPgn, importPgn } from "@/src/chess/pgn";
import type { ModelGame } from "@/src/chess/model-games";
import { printTokens } from "@/src/chess/print-sheet";
import { buildPreparationBoard, parsePreparationHeader, PREPARATION_NODE_BUDGET, updatePreparationHeader, type PreparationInput } from "./preparation-board";
import type { WeaponEvaluation, WeaponResult } from "./weapon-search";

const board = new Chess();
board.move("e4");
board.move("e5");
const weapon: WeaponResult = {
  opening: "italiana", ply: 3, fen: board.fen(), move: "f1c4", mainMove: "g1f3",
  label: "dentro da variante", line: ["f1c4"],
  soundScore: 0.4745, mainSoundScore: 0.56, expectedScore: 0.62, mainExpectedScore: 0.57,
  gain: 0.05, newMoves: 3, gainPerNewMove: 0.05 / 3, hardOnlyMoves: 1, findAllChance: 0.45,
  opponentErrorChance: 0.08, outOfPreparation: true, familiarFromOtherSide: false,
};
const input: PreparationInput = {
  search: {
    lines: [{ opening: "italiana", moves: ["e4", "e5", "Nf3", "Nc6", "Bc4"] }],
    opponent: { rating: 2250, history: new Map() }, userColor: "white", userRating: 2200,
    goal: "win", soundMargin: 0.02, maxNewMoves: 6,
  },
  weapons: [weapon, { ...weapon, move: "d2d4", line: ["d2d4"] }],
  title: "Preparação: Ana — Italiana", player: "Ana", sources: ["Lichess", "Chess.com"], gameCount: 45,
  date: "2026-11-30",
};

const modelGame: ModelGame = {
  id: 42, xdRelease: 4, white: "Álvaro", black: "O'Brien", whiteElo: 2580, blackElo: 2550, year: 2024, result: "1-0",
};

test("builds the ranked weapons with likely replies, plans, metadata and exportable annotations", async () => {
  const tree = await buildPreparationBoard(input, {
    versions: ["tabela-v1", "oponente-v1"], signal: new AbortController().signal,
    lookupModelGames: async (fen, color) => {
      assert.equal(color, "white");
      assert.ok(input.weapons.some(weapon => new Chess(weapon.fen).move(weapon.move).after === fen));
      return fen === new Chess(weapon.fen).move(weapon.move).after ? [modelGame] : [];
    },
    evaluate: async ({ fen }): Promise<WeaponEvaluation | null> => {
      const position = new Chess(fen);
      if (fen === new Chess().move("e4").after) return { stockfish: [], maia: [["e7e5", 1]] };
      if (fen.split(" ")[5] === "2") {
        return {
          maia: [["g8f6", 0.45], ["d7d6", 0.30], ["b8c6", 0.15], ["a7a6", 0.10]],
          stockfish: [
            { uci: "b8c6", wdl: [640, 0, 360] },
            { uci: "g8f6", wdl: [540, 0, 460] },
            { uci: "d7d6", wdl: [440, 0, 560] },
            { uci: "a7a6", wdl: [400, 0, 600] },
          ],
        };
      }
      if (position.turn() === "w") return { maia: [], stockfish: [{ uci: "g1f3", wdl: [600, 200, 200] }] };
      return null;
    },
  });
  const e5 = tree.children[0].children[0];
  assert.equal(tree.children[0].san, "e4");
  assert.equal(e5.san, "e5");
  assert.equal(e5.probability, 1);
  assert.deepEqual(e5.children.map(move => move.san), ["Bc4", "d4"]);
  for (const move of e5.children) {
    assert.match(move.comment!, /Partidas: 0.*Frequência no livro: —.*Avaliação \(E\) da surpresa vs\. linha principal: 47,4% vs. 56,0%.*Ganho esperado: \+5 p.p.*Lances para aprender: 3/);
    assert.deepEqual(move.children.map(reply => reply.san), ["Nf6", "d6", "Nc6"]);
    assert.deepEqual(move.children.map(reply => reply.probability), [0.45, 0.30, 0.15]);
    assert.deepEqual(move.children.map(reply => reply.nags), [[2], [4], [1, 7]]);
    assert.match(move.children[2].comment!, /Melhor defesa dele.*Ele precisa achar Nc6/);
    for (const reply of move.children) {
      assert.deepEqual(reply.children.map(answer => answer.san), ["Nf3"]);
      assert.match(reply.children[0].comment!, /Avaliação \(E\): 70%.*Pontuação esperada: 65%/);
    }
  }
  assert.match(tree.startComment!, /Ana.*Lichess, Chess.com.*45.*2026-11-30.*Jogar para ganhar.*2%.*6.*tabela-v1, oponente-v1/);
  const parsed = parsePreparationHeader(tree.startComment);
  assert.deepEqual(parsed, {
    player: "Ana",
    sources: ["Lichess", "Chess.com"],
    gameCount: 45,
    date: "2026-11-30",
    goal: "win",
    soundMargin: 0.02,
    maxNewMoves: 6,
    avoidOpening: false,
    versions: ["tabela-v1", "oponente-v1"],
  });
  const updated = updatePreparationHeader(tree.startComment, { gameCount: 48, updatedDate: "2026-12-03" });
  const parsedUpdated = parsePreparationHeader(updated);
  assert.equal(parsedUpdated?.gameCount, 48);
  assert.equal(parsedUpdated?.date, "2026-11-30");
  assert.equal(parsedUpdated?.updatedDate, "2026-12-03");
  const pgn = exportPgn(tree, { Event: input.title });
  assert.match(pgn, /\$2 \{\[%prob 0\.45\]/);
  assert.match(pgn, /\$1 \$7/);
  assert.match(pgn, /\[%xdgames 42 /);
  assert.match(pgn, /Partidas-modelo \(Base Xadrez Digital\): Álvaro – O'Brien \(2024, 1-0\)/);
  const reopened = importPgn(pgn).tree;
  const [deviation, emptyDeviation] = reopened.children[0].children[0].children;
  assert.deepEqual(deviation.modelGames, [modelGame]);
  assert.deepEqual(emptyDeviation.modelGames, []);
  assert.doesNotMatch(deviation.comment!, /%xdgames|Partidas-modelo/);
  const reply = deviation.children[0];
  assert.equal(reply.probability, 0.45);
  assert.doesNotMatch(reply.comment!, /%prob/);
  assert.equal(exportPgn(reopened, { Event: input.title }), pgn);
  const printed = printTokens(reopened, [], "english").map(token => token.text).join(" ");
  assert.match(printed, /Nf6\?.*d6\?\?.*Nc6!.*□.*Melhor defesa dele/);
  assert.doesNotMatch(printed, /%prob|%xdgames/);
});

test("keeps the recommended weapon on the main line when another weapon branches earlier", async () => {
  const afterNc6 = new Chess(weapon.fen);
  afterNc6.move("Nf3");
  afterNc6.move("Nc6");
  const later = { ...weapon, ply: 5, fen: afterNc6.fen(), move: "f1b5" };
  const tree = await buildPreparationBoard({ ...input, weapons: [later, weapon] }, {
    versions: [], signal: new AbortController().signal,
    evaluate: async () => null,
  });
  const point = tree.children[0].children[0];
  assert.deepEqual(point.children.map(node => node.san), ["Nf3", "Bc4"]);
  assert.equal(point.children[0].children[0].children[0].san, "Bb5");
});

test("bounds generated nodes and finishes low-probability branches after a single user reply", async () => {
  const tree = await buildPreparationBoard(input, {
    versions: [], signal: new AbortController().signal,
    evaluate: async ({ fen }) => {
      const legal = new Chess(fen).moves({ verbose: true });
      return { maia: [], stockfish: legal.slice(0, 5).map(move => ({ uci: move.lan, wdl: [200, 600, 200] })) };
    },
  });
  const nodes = [...tree.children[0].children[0].children];
  for (const node of nodes) {
    assert.ok(node.comment || node.children.length);
    if (node.fen.split(" ")[1] === "w" && node.probability !== undefined) assert.ok(node.children.length <= 1);
    nodes.push(...node.children);
  }
  assert.ok(nodes.length + 2 <= PREPARATION_NODE_BUDGET);
});
