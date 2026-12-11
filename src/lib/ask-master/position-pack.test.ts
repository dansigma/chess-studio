import assert from "node:assert/strict";
import test from "node:test";
import { Chess } from "chess.js";
import { computePositionFacts, computeThreatsToMove } from "../../chess/facts/index";
import { START_FEN } from "../../chess/tree";
import type { ExplorerGameRow, ExplorerResponse } from "../explorer-types";
import { buildPositionPack, POSITION_PACK_BYTES, SMALL_SAMPLE_GAMES } from "./position-pack";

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
    san: best.san,
    games: lichess.moves.at(-1)?.games,
    whitePct: 40,
    drawPct: 20,
    blackPct: 40,
    text: `${best.san} is played in 6% of games on Lichess (about 350 games)`,
  });
  assert.deepEqual(pack.xd?.[0], {
    san: best.san,
    games: lichess.moves.at(-1)?.games,
    whitePct: 40,
    drawPct: 20,
    blackPct: 40,
    text: `${best.san} is played in 6% of games in Base XD (about 350 games)`,
  });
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

test("lists who attacks a loose piece, names the moving piece of a threat, and skips weak squares held by pawns", () => {
  const fen = "1rbq1rk1/b1p2ppp/p1np1n2/Pp2p3/3PP3/1BP1BN1P/1P3PP1/RN1Q1RK1 b - - 0 12";
  const pack = buildPositionPack({ fen, sanLine: [], facts: computePositionFacts(fen), threats: [computeThreatsToMove(fen)] });
  assert.deepEqual(pack.facts!.hanging, [{ piece: "e4", attackers: ["Nf6"], defenders: [] }]);
  assert.deepEqual(pack.threats, [{ kind: "hanging-capture", by: "b", san: "Nxe4", piece: "Nf6", targets: ["e4"] }]);
  assert.equal(pack.facts!.weakSquares.some(({ square }) => square === "a5"), false);
});

test("builds localized ready-to-cite popularity sentences with a small-sample warning", () => {
  const lichess: ExplorerResponse = {
    fen: START_FEN,
    source: "lichess",
    opening: null,
    games: [],
    white: 22,
    draws: 10,
    black: 18,
    moves: [
      { uci: "e2e4", san: "e4", games: SMALL_SAMPLE_GAMES + 5, white: 16, draws: 7, black: 12, averageRating: null },
      { uci: "d2d4", san: "d4", games: 15, white: 6, draws: 3, black: 6, averageRating: null },
    ],
  };
  const xd: ExplorerResponse = {
    fen: START_FEN,
    source: "xadrez-digital",
    opening: null,
    games: [],
    white: 500,
    draws: 300,
    black: 200,
    moves: [
      { uci: "e2e4", san: "e4", games: 980, white: 490, draws: 294, black: 196, averageRating: null },
      { uci: "c2c4", san: "c4", games: 20, white: 10, draws: 6, black: 4, averageRating: null },
    ],
  };

  const ptPack = buildPositionPack({ fen: START_FEN, sanLine: [], locale: "pt-br", lichess, xd });
  // 50 games at the position: the share is approximate, so even the popular move warns.
  assert.equal(ptPack.lichess?.[0].smallSample, true);
  assert.equal(ptPack.lichess?.[0].text, "e4 aparece em cerca de 70% das partidas no Lichess (35 partidas) — amostra pequena");
  assert.equal(ptPack.lichess?.[1].smallSample, true);
  assert.equal(ptPack.lichess?.[1].text, "d4 aparece em cerca de 30% das partidas no Lichess (15 partidas) — amostra pequena");
  assert.equal(ptPack.xd?.[0].smallSample, undefined);
  assert.equal(ptPack.xd?.[0].text, "e4 aparece em 98% das partidas na Base XD (cerca de 980 partidas)");
  assert.equal(ptPack.xd?.[1].smallSample, true);
  assert.equal(ptPack.xd?.[1].text, "c4 aparece em 2% das partidas na Base XD (20 partidas) — amostra pequena");

  const enPack = buildPositionPack({ fen: START_FEN, sanLine: [], locale: "en", lichess, xd });
  assert.equal(enPack.lichess?.[1].smallSample, true);
  assert.equal(enPack.lichess?.[1].text, "d4 is played in about 30% of games on Lichess (15 games) — small sample");
  assert.equal(enPack.xd?.[0].smallSample, undefined);
  assert.equal(enPack.xd?.[0].text, "e4 is played in 98% of games in Base XD (about 980 games)");
});

test("packs Maia moves with worded model estimates and moves trap refutations into engine lines", () => {
  const best = { depth: 18, multipv: 1, scoreCp: 25, mate: null, pvUci: ["e2e4"], pvSan: ["e4"], bound: null };
  const trapLine = { depth: 14, multipv: 1, scoreCp: -350, mate: null, pvUci: ["f2f4", "e7e5"], pvSan: ["f4", "e5"], bound: null };
  const maia = {
    elo: 1800,
    floorNote: "The Pinokio human-move model has a minimum Elo of 1800.",
    moves: [{ san: "e4", prob: 0.4213 }, { san: "f4", prob: 0.1987, trapLine }],
  };
  const pack = buildPositionPack({ fen: START_FEN, sanLine: [], engineLines: [best], maia });
  assert.deepEqual(pack.maia, {
    elo: 1800,
    floorNote: "The Pinokio human-move model has a minimum Elo of 1800.",
    moves: [
      { san: "e4", text: "For players at this level, the Pinokio model rates e4 as likely" },
      { san: "f4", text: "For players at this level, the Pinokio model rates f4 as plausible", trap: true },
    ],
  });
  const ptPack = buildPositionPack({ fen: START_FEN, sanLine: [], locale: "pt-br", engineLines: [best], maia });
  assert.equal(ptPack.maia?.moves[0].text, "Para jogadores deste nível, o modelo Pinokio estima e4 como provável");
  assert.doesNotMatch(JSON.stringify(ptPack.maia), /\d+ ?%|0\.\d/);
  assert.deepEqual(pack.engine?.map(({ san }) => san), [["e4"], ["f4", "e5"]]);

  const overBudget = buildPositionPack({ fen: START_FEN, sanLine: ["e4".repeat(POSITION_PACK_BYTES)], maia });
  assert.equal("maia" in overBudget ? overBudget.maia : undefined, undefined);
});

test("dropping maia over budget also drops the trap refutations it appended to engine", () => {
  const line = (san: string[], scoreCp: number) =>
    ({ depth: 18, multipv: 1, scoreCp, mate: null, pvUci: [], pvSan: san, bound: null });
  // The long history is trimmed only after maia, so maia is dropped first.
  const pack = buildPositionPack({
    fen: START_FEN,
    sanLine: Array(4000).fill("Nf3"),
    engineLines: [line(["e4"], 25)],
    maia: { elo: 1800, moves: [{ san: "f4", prob: 0.3, trapLine: line(["f4", "e5"], -350) }] },
  });
  assert.ok("engine" in pack && pack.earlierMovesOmitted);
  assert.equal(pack.maia, undefined);
  assert.deepEqual(pack.engine?.map(({ san }) => san), [["e4"]]);
});
