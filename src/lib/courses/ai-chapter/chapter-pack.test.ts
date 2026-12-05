import assert from "node:assert/strict";
import test from "node:test";
import { Chess } from "chess.js";
import { bookKey } from "@/src/chess/opening-book";
import type { PositionEval } from "@/src/chess/review-engine";
import type { OpeningCharacter } from "@/src/lib/ask-master/opening-character";
import type { CatalogEntry } from "@/src/lib/openings-catalog";
import {
  buildChapterTree,
  type ChapterStockfishEval,
  type ChapterTree,
  type ChapterTreeDeps,
  type ChapterXdPosition,
} from "./chapter-tree.ts";
import {
  CHAPTER_PACK_VERSION,
  buildChapterPack,
  computeFactsDiff,
  formatEval,
  formatGameCount,
  formatMoveLabel,
  formatPopularity,
  formatResults,
  formatSanLine,
  formatShare,
  packByteLength,
  splitChapterPack,
} from "./chapter-pack.ts";

const ROOT_SEQ = ["d4", "f5", "c4", "Nf6", "Nc3", "g6", "Nf3", "Bg7"];
const LENINGRAD = "1. d4 f5 2. c4 Nf6 3. Nc3 g6 4. Nf3 Bg7";

function keyHexOf(fen: string): string {
  return bookKey(fen).toString(16).padStart(16, "0");
}

function fenAfter(sans: readonly string[]): string {
  const board = new Chess();
  for (const san of sans) board.move(san);
  return board.fen();
}

function keyAfter(sans: readonly string[]): string {
  return keyHexOf(fenAfter(sans));
}

function catalogEntryFor(eco: string, name: string, sans: readonly string[]): CatalogEntry {
  const board = new Chess();
  const uci: string[] = [];
  for (const san of sans) {
    uci.push(board.move(san).lan);
  }
  return { eco, name, uci, fen: board.fen(), side: board.turn() };
}

type FakeMoveSpec = { san: string; games: number; white: number; draws: number; black: number };

function xdPosition(seq: readonly string[], moves: FakeMoveSpec[]): ChapterXdPosition {
  const fen = fenAfter(seq);
  const board = new Chess(fen);
  const legal = new Map(board.moves({ verbose: true }).map((m) => [m.san, m]));
  return {
    total: moves.reduce((sum, m) => sum + m.games, 0),
    white: moves.reduce((sum, m) => sum + m.white, 0),
    draws: moves.reduce((sum, m) => sum + m.draws, 0),
    black: moves.reduce((sum, m) => sum + m.black, 0),
    moves: moves.map((m) => {
      const legalMove = legal.get(m.san);
      assert.ok(legalMove, `fixture move ${m.san} must be legal after ${seq.join(" ")}`);
      return { uci: legalMove.lan, san: m.san, games: m.games, white: m.white, draws: m.draws, black: m.black };
    }),
  };
}

type SfSpec = { san: string; cp: number; wdl?: readonly [number, number, number]; pvSans?: string[] };
type MaiaSpec = { san: string; prob: number };

function sfLines(fen: string, specs: SfSpec[]): PositionEval["lines"] {
  const board = new Chess(fen);
  const flip = board.turn() === "w" ? 1 : -1;
  const legal = new Map(board.moves({ verbose: true }).map((m) => [m.san, m]));
  return specs.map((spec) => {
    const legalMove = legal.get(spec.san);
    assert.ok(legalMove, `fixture Stockfish move ${spec.san} must be legal at ${fen}`);
    let pv = [legalMove.lan];
    if (spec.pvSans && spec.pvSans.length > 0) {
      const walk = new Chess(fen);
      pv = [];
      for (const s of spec.pvSans) {
        pv.push(walk.move(s).lan);
      }
    }
    return {
      whitePawns: (spec.cp * flip) / 100,
      ...(spec.wdl ? { wdl: spec.wdl } : {}),
      uci: legalMove.lan,
      pv,
    };
  });
}

function maiaMoves(fen: string, specs: MaiaSpec[]): Array<{ uci: string; prob: number }> {
  const board = new Chess(fen);
  const legal = new Map(board.moves({ verbose: true }).map((m) => [m.san, m]));
  return specs.map((spec) => {
    const legalMove = legal.get(spec.san);
    assert.ok(legalMove, `fixture Maia move ${spec.san} must be legal at ${fen}`);
    return { uci: legalMove.lan, prob: spec.prob };
  });
}

function makeDeps(options: {
  xd: Map<string, ChapterXdPosition>;
  sfBySeq?: Map<string, SfSpec[]>;
  maiaBySeq?: Map<string, MaiaSpec[]>;
}): ChapterTreeDeps {
  const sfBySeq = options.sfBySeq ?? new Map();
  const maiaBySeq = options.maiaBySeq ?? new Map();
  return {
    xd: async (fen) => options.xd.get(keyHexOf(fen)) ?? { total: 0, white: 0, draws: 0, black: 0, moves: [] },
    stockfish: async (fen) => {
      const key = keyHexOf(fen);
      const specs = sfBySeq.get(key);
      if (specs) return { depth: 18, lines: sfLines(fen, specs) };
      const board = new Chess(fen);
      const flip = board.turn() === "w" ? 1 : -1;
      const legal = board.moves({ verbose: true }).slice(0, 3);
      return {
        depth: 18,
        lines: legal.map((m, i) => ({ whitePawns: ((20 - i * 20) * flip) / 100, uci: m.lan, pv: [m.lan] })),
      };
    },
    maia: async (fens) => {
      const fen = fens[fens.length - 1];
      const key = keyHexOf(fen);
      const custom = maiaBySeq.get(key);
      if (custom) {
        return {
          moves: maiaMoves(fen, custom),
          chances: { white: 0.4, draw: 0.3, black: 0.3 },
          inferenceMs: 1,
        };
      }
      const board = new Chess(fen);
      const probs = [0.5, 0.3, 0.2];
      return {
        moves: board.moves({ verbose: true }).slice(0, 3).map((m, i) => ({ uci: m.lan, prob: probs[i] })),
        chances: { white: 0.4, draw: 0.3, black: 0.3 },
        inferenceMs: 1,
      };
    },
  };
}

/** Build a Leningrad chapter tree with 5.Bg5 (main) + 7.Ne5 trap, 5.Bf4 (alt), and 5.e3 (alt). */
async function buildLeningradTreeWithTrap(): Promise<ChapterTree> {
  const bg5 = [...ROOT_SEQ, "Bg5"];
  const bg5Ne4 = [...bg5, "Ne4"];
  const bg5Ne4Nxe4 = [...bg5Ne4, "Nxe4"];
  const bg5Ne4Nxe4Fxe4 = [...bg5Ne4Nxe4, "fxe4"];
  const bg5Ne4Nxe4Fxe4Nd2 = [...bg5Ne4Nxe4Fxe4, "Nd2"];
  const bg5TrapNe5 = [...bg5Ne4Nxe4Fxe4, "Ne5"];
  const bg5TrapRef1 = [...bg5TrapNe5, "d6"];
  const bf4 = [...ROOT_SEQ, "Bf4"];
  const bf4D6 = [...bf4, "d6"];
  const e3 = [...ROOT_SEQ, "e3"];
  const e3OO = [...e3, "O-O"];

  const xd = new Map<string, ChapterXdPosition>([
    [keyAfter(ROOT_SEQ), xdPosition(ROOT_SEQ, [
      { san: "Bg5", games: 710, white: 284, draws: 213, black: 213 },
      { san: "Bf4", games: 200, white: 80, draws: 60, black: 60 },
      { san: "e3", games: 90, white: 30, draws: 30, black: 30 },
    ])],
    [keyAfter(bg5), xdPosition(bg5, [
      { san: "Ne4", games: 500, white: 170, draws: 150, black: 180 },
    ])],
    [keyAfter(bg5Ne4), xdPosition(bg5Ne4, [
      { san: "Nxe4", games: 400, white: 140, draws: 120, black: 140 },
    ])],
    [keyAfter(bg5Ne4Nxe4), xdPosition(bg5Ne4Nxe4, [
      { san: "fxe4", games: 350, white: 110, draws: 110, black: 130 },
    ])],
    [keyAfter(bg5Ne4Nxe4Fxe4), xdPosition(bg5Ne4Nxe4Fxe4, [
      { san: "Nd2", games: 300, white: 100, draws: 100, black: 100 },
    ])],
    [keyAfter(bf4), xdPosition(bf4, [
      { san: "d6", games: 150, white: 55, draws: 45, black: 50 },
    ])],
    [keyAfter(bf4D6), xdPosition(bf4D6, [
      { san: "e3", games: 40, white: 16, draws: 12, black: 12 },
    ])],
    [keyAfter(e3), xdPosition(e3, [
      { san: "O-O", games: 70, white: 25, draws: 20, black: 25 },
    ])],
  ]);

  const sfBySeq = new Map<string, SfSpec[]>([
    [keyAfter(ROOT_SEQ), [{ san: "Bg5", cp: 20, wdl: [250, 520, 230], pvSans: ["Bg5", "Ne4", "Nxe4", "fxe4"] }]],
    [keyAfter(bg5), [{ san: "Ne4", cp: 10, wdl: [240, 520, 240], pvSans: ["Ne4", "Nxe4", "fxe4", "Nd2"] }]],
    [keyAfter(bg5Ne4), [{ san: "Nxe4", cp: 15, wdl: [260, 500, 240], pvSans: ["Nxe4", "fxe4", "Nd2", "d5"] }]],
    [keyAfter(bg5Ne4Nxe4), [{ san: "fxe4", cp: 0, wdl: [250, 500, 250], pvSans: ["fxe4", "Nd2", "d5", "cxd5"] }]],
    [keyAfter(bg5Ne4Nxe4Fxe4), [
      { san: "Nd2", cp: 10, wdl: [260, 500, 240], pvSans: ["Nd2", "d5", "cxd5", "Qxd5"] },
    ]],
    [keyAfter(bg5Ne4Nxe4Fxe4Nd2), [
      { san: "d5", cp: 0, wdl: [250, 500, 250], pvSans: ["d5", "cxd5", "Qxd5"] },
    ]],
    // Trap position after 7.Ne5: Black wins cleanly (WDL 820/140/40 for Black = side to move).
    [keyAfter(bg5TrapNe5), [
      { san: "d6", cp: 320, wdl: [820, 140, 40], pvSans: ["d6", "Qa4+", "c6", "Nxc6"] },
    ]],
    [keyAfter(bg5TrapRef1), [
      { san: "Nd3", cp: -310, wdl: [40, 140, 820], pvSans: ["Nd3", "exd3"] },
    ]],
    [keyAfter(bf4), [{ san: "d6", cp: 5, wdl: [250, 510, 240], pvSans: ["d6", "e3", "O-O"] }]],
    [keyAfter(e3), [{ san: "O-O", cp: 0, wdl: [250, 500, 250], pvSans: ["O-O", "Be2", "d6"] }]],
    [keyAfter(e3OO), [{ san: "Be2", cp: 10, wdl: [260, 500, 240], pvSans: ["Be2", "d6"] }]],
  ]);

  const maiaBySeq = new Map<string, MaiaSpec[]>([
    [keyAfter(ROOT_SEQ), [{ san: "Bg5", prob: 0.6 }, { san: "Bf4", prob: 0.25 }, { san: "e3", prob: 0.15 }]],
    [keyAfter(bg5Ne4), [{ san: "Nxe4", prob: 0.8 }, { san: "Bh4", prob: 0.2 }]],
    [keyAfter(bg5Ne4Nxe4Fxe4), [{ san: "Nd2", prob: 0.6 }, { san: "Ne5", prob: 0.28 }]],
  ]);

  return buildChapterTree(
    {
      rootLine: LENINGRAD,
      side: "black",
      level: "intermediate",
      profile: "pratica",
      budget: { maxDepth: 6, maxNodes: 80 },
    },
    makeDeps({ xd, sfBySeq, maiaBySeq }),
  );
}

test("rounding: popularity shares and game counts in pt-br and en", () => {
  // Large sample (>= 100 parent games) -> exact rounded integer %
  assert.deepEqual(formatShare(0.712, 1000, "pt-br"), { sharePct: 71, shareText: "71%" });
  assert.deepEqual(formatShare(0.712, 1000, "en"), { sharePct: 71, shareText: "71%" });

  // Small sample (< 100 parent games) -> rounded to nearest 5% with approximate wording
  assert.deepEqual(formatShare(0.294, 50, "pt-br"), { sharePct: 30, shareText: "cerca de 30%" });
  assert.deepEqual(formatShare(0.294, 50, "en"), { sharePct: 30, shareText: "about 30%" });
  assert.deepEqual(formatShare(1, 40, "pt-br"), { sharePct: 100, shareText: "100%" });
  assert.deepEqual(formatShare(0.02, 50, "en"), { sharePct: 0, shareText: "under 5%" });
  assert.deepEqual(formatShare(0.02, 50, "pt-br"), { sharePct: 0, shareText: "menos de 5%" });

  // Very small share (< 0.5%) -> under 1%
  assert.deepEqual(formatShare(0.003, 1000, "pt-br"), { sharePct: 0, shareText: "menos de 1%" });
  assert.deepEqual(formatShare(0.003, 1000, "en"), { sharePct: 0, shareText: "under 1%" });

  // Game counts
  assert.equal(formatGameCount(1, "pt-br"), "1 partida");
  assert.equal(formatGameCount(1, "en"), "1 game");
  assert.equal(formatGameCount(42, "pt-br"), "42 partidas");
  assert.equal(formatGameCount(42, "en"), "42 games");
  assert.equal(formatGameCount(342, "pt-br"), "cerca de 340 partidas");
  assert.equal(formatGameCount(342, "en"), "about 340 games");
  assert.equal(formatGameCount(1420, "pt-br"), "cerca de 1.400 partidas");
  assert.equal(formatGameCount(1420, "en"), "about 1,400 games");
  assert.equal(formatGameCount(12400, "pt-br"), "cerca de 12.000 partidas");
  assert.equal(formatGameCount(12400, "en"), "about 12,000 games");

  // Root omits sharePct/shareText; zero games omits popularity altogether
  assert.deepEqual(formatPopularity(1000, 1, null, "en"), {
    games: 1000, gamesText: "about 1,000 games", text: "about 1,000 games in the database",
  });
  // Ready-to-cite phrase combines the share and the rounded count.
  assert.equal(formatPopularity(4120, 0.4157, 9910, "pt-br")?.text, "42% das partidas da base (cerca de 4.100 partidas)");
  assert.equal(formatPopularity(14, 0.294, 48, "en")?.text, "about 30% of the database games (14 games)");
  assert.equal(formatPopularity(0, 0, 100, "en"), undefined);
});

test("results: OUR side perspective, sums to 100%, and smallSample flag", () => {
  // 1/1/1 split sums to 100 via largest remainder
  const even = formatResults({ white: 1, draws: 1, black: 1 }, "white", 10);
  assert.deepEqual(even, {
    winPct: 34, drawPct: 33, lossPct: 33, scorePct: 50, sample: 3, smallSample: true,
    text: "34% wins, 33% draws and 33% losses for White in 3 games in the database",
  });
  assert.equal(even!.winPct + even!.drawPct + even!.lossPct, 100);

  // Flips perspective for Black
  const asWhite = formatResults({ white: 60, draws: 20, black: 20 }, "white", 10);
  const asBlack = formatResults({ white: 60, draws: 20, black: 20 }, "black", 10);
  assert.equal(asWhite?.winPct, 60);
  assert.equal(asWhite?.scorePct, 70);
  assert.deepEqual(
    [asBlack?.winPct, asBlack?.drawPct, asBlack?.lossPct, asBlack?.scorePct, asBlack?.sample, asBlack?.smallSample],
    [20, 20, 60, 30, 100, undefined],
  );
  assert.equal(
    formatResults({ white: 1650, draws: 1420, black: 1050 }, "black", 10, "pt-br")?.text,
    "26% de vitórias, 34% de empates e 40% de derrotas para as pretas em cerca de 4.100 partidas da base",
  );

  assert.equal(formatResults({ white: 0, draws: 0, black: 0 }, "white", 10), undefined);
});

test("eval buckets: WDL preferred over cp fallback, OUR side perspective, pt-br & en, mate", () => {
  const fen = fenAfter(ROOT_SEQ); // White to move, move 5
  const makeSf = (
    whitePawns: number,
    wdl: [number, number, number] | null,
    mate: number | null = null,
  ): ChapterStockfishEval => ({
    depth: 18,
    principalVariation: ["Bg5", "Ne4", "Nxe4", "fxe4"],
    lines: [{ uci: "c1g5", san: "Bg5", pvUci: ["c1g5"], pvSan: ["Bg5", "Ne4", "Nxe4", "fxe4"], whitePawns, mate, wdl }],
  });

  // Equal (WDL 250/500/250 -> es = 0.50)
  const eqPt = formatEval(makeSf(0.1, [250, 500, 250]), fen, "w", "black", "pt-br");
  assert.equal(eqPt?.bucket, "equal");
  assert.equal(eqPt?.favor, "equal");
  assert.equal(eqPt?.label, "igualdade");
  assert.equal(eqPt?.source, "wdl");
  assert.equal(eqPt?.pv, "5.Bg5 Ne4 6.Nxe4 fxe4");

  const eqEn = formatEval(makeSf(0.1, [250, 500, 250]), fen, "w", "black", "en");
  assert.equal(eqEn?.label, "equal");

  // Small advantage for opponent (White to move has WDL 350/460/190 -> White es = 0.58 -> Black es = 0.42 -> edge = -0.08)
  const smallOppPt = formatEval(makeSf(0.8, [350, 460, 190]), fen, "w", "black", "pt-br");
  assert.equal(smallOppPt?.bucket, "small_advantage");
  assert.equal(smallOppPt?.favor, "opponent");
  assert.equal(smallOppPt?.label, "pequena vantagem do adversário");

  const smallUsEn = formatEval(makeSf(0.8, [350, 460, 190]), fen, "w", "white", "en");
  assert.equal(smallUsEn?.bucket, "small_advantage");
  assert.equal(smallUsEn?.favor, "us");
  assert.equal(smallUsEn?.label, "small advantage for us");

  // Clear advantage (cp fallback when wdl is null: +1.8 pawns -> White es ~ 0.66 -> edge = +0.16)
  const clearUsPt = formatEval(makeSf(1.8, null), fen, "w", "white", "pt-br");
  assert.equal(clearUsPt?.bucket, "clear_advantage");
  assert.equal(clearUsPt?.favor, "us");
  assert.equal(clearUsPt?.label, "vantagem clara nossa");
  assert.equal(clearUsPt?.source, "cp_fallback");

  // Winning (WDL 820/140/40 for White -> es = 0.89 -> edge = +0.39)
  const winEn = formatEval(makeSf(3.5, [820, 140, 40]), fen, "w", "white", "en");
  assert.equal(winEn?.bucket, "winning");
  assert.equal(winEn?.favor, "us");
  assert.equal(winEn?.label, "winning for us");

  // Thresholds: an expected score of 0.80 (about +1.5 to +2 pawns) is still a
  // clear advantage; "winning" starts at 0.85.
  const nearlyWinning = formatEval(makeSf(1.6, [620, 360, 20]), fen, "w", "white", "en");
  assert.equal(nearlyWinning?.bucket, "clear_advantage");
  const justWinning = formatEval(makeSf(2.2, [720, 260, 20]), fen, "w", "white", "en");
  assert.equal(justWinning?.bucket, "winning");

  // Forced mate (White mates in 3 -> for Black, mateIn = -3, favor = opponent)
  const mateBlackPt = formatEval(makeSf(9970, [1000, 0, 0], 3), fen, "w", "black", "pt-br");
  assert.equal(mateBlackPt?.bucket, "winning");
  assert.equal(mateBlackPt?.favor, "opponent");
  assert.equal(mateBlackPt?.mateIn, -3);
  assert.equal(mateBlackPt?.label, "posição ganha para o adversário (mate em 3)");

  // PV truncation
  const shortPv = formatEval(makeSf(0.0, [250, 500, 250]), fen, "w", "white", "en", 2);
  assert.equal(shortPv?.pv, "5.Bg5 Ne4");
});

test("move labels & SAN line formatting preserve chess move numbering", () => {
  const fenWhite5 = fenAfter(ROOT_SEQ);
  assert.deepEqual(formatMoveLabel(fenWhite5, "Bg5"), { moveNumber: 5, label: "5.Bg5" });
  const fenBlack5 = fenAfter([...ROOT_SEQ, "Bg5"]);
  assert.deepEqual(formatMoveLabel(fenBlack5, "Ne4"), { moveNumber: 5, label: "5...Ne4" });
  assert.equal(formatSanLine(fenBlack5, ["Ne4", "Nxe4", "fxe4", "Nd2"]), "5...Ne4 6.Nxe4 fxe4 7.Nd2");
});

test("factsDiff reports only what changed: files, pawns, weak squares, outposts, diagonals, threats", () => {
  // 6...fxe4 in Leningrad opens the f-file (half-open for Black) and creates an isolated e4 pawn / changes structure
  const beforeFxe4 = fenAfter([...ROOT_SEQ, "Bg5", "Ne4", "Nxe4"]);
  const afterFxe4 = fenAfter([...ROOT_SEQ, "Bg5", "Ne4", "Nxe4", "fxe4"]);
  const diffFxe4 = computeFactsDiff(beforeFxe4, afterFxe4, "f5e4");
  assert.ok(diffFxe4, "6...fxe4 must produce a non-empty factsDiff");
  assert.ok(
    diffFxe4.files?.changes?.some((c) => c.kind === "file-half-opened" && c.file === "f" && c.for === "b"),
    "expected f-file half-opened for Black",
  );
  assert.ok(
    diffFxe4.threats?.created?.some((t) => t.by === "b" && t.targets.includes("f3")) ||
      diffFxe4.threats?.exposed !== undefined ||
      diffFxe4.pawns !== undefined,
    "expected pawn or threat change after fxe4",
  );

  // Castling sets tactical flag `castle: "k"`
  const beforeOO = fenAfter([...ROOT_SEQ, "e3"]);
  const afterOO = fenAfter([...ROOT_SEQ, "e3", "O-O"]);
  const diffOO = computeFactsDiff(beforeOO, afterOO, "e8g8");
  assert.equal(diffOO?.tactics?.castle, "k");

  // Quiet king-side shuffle with no structural/threat/line change produces undefined (compact node)
  const quietBefore = "4k3/8/8/8/8/8/8/4K3 w - - 0 1";
  const quietAfter = "4k3/8/8/8/8/8/8/3K4 b - - 1 1";
  assert.equal(computeFactsDiff(quietBefore, quietAfter, "e1d1"), undefined);
});

test("buildChapterPack: full Leningrad tree with trap, opening changes, context, roles, and stable IDs", async () => {
  const tree = await buildLeningradTreeWithTrap();
  const catalog: CatalogEntry[] = [
    catalogEntryFor("A87", "Dutch Defense: Leningrad Variation", ROOT_SEQ),
    catalogEntryFor("A88", "Dutch Defense: Leningrad, Main Variation", [...ROOT_SEQ, "Bg5", "Ne4"]),
  ];
  const fakeCharacter: OpeningCharacter = {
    n: 4200,
    decisive: 0.72,
    closed: 0.35,
    breadth: 4.1,
    endgame: 0.28,
  };

  const pack = await buildChapterPack(tree, {
    language: "pt-br",
    catalog,
    loadOpeningCharacter: async () => ({
      opening: { eco: "A87", name: "Dutch Defense: Leningrad Variation" },
      character: fakeCharacter,
    }),
  });

  assert.equal(pack.kind, "ai-chapter-pack");
  assert.equal(pack.version, CHAPTER_PACK_VERSION);
  assert.deepEqual(JSON.parse(JSON.stringify(pack)), pack, "pack must be plain JSON");

  // Context
  assert.equal(pack.context.rootLine, LENINGRAD);
  assert.equal(pack.context.side, "black");
  assert.equal(pack.context.level, "intermediate");
  assert.equal(pack.context.language, "pt-br");
  assert.equal(pack.context.popularitySource.name, "Base XD");
  assert.match(pack.context.popularitySource.citationNote, /nas partidas da base/i);
  assert.deepEqual(pack.context.opening, { eco: "A87", name: "Dutch Defense: Leningrad Variation" });
  assert.deepEqual(pack.context.character, fakeCharacter);
  assert.ok(pack.context.maiaFloorNote, "intermediate level carries Maia 1800 floor note");

  const byId = new Map(pack.nodes.map((n) => [n.id, n]));

  // Root
  const root = byId.get("root");
  assert.ok(root);
  assert.equal(root.parentId, null);
  assert.equal(root.role, "main");
  assert.equal(root.move, null);
  assert.equal(root.popularity?.games, 1000);
  assert.equal(root.popularity?.sharePct, undefined);

  // Roles at move 5: 5.Bg5 (710 games -> main, "71%"), 5.Bf4 (200 -> alternative, "20%"), 5.e3 (90 -> alternative, "9%")
  const bg5 = byId.get("c1g5");
  const bf4 = byId.get("c1f4");
  const e3 = byId.get("e2e3");
  assert.equal(bg5?.role, "main");
  assert.equal(bg5?.move?.label, "5.Bg5");
  assert.equal(bg5?.popularity?.shareText, "71%");
  assert.equal(bg5?.opening, undefined, "opening did not change at 5.Bg5");

  assert.equal(bf4?.role, "alternative");
  assert.equal(bf4?.move?.label, "5.Bf4");
  assert.equal(bf4?.popularity?.shareText, "20%");

  assert.equal(e3?.role, "alternative");
  assert.equal(e3?.move?.label, "5.e3");
  assert.equal(e3?.popularity?.shareText, "9%");

  // Opening change at 5...Ne4 -> A88
  const ne4 = byId.get("c1g5/f6e4");
  assert.equal(ne4?.role, "main");
  assert.equal(ne4?.move?.label, "5...Ne4");
  assert.deepEqual(ne4?.opening, { eco: "A88", name: "Dutch Defense: Leningrad, Main Variation" });

  // Trap 7.Ne5 and its refutation
  const trap = byId.get("c1g5/f6e4/c3e4/f5e4/f3e5");
  assert.ok(trap, "7.Ne5 trap node must exist at its UCI path id");
  assert.equal(trap.role, "trap");
  assert.equal(trap.move?.label, "7.Ne5");
  assert.equal(trap.trap?.maiaProbPct, 28);
  assert.equal(trap.trap?.maiaProbText, "28%");
  assert.ok((trap.trap?.lossPct ?? 0) >= 10);
  assert.equal(trap.trap?.popular, false);
  assert.equal(trap.trap?.refutation.move, "7...d6");
  assert.match(trap.trap?.refutation.line ?? "", /^7\.\.\.d6/);

  const refNode = byId.get("c1g5/f6e4/c3e4/f5e4/f3e5/d7d6");
  assert.ok(refNode);
  assert.equal(refNode.role, "trap");
  assert.equal(refNode.isRefutation, true);
  assert.equal(refNode.popularity, undefined, "0-game refutation node omits popularity");
  assert.equal(refNode.results, undefined, "0-game refutation node omits results");
});

test("transpositions carry target stable nodeId and readable SAN line", async () => {
  // 1.d4 d5 -> White plays 2.c4 (main) -> 2...e6 -> 3.Nf3
  //         -> White plays 2.Nf3 (alt) -> 2...e6 -> 3.c4 (transposes to 2.c4 e6 3.Nf3)
  const start = ["d4", "d5"];
  const c4 = [...start, "c4"];
  const c4e6 = [...c4, "e6"];
  const nf3 = [...start, "Nf3"];
  const nf3e6 = [...nf3, "e6"];

  const xd = new Map<string, ChapterXdPosition>([
    [keyAfter(start), xdPosition(start, [
      { san: "c4", games: 600, white: 240, draws: 210, black: 150 },
      { san: "Nf3", games: 400, white: 160, draws: 140, black: 100 },
    ])],
    [keyAfter(c4), xdPosition(c4, [{ san: "e6", games: 500, white: 200, draws: 180, black: 120 }])],
    [keyAfter(c4e6), xdPosition(c4e6, [{ san: "Nf3", games: 450, white: 180, draws: 160, black: 110 }])],
    [keyAfter(nf3), xdPosition(nf3, [{ san: "e6", games: 350, white: 140, draws: 120, black: 90 }])],
    [keyAfter(nf3e6), xdPosition(nf3e6, [{ san: "c4", games: 300, white: 120, draws: 100, black: 80 }])],
  ]);

  const sfBySeq = new Map<string, SfSpec[]>([
    [keyAfter(c4), [{ san: "e6", cp: 0 }]],
    [keyAfter(nf3), [{ san: "e6", cp: 0 }]],
  ]);

  const tree = await buildChapterTree(
    { rootLine: "1. d4 d5", side: "black", level: "advanced", profile: "solida", budget: { maxDepth: 4, maxNodes: 40 } },
    makeDeps({ xd, sfBySeq }),
  );
  const pack = await buildChapterPack(tree, { language: "en" });

  assert.equal(pack.context.maiaFloorNote, undefined, "advanced level has no Maia floor note");
  assert.match(pack.context.popularitySource.citationNote, /in the database games/i);

  const transposing = pack.nodes.find((n) => n.transposesTo !== undefined);
  assert.ok(transposing, "expected a transposing leaf in the pack");
  assert.equal(transposing.id, "g1f3/e7e6/c2c4");
  assert.deepEqual(transposing.transposesTo, {
    nodeId: "c2c4/e7e6/g1f3",
    line: "2.c4 e6 3.Nf3",
  });
});

test("splitChapterPack partitions nodes into trunk + main branches with trunkSummary", async () => {
  const tree = await buildLeningradTreeWithTrap();
  const pack = await buildChapterPack(tree, { language: "en" });
  const split = splitChapterPack(pack);

  assert.equal(split.kind, "ai-chapter-pack-split");
  assert.equal(split.version, CHAPTER_PACK_VERSION);
  assert.equal(split.trunk.kind, "trunk");
  assert.equal(split.trunk.partId, "trunk");

  // Two alternatives branch off the root: 5.Bf4 and 5.e3
  assert.equal(split.branches.length, 2);
  assert.equal(split.branches[0].branchRootId, "c1f4");
  assert.equal(split.branches[0].branchLabel, "5.Bf4");
  assert.equal(split.branches[1].branchRootId, "e2e3");
  assert.equal(split.branches[1].branchLabel, "5.e3");

  // Trunk summary on each branch describes the trunk line and main continuation at the branch point
  const bf4Summary = split.branches[0].trunkSummary;
  assert.ok(bf4Summary);
  assert.equal(bf4Summary.branchPointId, "root");
  assert.equal(bf4Summary.lineToBranch, "root");
  assert.equal(bf4Summary.mainContinuation?.nodeId, "c1g5");
  assert.equal(bf4Summary.mainContinuation?.moveLabel, "5.Bg5");
  assert.match(bf4Summary.trunkLine, /^5\.Bg5 Ne4 6\.Nxe4 fxe4 7\.Nd2/);

  // Direct trap off the trunk (7.Ne5) stays in the trunk
  assert.ok(split.trunk.nodes.some((n) => n.id === "c1g5/f6e4/c3e4/f5e4/f3e5"));

  // Exact partition: union of trunk + branches === pack.nodes with no duplicates
  const allPartIds = [
    ...split.trunk.nodes.map((n) => n.id),
    ...split.branches.flatMap((b) => b.nodes.map((n) => n.id)),
  ];
  assert.equal(new Set(allPartIds).size, allPartIds.length, "no duplicate nodes across parts");
  assert.deepEqual(
    [...allPartIds].sort(),
    pack.nodes.map((n) => n.id).sort(),
    "parts must cover 100% of pack nodes",
  );
});

test("size budget: progressive trimming keeps pack within maxBytes and drops fields before nodes", async () => {
  const tree = await buildLeningradTreeWithTrap();
  const fullPack = await buildChapterPack(tree, { language: "en" });
  const fullBytes = packByteLength(fullPack);
  assert.equal(fullPack.meta.budget.trimmed, false);
  assert.equal(fullPack.meta.budget.actualBytes, fullBytes);

  // Moderate budget: trims optional fields (PV / factsDiff / results) while keeping all nodes
  const moderateBudget = Math.floor(fullBytes * 0.72);
  const trimmedPack = await buildChapterPack(tree, { language: "en", maxBytes: moderateBudget });
  assert.equal(trimmedPack.meta.budget.trimmed, true);
  assert.ok(trimmedPack.meta.budget.actualBytes <= moderateBudget, "trimmed pack must fit maxBytes");
  assert.equal(packByteLength(trimmedPack), trimmedPack.meta.budget.actualBytes);
  assert.ok(trimmedPack.meta.budget.droppedFields.length > 0);
  assert.equal(trimmedPack.meta.budget.droppedNodes, 0, "moderate budget drops fields before nodes");

  // Very tight budget: drops low-priority leaf nodes as a last resort while keeping root
  const tightBudget = 1600;
  const prunedPack = await buildChapterPack(tree, { language: "en", maxBytes: tightBudget });
  assert.equal(prunedPack.meta.budget.trimmed, true);
  assert.ok(prunedPack.meta.budget.actualBytes <= tightBudget, "pruned pack must fit tight maxBytes");
  assert.equal(packByteLength(prunedPack), prunedPack.meta.budget.actualBytes);
  assert.ok(prunedPack.meta.budget.droppedNodes > 0, "tight budget prunes leaf nodes");
  assert.ok(prunedPack.nodes.some((n) => n.id === "root"), "root node is never dropped");
});

test("factsDiff detects outposts, weak squares, and long-diagonal changes", () => {
  // Moving the knight from f6 (5...Ne4) unblocks Bg7 along the a1h8 long diagonal
  const beforeNe4 = fenAfter([...ROOT_SEQ, "Bg5"]);
  const afterNe4 = fenAfter([...ROOT_SEQ, "Bg5", "Ne4"]);
  const diffNe4 = computeFactsDiff(beforeNe4, afterNe4, "f6e4");
  assert.ok(
    diffNe4?.diagonals?.some((d) => d.diagonal === "a1h8" && d.pieces.includes("Bg7")),
    "expected a1h8 diagonal change when Ne4 unblocks Bg7",
  );

  // Knight landing on a supported outpost square (White Nd5 supported by c4/e4 pawns, no Black c/e pawns to chase it)
  const beforeNd5 = "r1bqkb1r/pp1p1ppp/2n2n2/8/2P1P3/2N5/PP3PPP/R1BQKBNR w KQkq - 0 1";
  const board = new Chess(beforeNd5);
  board.move("Nd5");
  const diffNd5 = computeFactsDiff(beforeNd5, board.fen(), "c3d5");
  assert.ok(
    diffNd5?.outposts?.added?.some((o) => o.side === "w" && o.piece === "N" && o.square === "d5"),
    "expected White Nd5 outpost added",
  );

  // Pushing f2-f4 creates weak squares on e3/e4 (or e4 when no c/g pawn guards it)
  const beforeG4 = "4k3/8/8/8/8/8/PPPPPPPP/4K3 w - - 0 1";
  const g4Board = new Chess(beforeG4);
  g4Board.move("g4");
  const diffG4 = computeFactsDiff(beforeG4, g4Board.fen(), "g2g4");
  assert.ok(
    diffG4?.weakSquares?.added && diffG4.weakSquares.added.length > 0,
    "expected weak squares added after g4",
  );
});

test("popular trap role derivation and linear tree split", async () => {
  // Most-played opponent move is a popular trap; second opponent move becomes "main"
  const start = ["d4", "f5"];
  const xd = new Map<string, ChapterXdPosition>([
    [keyAfter(start), xdPosition(start, [
      { san: "e4", games: 600, white: 200, draws: 150, black: 250 },
      { san: "c4", games: 400, white: 180, draws: 120, black: 100 },
    ])],
  ]);
  const sfBySeq = new Map<string, SfSpec[]>([
    [keyAfter(start), [
      { san: "c4", cp: 20, wdl: [270, 500, 230] },
      { san: "e4", cp: -200, wdl: [100, 300, 600] },
    ]],
    [keyAfter([...start, "e4"]), [{ san: "fxe4", cp: 200, wdl: [600, 300, 100] }]],
    [keyAfter([...start, "c4"]), [{ san: "Nf6", cp: -10, wdl: [240, 500, 260] }]],
  ]);
  const maiaBySeq = new Map<string, MaiaSpec[]>([
    [keyAfter(start), [{ san: "e4", prob: 0.45 }, { san: "c4", prob: 0.55 }]],
  ]);

  const tree = await buildChapterTree(
    { rootLine: "1. d4 f5", side: "black", level: "intermediate", profile: "pratica", budget: { maxDepth: 2, maxNodes: 30 } },
    makeDeps({ xd, sfBySeq, maiaBySeq }),
  );
  const pack = await buildChapterPack(tree, { language: "pt-br" });
  const byId = new Map(pack.nodes.map((n) => [n.id, n]));

  assert.equal(byId.get("e2e4")?.role, "trap");
  assert.equal(byId.get("e2e4")?.trap?.popular, true);
  assert.equal(byId.get("c2c4")?.role, "main");

  // With only 1 main move and 1 direct trap (no alternatives), splitChapterPack keeps everything in trunk
  const split = splitChapterPack(pack);
  assert.equal(split.branches.length, 0);
  assert.equal(split.trunk.nodes.length, pack.nodes.length);
});


test("splitChapterPack caps the number of parts by grouping alternatives", async () => {
  const tree = await buildLeningradTreeWithTrap();
  const pack = await buildChapterPack(tree, { language: "en" });

  const uncapped = splitChapterPack(pack);
  assert.equal(uncapped.branches.length, 2);
  assert.deepEqual(uncapped.branches.map((b) => b.branchRootIds), [["c1f4"], ["e2e3"]]);

  const capped = splitChapterPack(pack, { maxParts: 2 });
  assert.equal(capped.branches.length, 1);
  assert.deepEqual(capped.branches[0].branchRootIds, ["c1f4", "e2e3"]);
  assert.equal(capped.branches[0].branchLabel, "5.Bf4 / 5.e3");

  // Still a partition: every node exactly once across trunk + branches.
  const ids = [capped.trunk, ...capped.branches].flatMap((part) => part.nodes.map((n) => n.id));
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(ids.length, pack.nodes.length);

  assert.throws(() => splitChapterPack(pack, { maxParts: 1 }), /maxParts/);
});

test("context notes are localized (Maia floor and opening character)", async () => {
  const tree = await buildLeningradTreeWithTrap();
  const character = { n: 200, decisive: 81, closed: 66, breadth: 64, endgame: 39 };
  const pt = await buildChapterPack(tree, { language: "pt-br", opening: null, character });
  assert.match(pt.context.maiaFloorNote ?? "", /Maia do navegador tem Elo mínimo de 1800/);
  assert.match(pt.context.characterNote ?? "", /percentis do caráter/);
  const en = await buildChapterPack(tree, { language: "en", opening: null, character: null });
  assert.match(en.context.maiaFloorNote ?? "", /minimum Elo of 1800/);
  assert.equal(en.context.characterNote, undefined);
});
