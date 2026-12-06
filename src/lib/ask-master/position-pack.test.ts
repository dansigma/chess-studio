import assert from "node:assert/strict";
import test from "node:test";
import { Chess } from "chess.js";
import { computePositionFacts, computeThreatsToMove } from "../../chess/facts/index";
import { START_FEN } from "../../chess/tree";
import type { ExplorerGameRow, ExplorerResponse } from "../explorer-types";
import { buildPositionPack, POSITION_PACK_BYTES } from "./position-pack";

const pinnedFen = "r1bqkbnr/ppp2ppp/2n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3";
const xdGame: ExplorerGameRow = {
  id: "95", whiteName: "José", blackName: "Marie", whiteRating: 2450, blackRating: 2380,
  year: 2019, month: 3, winner: "draw", event: "Open", eco: null, opening: null,
  pgn: "PGN should never be included",
};

function explorer(fen: string, source: "lichess" | "xadrez-digital"): ExplorerResponse {
  return {
    fen, source, opening: null, games: [], white: 4, draws: 2, black: 4,
    moves: new Chess(fen).moves({ verbose: true }).map((move, i) => ({
      uci: move.lan, san: move.lan, games: 10 * (i + 1), white: 4 * (i + 1),
      draws: 2 * (i + 1), black: 4 * (i + 1), averageRating: null,
    })),
  };
}

test("packs verified facts, White engine evaluations, SAN and source outcomes", () => {
  const facts = computePositionFacts(pinnedFen);
  const lichess = explorer(pinnedFen, "lichess");
  const pack = buildPositionPack({
    fen: pinnedFen, sanLine: ["e4", "e5", "Nf3", "Nc6", "Bb5"],
    opening: { eco: "C60", name: "Ruy Lopez" }, facts,
    threats: [computeThreatsToMove(pinnedFen)],
    engineLines: [
      { pvSan: ["a6", "Ba4"], pvUci: ["a7a6", "b5a4"], scoreCp: -40, mate: null, depth: 18, bound: null, multipv: 1 },
      { pvSan: ["Nf6"], pvUci: ["g8f6"], scoreCp: null, mate: -3, depth: 18, bound: null, multipv: 2 },
    ],
    lichess, xd: explorer(pinnedFen, "xadrez-digital"), xdGames: Array(10).fill(xdGame),
  });
  assert.equal(pack.fen, pinnedFen);
  assert.equal(pack.moves.at(-1), "Bb5");
  assert.equal(pack.opening?.name, "Ruy Lopez");
  // In this position the bishop pins the knight to the king.
  assert.deepEqual(pack.facts?.pins.find((pin) => pin.piece === "Nc6"),
    { kind: "absolute", piece: "Nc6", by: "Bb5", to: "Ke8" });
  assert.deepEqual(pack.engine, [{ san: ["a6", "Ba4"], eval: "+0.40" }, { san: ["Nf6"], eval: "#3" }]);
  const best = new Chess(pinnedFen).moves({ verbose: true }).at(-1)!;
  assert.deepEqual(pack.lichess?.[0], {
    san: best.san, games: lichess.moves.at(-1)?.games, whitePct: 40, drawPct: 20, blackPct: 40,
  });
  assert.deepEqual(pack.xd, pack.lichess);
  assert.equal(pack.xdGames?.length, 8);
  assert.deepEqual(pack.xdGames?.[0], {
    id: "95", white: "José", black: "Marie", whiteRating: 2450, blackRating: 2380,
    year: 2019, result: "1/2-1/2", event: "Open",
  });
});

test("trims games before explorer rows, then trims fact detail without mutating input", () => {
  const lichess = explorer(START_FEN, "lichess");
  const xd = explorer(START_FEN, "xadrez-digital");
  const facts = computePositionFacts(START_FEN);
  const weakSquares: typeof facts.weakSquares = Array.from({ length: 600 }, () => ({ square: "e4", side: "w" }));
  const input = { fen: START_FEN, sanLine: [], lichess, xd, xdGames: Array(8).fill({ ...xdGame, event: "é".repeat(1100) }) };

  const gamesTrimmed = buildPositionPack(input);
  assert.ok(gamesTrimmed.xdGames!.length < 8);
  assert.equal(gamesTrimmed.lichess?.length, 20);
  assert.equal(gamesTrimmed.xd?.length, 20);

  const packed = buildPositionPack({ ...input, facts: { ...facts, weakSquares } });
  assert.equal(packed.xdGames?.length, 0);
  assert.equal(packed.lichess?.length, 6);
  assert.equal(packed.xd?.length, 6);
  assert.ok(packed.facts!.weakSquares.length < 600);
  assert.equal(weakSquares.length, 600);
  assert.ok(new TextEncoder().encode(JSON.stringify(packed)).length <= POSITION_PACK_BYTES);
});

test("serializes the level, position and history when sources are absent", () => {
  const pack = buildPositionPack({ fen: START_FEN, sanLine: [], opening: null, engineLines: [] });
  assert.deepEqual(JSON.parse(JSON.stringify(pack)), {
    fen: START_FEN,
    board: {
      toMove: "white",
      white: "Ke1 Qd1 Ra1 Rh1 Bc1 Bf1 Nb1 Ng1 a2 b2 c2 d2 e2 f2 g2 h2",
      black: "Ke8 Qd8 Ra8 Rh8 Bc8 Bf8 Nb8 Ng8 a7 b7 c7 d7 e7 f7 g7 h7",
    },
    level: "1600-2000",
    moves: [],
  });
});

test("packs pawn breaks, centre lock and the last structure changes within budget", () => {
  const sanLine = ["e4", "e6", "d4", "d5", "e5", "c5", "dxc5"];
  const chess = new Chess();
  for (const san of sanLine) chess.move(san);
  const fen = chess.fen();
  const facts = computePositionFacts(fen);
  const weakSquares: typeof facts.weakSquares = Array.from({ length: 600 }, () => ({ square: "e4", side: "w" }));
  const pack = buildPositionPack({ fen, sanLine, facts: { ...facts, weakSquares } });
  assert.ok(pack.facts?.breaks.some((pawnBreak) => pawnBreak.side === "b" && pawnBreak.move === "f6"));
  assert.deepEqual(pack.facts?.centre, { rams: ["e5"], asymmetricFiles: 2, tension: 0 });
  assert.deepEqual(pack.facts?.lastMoveChanges, [
    { kind: "file-half-opened", file: "c", for: "b" },
    { kind: "file-half-opened", file: "d", for: "w" },
    { kind: "pawn-doubled", side: "w", file: "c" },
  ]);
  assert.ok(new TextEncoder().encode(JSON.stringify(pack)).byteLength <= POSITION_PACK_BYTES);
});

test("replays custom positions and omits changes when history cannot be verified", () => {
  const startFen = "4k3/4p3/8/4n3/3P4/8/8/4K3 w - - 0 1";
  const chess = new Chess(startFen);
  const { after: fen } = chess.move("dxe5");
  const input = { fen, startFen, sanLine: ["dxe5"], facts: computePositionFacts(fen) };
  assert.ok(buildPositionPack(input).facts?.lastMoveChanges?.some(
    (change) => change.kind === "file-closed" && change.file === "e",
  ));
  assert.equal(buildPositionPack({ ...input, sanLine: ["d5"] }).facts?.lastMoveChanges, undefined);
  assert.equal(buildPositionPack({ ...input, sanLine: ["e4"] }).facts?.lastMoveChanges, undefined);
});

test("includes opening character only when available and within budget", () => {
  const character = { n: 200, decisive: 80, closed: 75, breadth: 30, endgame: null };
  const input = { fen: START_FEN, sanLine: ["e4"] };
  assert.deepEqual(buildPositionPack({ ...input, character }).character, character);
  assert.equal("character" in buildPositionPack({ ...input, character: null }), false);
  const packed = buildPositionPack({ ...input, sanLine: ["e4".repeat(POSITION_PACK_BYTES)], character });
  assert.equal("character" in packed, false);
});

test("builds ready-to-cite popularity sentences in the answer language, with a small-sample warning (SIG-1675)", () => {
  const move = (san: string, uci: string, games: number, white: number, draws: number, black: number) => ({
    san, uci, games, white, draws, black, averageRating: null,
  });
  // 42 of 60 games chose e4: below the small-sample floor, so the share is
  // rounded to the nearest 5% and the sentence carries the warning itself.
  const smallLichess: ExplorerResponse = {
    fen: START_FEN, source: "lichess", opening: null, total: 60, white: 29, draws: 15, black: 16,
    moves: [move("e4", "e2e4", 42, 20, 10, 12), move("d4", "d2d4", 18, 9, 5, 4)], games: [],
  };
  const pt = buildPositionPack({ fen: START_FEN, sanLine: [], language: "pt-br", lichess: smallLichess });
  assert.deepEqual(pt.popularity, {
    lichess: {
      move: "e4",
      games: 42,
      text: "e4 é o lance mais jogado na base do Lichess: cerca de 70% das partidas da base (42 partidas) — amostra pequena, trate a porcentagem como uma referência aproximada.",
      smallSample: true,
    },
  });

  // 4,200 of 10,000 games chose Nf3: exact share and rounded game count, no warning.
  const largeXd: ExplorerResponse = {
    fen: START_FEN, source: "xadrez-digital", opening: null, total: 10_000, white: 4_000, draws: 3_000, black: 3_000,
    moves: [move("Nf3", "g1f3", 4_200, 1_800, 1_200, 1_200), move("e4", "e2e4", 3_800, 1_600, 1_100, 1_100)], games: [],
  };
  const en = buildPositionPack({ fen: START_FEN, sanLine: [], language: "en", xd: largeXd });
  assert.deepEqual(en.popularity, {
    xd: {
      move: "Nf3",
      games: 4_200,
      text: "Nf3 is the most played move in the Xadrez Digital database: 42% of the database games (about 4,200 games).",
    },
  });

  // Without a usable database sample there is no popularity field at all.
  const none = buildPositionPack({ fen: START_FEN, sanLine: [] });
  assert.equal("popularity" in none, false);
});

test("lists who attacks a loose piece, names the moving piece of a threat, and skips weak squares held by pawns", () => {
  const fen = "1rbq1rk1/b1p2ppp/p1np1n2/Pp2p3/3PP3/1BP1BN1P/1P3PP1/RN1Q1RK1 b - - 0 12";
  const pack = buildPositionPack({ fen, sanLine: [], facts: computePositionFacts(fen), threats: [computeThreatsToMove(fen)] });
  assert.deepEqual(pack.facts!.hanging, [{ piece: "e4", attackers: ["Nf6"], defenders: [] }]);
  assert.deepEqual(pack.threats, [{ kind: "hanging-capture", by: "b", san: "Nxe4", piece: "Nf6", targets: ["e4"] }]);
  assert.equal(pack.facts!.weakSquares.some(({ square }) => square === "a5"), false);
});
