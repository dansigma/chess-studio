import assert from "node:assert/strict";
import test from "node:test";
import { Chess } from "chess.js";
import type { PlayerGame } from "@/src/lib/player-types";
import {
  buildOpponentTree,
  formatCommonPositionsText,
  formatOpponentTreeText,
  parsePgnToPlayerGames,
  resolveStartPosition,
  suggestCommonPositions,
} from "./opponent-tree";

const NOW = Date.UTC(2026, 0, 1);
const DAY = 86_400_000;

function makeGame(id: string, moves: string, extra: Partial<PlayerGame> = {}): PlayerGame {
  return {
    id,
    moves,
    color: "black",
    playedAt: NOW,
    year: null,
    month: null,
    winner: null,
    whiteName: "White",
    blackName: "Black",
    whiteRating: null,
    blackRating: null,
    event: null,
    eco: null,
    opening: null,
    playerResult: null,
    ...extra,
  };
}

function close(actual: number | undefined, expected: number, eps = 1e-9): void {
  assert.ok(actual !== undefined && Math.abs(actual - expected) < eps, `${actual} ≈ ${expected}`);
}

test("resolveStartPosition accepts FEN, numbered moves, plain moves, and empty string", () => {
  const fromMoves = resolveStartPosition("1. e4 c5 2. Nf3 d6");
  const fromPlain = resolveStartPosition("e4 c5 Nf3 d6");
  const fromFen = resolveStartPosition(fromMoves.fen);

  assert.equal(fromMoves.keyHex, fromPlain.keyHex);
  assert.equal(fromMoves.keyHex, fromFen.keyHex);
  assert.equal(fromMoves.turn, "w");

  const initial = resolveStartPosition("");
  assert.equal(initial.turn, "w");

  assert.throws(() => resolveStartPosition("1. e4 e5 2. Ke2 invalidmove"));
});

test("colour handling: HIS nodes have stats & POV results; OUR nodes have faced moves; most-played first", () => {
  const games: PlayerGame[] = [
    makeGame("1", "e4 c5 Nf3 d6 d4", { winner: "black", source: "lichess", timeClass: "blitz" }),
    makeGame("2", "e4 c5 Nf3 d6 d4", { winner: "white", source: "chesscom", timeClass: "rapid" }),
    makeGame("3", "e4 c5 Nf3 Nc6 Bb5", { winner: "draw", source: "xadrez-digital", timeClass: "classical" }),
    makeGame("4", "e4 e5 Nf3 Nc6", { winner: "black", source: "lichess", timeClass: "blitz" }),
    // Wrong colour game must be ignored when building black's tree.
    makeGame("5", "e4 e5", { color: "white", winner: "white" }),
  ];

  const tree = buildOpponentTree(games, { color: "black", start: "1. e4", now: NOW });
  assert.equal(tree.totalGames, 4);
  assert.equal(tree.matchedGames, 4);

  // Root is after 1. e4 -> Black's turn (HIS node)
  const root = tree.nodes[tree.rootKey];
  assert.equal(root.isOpponentTurn, true);
  assert.equal(root.games, 4);
  assert.equal(root.moves.length, 2);
  assert.equal(root.moves[0].san, "c5");
  assert.equal(root.moves[0].count, 3);
  assert.deepEqual(root.moves[0].results, { wins: 1, draws: 1, losses: 1, unknown: 0 });
  assert.deepEqual(root.moves[0].sources, { lichess: 1, chesscom: 1, xd: 1 });
  assert.deepEqual(root.moves[0].timeControls, { blitz: 1, rapid: 1, classical: 1 });
  assert.equal(root.moves[1].san, "e5");
  assert.equal(root.moves[1].count, 1);
  assert.deepEqual(root.moves[1].results, { wins: 1, draws: 0, losses: 0, unknown: 0 });

  // After 1... c5 -> White's turn (OUR node): only faced moves + counts/labels, no HIS stats
  const afterC5 = tree.nodes[root.moves[0].toKey];
  assert.equal(afterC5.isOpponentTurn, false);
  assert.equal(afterC5.games, 3);
  assert.equal(afterC5.moves[0].san, "Nf3");
  assert.equal(afterC5.moves[0].count, 3);
  assert.equal(afterC5.moves[0].recencyWeight, undefined);
  assert.equal(afterC5.moves[0].effectiveN, undefined);
  assert.equal(afterC5.moves[0].results, undefined);
  assert.equal(afterC5.moves[0].lastPlayedAt, undefined);

  // After 2. Nf3 -> Black's turn (HIS node): d6 (2) before Nc6 (1)
  const afterNf3 = tree.nodes[afterC5.moves[0].toKey];
  assert.equal(afterNf3.isOpponentTurn, true);
  assert.deepEqual(afterNf3.moves.map((m) => [m.san, m.count]), [["d6", 2], ["Nc6", 1]]);
});

test("transpositions merge both into the start position and within the tree", () => {
  // Two move orders reaching 1. d4 Nf6 2. c4 e6, then two move orders after start reaching 3. Nf3 d5 4. Nc3
  const games: PlayerGame[] = [
    makeGame("1", "d4 Nf6 c4 e6 Nf3 d5 Nc3 Be7", { playedAt: NOW - 10 * DAY, winner: "black" }),
    makeGame("2", "c4 e6 d4 Nf6 Nc3 d5 Nf3 Bb4", { playedAt: NOW, winner: "draw" }),
  ];

  const tree = buildOpponentTree(games, { color: "black", start: "1. d4 Nf6 2. c4 e6", now: NOW });
  assert.equal(tree.matchedGames, 2);

  const root = tree.nodes[tree.rootKey];
  // White plays 3. Nf3 (game 1) and 3. Nc3 (game 2)
  assert.equal(root.moves.length, 2);
  const nf3 = root.moves.find((m) => m.san === "Nf3")!;
  const nc3 = root.moves.find((m) => m.san === "Nc3")!;

  const afterNf3D5 = tree.nodes[nf3.toKey].moves[0].toKey;
  const afterNc3D5 = tree.nodes[nc3.toKey].moves[0].toKey;
  const afterNf3D5Nc3 = tree.nodes[afterNf3D5].moves[0].toKey;
  const afterNc3D5Nf3 = tree.nodes[afterNc3D5].moves[0].toKey;

  // Both transpositions reach the exact same node!
  assert.equal(afterNf3D5Nc3, afterNc3D5Nf3);
  const merged = tree.nodes[afterNf3D5Nc3];
  assert.equal(merged.games, 2);
  // Both have count=1; Bb4 is more recent so higher recencyWeight comes first.
  assert.deepEqual(merged.moves.map((m) => m.san), ["Bb4", "Be7"]);
});

test("recency weights follow 18-month half-life and Kish effectiveN, skipping future games", () => {
  const halfLifeDays = Math.round(18 * 365.2425 / 12);
  const games: PlayerGame[] = [
    makeGame("recent", "e4 c5", { playedAt: NOW, winner: "black" }),
    makeGame("half", "e4 c5", { playedAt: NOW - halfLifeDays * DAY, winner: "draw" }),
    makeGame("undated", "e4 c5", { playedAt: null, winner: "white" }),
    makeGame("future", "e4 e5", { playedAt: NOW + DAY, winner: "black" }),
  ];

  const tree = buildOpponentTree(games, { color: "black", start: "1. e4", now: NOW });
  assert.equal(tree.totalGames, 3);
  const root = tree.nodes[tree.rootKey];
  assert.equal(root.moves.length, 1);

  const c5 = root.moves[0];
  assert.equal(c5.count, 3);
  assert.equal(c5.lastPlayedAt, NOW);
  assert.deepEqual(c5.results, { wins: 1, draws: 1, losses: 1, unknown: 0 });

  const w1 = 1;
  const w2 = 0.5 ** (halfLifeDays * DAY / ((365.2425 / 12) * DAY * 18));
  const expectedSum = w1 + w2;
  const expectedEff = (expectedSum * expectedSum) / (w1 * w1 + w2 * w2);
  close(c5.recencyWeight, expectedSum, 1e-6);
  close(c5.effectiveN, expectedEff, 1e-6);
});

test("ply cap counts 40 plies AFTER the start position", () => {
  const chess = new Chess();
  const prefix = ["d4", "Nf6", "c4", "e6", "Nf3", "d5"]; // 6 plies to reach start
  for (const san of prefix) chess.move(san);

  // Build 44 legal non-repeating plies after start
  const suffix: string[] = [];
  const seenFens = new Set<string>([chess.fen().split(" ").slice(0, 4).join(" ")]);
  for (let i = 0; i < 44; i += 1) {
    const legal = chess.moves();
    let chosen: string | undefined;
    for (const candidate of legal) {
      chess.move(candidate);
      const fk = chess.fen().split(" ").slice(0, 4).join(" ");
      if (!seenFens.has(fk)) {
        seenFens.add(fk);
        chosen = candidate;
        break;
      }
      chess.undo();
    }
    assert.ok(chosen, `Expected non-repeating legal move at ply ${i}`);
    suffix.push(chosen);
  }

  const tree = buildOpponentTree(
    [makeGame("long", [...prefix, ...suffix].join(" "))],
    { color: "black", start: prefix.join(" "), now: NOW },
  );

  assert.equal(tree.maxPly, 40);
  // Walk along the single line from rootKey and count plies recorded
  let cur = tree.nodes[tree.rootKey];
  let depth = 0;
  while (cur.moves.length > 0) {
    depth += 1;
    cur = tree.nodes[cur.moves[0].toKey];
  }
  assert.equal(depth, 40);
});

test("suggestCommonPositions orders repertoire positions by how often the opponent reaches them", () => {
  const repertoirePgn = `
[Event "My White Repertoire"]
[Result "*"]

1. e4 c5 (1... e5 2. Nf3 Nc6 3. Bb5) 2. Nf3 d6 3. d4 cxd4 4. Nxd4 *
`;
  const games: PlayerGame[] = [
    makeGame("1", "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6"),
    makeGame("2", "e4 c5 Nf3 d6 d4 cxd4 Nc3"),
    makeGame("3", "e4 c5 Nf3 Nc6 Bb5"),
    makeGame("4", "e4 e5 Nf3 Nc6 Bb5 a6"),
    makeGame("5", "d4 d5 c4"),
  ];

  const suggestions = suggestCommonPositions(games, repertoirePgn, {
    color: "black",
    now: NOW,
    includeRoot: false,
  });

  // 1. e4 reached 4 times; 1... c5 reached 3 times; 2. Nf3 (after c5) reached 3 times;
  // 2... d6 reached 2 times; 3. d4 reached 2 times; 3... cxd4 reached 2 times;
  // 1... e5, 2. Nf3 (after e5), 2... Nc6, 3. Bb5 reached 1 time; 4. Nxd4 reached 1 time.
  assert.ok(suggestions.length >= 6);
  assert.equal(suggestions[0].count, 4); // after 1. e4
  assert.equal(suggestions[1].count, 3); // after 1... c5
  assert.equal(suggestions[2].count, 3); // after 2. Nf3
  assert.ok(suggestions.every((s, idx) => idx === 0 || suggestions[idx - 1].count >= s.count));
});

test("malformed games are skipped without throwing", () => {
  const games: PlayerGame[] = [
    makeGame("bad-fen", "e4 e5", { pgn: '[FEN "not-a-valid-fen"]\n\n1. e4 e5 *' }),
    makeGame("empty", "", { pgn: '[Event "Empty"]\n\n*' }),
    makeGame("illegal-before-start", "Ke2 e4 c5", {}),
    makeGame("illegal-after-start", "e4 Ke7 e5", {}),
    makeGame("good", "e4 c5 Nf3", { winner: "black" }),
  ];

  const tree = buildOpponentTree(games, { color: "black", start: "1. e4", now: NOW });
  assert.equal(tree.matchedGames, 2);
  assert.equal(tree.nodes[tree.rootKey].moves.length, 1);
  assert.equal(tree.nodes[tree.rootKey].moves[0].san, "c5");
});

test("parsePgnToPlayerGames and text formatters work end-to-end", () => {
  const pgn = `
[Event "Rated Blitz game"]
[Site "https://lichess.org/abc12345"]
[UTCDate "2025.10.15"]
[White "User"]
[Black "Opponent"]
[Result "0-1"]
[TimeControl "180+2"]

1. e4 c5 2. Nf3 d6 0-1

[Event "Live Chess"]
[Site "Chess.com"]
[Date "2025.11.01"]
[White "Opponent"]
[Black "Other"]
[Result "1-0"]
[TimeControl "600"]

1. d4 d5 1-0
`;
  const games = parsePgnToPlayerGames(pgn, { playerName: "Opponent" });
  assert.equal(games.length, 2);
  assert.equal(games[0].color, "black");
  assert.equal(games[0].source, "lichess");
  assert.equal(games[0].timeClass, "blitz");
  assert.equal(games[0].playerResult, "win");

  const tree = buildOpponentTree(games, { color: "black", start: "1. e4", now: NOW });
  const text = formatOpponentTreeText(tree);
  assert.match(text, /Opponent \(black\)/);
  assert.match(text, /1\.\.\. c5/);
  assert.match(text, /src lichess:1 \| tc blitz:1/);

  const repText = formatCommonPositionsText(
    suggestCommonPositions(games, "1. e4 c5 2. Nf3 *", { color: "black", now: NOW }),
  );
  assert.match(repText, /Common positions/);
});

test("parsePgnToPlayerGames falls back to Date when UTCDate is unknown", () => {
  const pgn = '[White "Him"]\n[Black "Other"]\n[UTCDate "????.??.??"]\n[Date "2024.05.10"]\n[Result "1-0"]\n\n1. e4 e5 1-0\n';
  const [game] = parsePgnToPlayerGames(pgn, { playerName: "Him" });
  assert.equal(game.playedAt, Date.UTC(2024, 4, 10));
  const [zeroMonth] = parsePgnToPlayerGames(pgn.replace("2024.05.10", "2024.00.10"), { playerName: "Him" });
  assert.equal(zeroMonth.playedAt, null);
});
