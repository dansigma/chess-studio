import assert from "node:assert/strict";
import test from "node:test";
import { Chess } from "chess.js";
import type { CourseLanguage } from "@/src/courses/types";
import { CHAPTER_PACK_VERSION, type ChapterPack, type ChapterPackNode } from "./chapter-pack.ts";
import {
  buildMinimalComment,
  checkChapterComments,
  checkNodeComment,
  replayPackPositions,
  validateAndRepairChapterComments,
  type RegenerateBatchInput,
} from "./comments-checker.ts";

/**
 * Helper to build a realistic small ChapterPack from a root line and child moves.
 * Root: 1.d4 d5 2.c4 e6 3.Nc3 Nf6 (Queen's Gambit Declined, White to move).
 * Children from root:
 *   - "c1g5" (4.Bg5): main, 71% (cerca de 4.100 partidas), results 42/34/24, equal
 *   - "c1g5/f8e7" (4...Be7): main, cerca de 30% (42 partidas), small_advantage for us
 *   - "c1g5/f6e4" (4...Ne4): trap, Maia 22%, loss 35%, winning for us, refutation 5.Bxd8
 *   - "c4d5" (4.cxd5): alternative, 18% (cerca de 820 partidas), equal
 *   - "c4d5/e6d5" (4...exd5): main, 95% (750 partidas), equal
 */
function makeFixturePack(language: CourseLanguage = "pt-br"): ChapterPack {
  const chess = new Chess();
  const rootMoves = ["d4", "d5", "c4", "e6", "Nc3", "Nf6"];
  for (const m of rootMoves) chess.move(m);
  const startFen = chess.fen();

  const isPt = language === "pt-br";

  const nodes: ChapterPackNode[] = [
    {
      id: "root",
      parentId: null,
      ply: 6,
      role: "main",
      move: null,
      opening: { eco: "D37", name: isPt ? "Gambito da Dama Recusado" : "Queen's Gambit Declined" },
      popularity: {
        games: 12450,
        gamesText: isPt ? "cerca de 12.000 partidas" : "about 12,000 games",
        text: isPt ? "cerca de 12.000 partidas na base" : "about 12,000 games in the database",
      },
      eval: {
        bucket: "equal",
        favor: "equal",
        label: isPt ? "igualdade" : "equal",
        source: "wdl",
        pv: "4.Bg5 Be7 5.e3 O-O",
      },
    },
    {
      id: "c1g5",
      parentId: "root",
      ply: 7,
      role: "main",
      move: { san: "Bg5", uci: "c1g5", moveNumber: 4, by: "our", label: "4.Bg5" },
      popularity: {
        games: 4123,
        gamesText: isPt ? "cerca de 4.100 partidas" : "about 4,100 games",
        sharePct: 71,
        shareText: "71%",
        text: isPt
          ? "71% das partidas da base (cerca de 4.100 partidas)"
          : "71% of the database games (about 4,100 games)",
      },
      results: {
        winPct: 42,
        drawPct: 34,
        lossPct: 24,
        scorePct: 59,
        sample: 4123,
        text: isPt
          ? "42% de vitórias, 34% de empates e 24% de derrotas para as brancas em cerca de 4.100 partidas da base"
          : "42% wins, 34% draws and 24% losses for White in about 4,100 games in the database",
      },
      eval: {
        bucket: "equal",
        favor: "equal",
        label: isPt ? "igualdade" : "equal",
        source: "wdl",
        pv: "4...Be7 5.e3 O-O 6.Nf3",
      },
    },
    {
      id: "c1g5/f8e7",
      parentId: "c1g5",
      ply: 8,
      role: "main",
      move: { san: "Be7", uci: "f8e7", moveNumber: 4, by: "opponent", label: "4...Be7" },
      popularity: {
        games: 42,
        gamesText: isPt ? "42 partidas" : "42 games",
        sharePct: 30,
        shareText: isPt ? "cerca de 30%" : "about 30%",
        text: isPt
          ? "cerca de 30% das partidas da base (42 partidas)"
          : "about 30% of the database games (42 games)",
      },
      eval: {
        bucket: "small_advantage",
        favor: "us",
        label: isPt ? "pequena vantagem nossa" : "small advantage for us",
        source: "wdl",
        pv: "5.e3 O-O 6.Nf3 h6",
      },
    },
    {
      id: "c1g5/f6e4",
      parentId: "c1g5",
      ply: 8,
      role: "trap",
      move: { san: "Ne4", uci: "f6e4", moveNumber: 4, by: "opponent", label: "4...Ne4" },
      eval: {
        bucket: "winning",
        favor: "us",
        label: isPt ? "posição ganha para nós" : "winning for us",
        source: "wdl",
        pv: "5.Bxd8 Nxc3 6.bxc3 Kxd8",
      },
      trap: {
        maiaProbPct: 22,
        maiaProbText: "22%",
        lossPct: 35,
        evalSource: "wdl",
        popular: false,
        refutation: {
          move: "5.Bxd8",
          line: "5.Bxd8 Nxc3 6.bxc3",
        },
      },
    },
    {
      id: "c4d5",
      parentId: "root",
      ply: 7,
      role: "alternative",
      move: { san: "cxd5", uci: "c4d5", moveNumber: 4, by: "our", label: "4.cxd5" },
      popularity: {
        games: 824,
        gamesText: isPt ? "cerca de 820 partidas" : "about 820 games",
        sharePct: 18,
        shareText: "18%",
        text: isPt
          ? "18% das partidas da base (cerca de 820 partidas)"
          : "18% of the database games (about 820 games)",
      },
      eval: {
        bucket: "equal",
        favor: "equal",
        label: isPt ? "igualdade" : "equal",
        source: "wdl",
        pv: "4...exd5 5.Bg5 c6",
      },
    },
    {
      id: "c4d5/e6d5",
      parentId: "c4d5",
      ply: 8,
      role: "main",
      move: { san: "exd5", uci: "e6d5", moveNumber: 4, by: "opponent", label: "4...exd5" },
      eval: {
        bucket: "equal",
        favor: "equal",
        label: isPt ? "igualdade" : "equal",
        source: "wdl",
        pv: "5.Bg5 c6 6.e3",
      },
    },
  ];

  return {
    kind: "ai-chapter-pack",
    version: CHAPTER_PACK_VERSION,
    context: {
      rootLine: "1.d4 d5 2.c4 e6 3.Nc3 Nf6",
      rootMoves,
      startFen,
      side: "white",
      level: "intermediate",
      eloLabel: "1600-2000",
      language,
      profile: "pratica",
      opening: { eco: "D37", name: isPt ? "Gambito da Dama Recusado" : "Queen's Gambit Declined" },
      character: null,
      popularitySource: {
        name: "Base XD",
        citationNote: isPt ? "Cite como partidas da base." : "Cite as database games.",
      },
      maiaElo: 1800,
    },
    nodes,
    meta: {
      totalNodes: nodes.length,
      budget: {
        maxBytes: 120 * 1024,
        actualBytes: 2048,
        trimmed: false,
        droppedFields: [],
        droppedNodes: 0,
      },
    },
  };
}

test("replayPackPositions replays root and child FENs from startFen and UCI paths", () => {
  const pack = makeFixturePack("en");
  const positions = replayPackPositions(pack);
  assert.equal(positions.size, pack.nodes.length);
  const bg5 = positions.get("c1g5")!;
  assert.equal(bg5.parentFen, pack.context.startFen);
  assert.match(bg5.fen, /3p2B1/); // Bishop on g5 with Black pawn on d5
  const be7 = positions.get("c1g5/f8e7")!;
  assert.equal(be7.parentFen, bg5.fen);
});

test("cited moves: catches illegal moves while accepting legal bare SAN and pack lines", () => {
  const pack = makeFixturePack("en");
  const positions = replayPackPositions(pack);
  const bg5 = pack.nodes.find((n) => n.id === "c1g5")!;

  // Illegal numbered move (4...Bxe5 is illegal here)
  const illegalNumbered = checkNodeComment(
    pack,
    bg5,
    "After 4.Bg5, Black can try 4...Bxe5 to simplify.",
    positions,
  );
  assert.equal(illegalNumbered.ok, false);
  assert.ok(illegalNumbered.issues.some((i) => i.kind === "move" && i.message.includes("4...Bxe5")));

  // Illegal bare SAN (Qh5 is illegal from Bg5 position and not in pack lines)
  const illegalBare = checkNodeComment(
    pack,
    bg5,
    "4.Bg5 prepares Qh5 immediately.",
    positions,
  );
  assert.equal(illegalBare.ok, false);
  assert.ok(illegalBare.issues.some((i) => i.kind === "move" && i.message.includes("Qh5")));

  // Legal bare SAN (Be7 is legal from Bg5 position; Bg5 is legal from parent)
  const legalBare = checkNodeComment(
    pack,
    bg5,
    "4.Bg5 pins the knight on f6; Be7 is the natural reply.",
    positions,
  );
  assert.equal(legalBare.ok, true, JSON.stringify(legalBare.issues));

  // Move from a pack line (6.Nf3 and O-O are in bg5.eval.pv "4...Be7 5.e3 O-O 6.Nf3")
  const fromPackLine = checkNodeComment(
    pack,
    bg5,
    "The main continuation runs 4...Be7 5.e3 O-O 6.Nf3, leading to equality.",
    positions,
  );
  assert.equal(fromPackLine.ok, true, JSON.stringify(fromPackLine.issues));

  // Bare square names like d5/f6/e4 in prose are NOT flagged as illegal moves
  const squaresInProse = checkNodeComment(
    pack,
    bg5,
    "4.Bg5 increases pressure on d5 and pins the knight on f6.",
    positions,
  );
  assert.equal(squaresInProse.ok, true, JSON.stringify(squaresInProse.issues));
});

test("cited numbers: catches wrong percentages, wrong results, wrong counts; respects cerca de/about tolerance and ignores Elo", () => {
  const packPt = makeFixturePack("pt-br");
  const positionsPt = replayPackPositions(packPt);
  const bg5 = packPt.nodes.find((n) => n.id === "c1g5")!;
  const be7 = packPt.nodes.find((n) => n.id === "c1g5/f8e7")!;
  const exd5 = packPt.nodes.find((n) => n.id === "c4d5/e6d5")!;

  // Wrong percentage (45% vs 71%)
  const wrongPct = checkNodeComment(
    packPt,
    bg5,
    "4.Bg5 aparece em 45% das partidas da base.",
    positionsPt,
  );
  assert.equal(wrongPct.ok, false);
  assert.ok(wrongPct.issues.some((i) => i.kind === "number" && i.message.includes("45%")));

  // Exact percentage & rounded game count & Elo (1600-2000) & pawn count (2 peões) pass
  const validPt = checkNodeComment(
    packPt,
    bg5,
    "Para jogadores de 1600 a 2000, 4.Bg5 aparece em 71% das partidas da base (cerca de 4.100 partidas), sem sacrificar 2 peões.",
    positionsPt,
  );
  assert.equal(validPt.ok, true, JSON.stringify(validPt.issues));

  // "cerca de" tolerance on exact pack share (70% vs 71% with "cerca de" passes)
  const approxExact = checkNodeComment(
    packPt,
    bg5,
    "4.Bg5 surge em cerca de 70% das partidas da base.",
    positionsPt,
  );
  assert.equal(approxExact.ok, true, JSON.stringify(approxExact.issues));

  // "cerca de 30%" pack share: 28%..32% passes, 40% fails
  const approxPackOk = checkNodeComment(
    packPt,
    be7,
    "4...Be7 ocorre em cerca de 30% das partidas da base (42 partidas).",
    positionsPt,
  );
  assert.equal(approxPackOk.ok, true, JSON.stringify(approxPackOk.issues));

  const approxPackClose = checkNodeComment(
    packPt,
    be7,
    "4...Be7 ocorre em cerca de 32% das partidas da base.",
    positionsPt,
  );
  assert.equal(approxPackClose.ok, true, JSON.stringify(approxPackClose.issues));

  const approxPackWrong = checkNodeComment(
    packPt,
    be7,
    "4...Be7 ocorre em cerca de 40% das partidas da base.",
    positionsPt,
  );
  assert.equal(approxPackWrong.ok, false);

  // Wrong results percentages (55% vitórias vs 42%)
  const wrongResults = checkNodeComment(
    packPt,
    bg5,
    "4.Bg5 registra 55% de vitórias, 34% de empates e 24% de derrotas.",
    positionsPt,
  );
  assert.equal(wrongResults.ok, false);
  assert.ok(wrongResults.issues.some((i) => i.kind === "number" && i.message.includes("55%")));

  // Correct results percentages pass
  const rightResults = checkNodeComment(
    packPt,
    bg5,
    "4.Bg5 registra 42% de vitórias, 34% de empates e 24% de derrotas em cerca de 4.100 partidas da base.",
    positionsPt,
  );
  assert.equal(rightResults.ok, true, JSON.stringify(rightResults.issues));

  // Percentage cited on node with NO popularity/results fails
  const pctWhereNone = checkNodeComment(
    packPt,
    exd5,
    "4...exd5 aparece em 80% das partidas da base.",
    positionsPt,
  );
  assert.equal(pctWhereNone.ok, false);
  assert.ok(pctWhereNone.issues.some((i) => i.kind === "number"));

  // Wrong game count fails
  const wrongCount = checkNodeComment(
    packPt,
    be7,
    "4...Be7 foi jogado em 900 partidas da base.",
    positionsPt,
  );
  assert.equal(wrongCount.ok, false);
  assert.ok(wrongCount.issues.some((i) => i.kind === "number" && i.message.includes("900 partidas")));
});

test("evaluation check: flags winning vs equal mismatch in both directions (pt-br and en)", () => {
  const packEn = makeFixturePack("en");
  const posEn = replayPackPositions(packEn);
  const bg5En = packEn.nodes.find((n) => n.id === "c1g5")!; // eval: equal
  const trapEn = packEn.nodes.find((n) => n.id === "c1g5/f6e4")!; // eval: winning for us

  // Saying "winning" when Stockfish says equal -> FAIL
  const winOnEqualEn = checkNodeComment(
    packEn,
    bg5En,
    "4.Bg5 gives White a winning position immediately.",
    posEn,
  );
  assert.equal(winOnEqualEn.ok, false);
  assert.ok(winOnEqualEn.issues.some((i) => i.kind === "eval"));

  // Saying "equal" when Stockfish says winning -> FAIL
  const equalOnWinEn = checkNodeComment(
    packEn,
    trapEn,
    "After 4...Ne4, the position is equal.",
    posEn,
  );
  assert.equal(equalOnWinEn.ok, false);
  assert.ok(equalOnWinEn.issues.some((i) => i.kind === "eval"));

  // Reversing winning side -> FAIL
  const wrongSideEn = checkNodeComment(
    packEn,
    trapEn,
    "4...Ne4 is winning for Black.",
    posEn,
  );
  assert.equal(wrongSideEn.ok, false);
  assert.ok(wrongSideEn.issues.some((i) => i.kind === "eval"));

  // Correct evaluations pass
  assert.equal(
    checkNodeComment(packEn, bg5En, "4.Bg5 leads to an equal position.", posEn).ok,
    true,
  );
  assert.equal(
    checkNodeComment(packEn, trapEn, "4...Ne4 is a blunder and winning for White after 5.Bxd8.", posEn).ok,
    true,
  );

  // PT-BR both directions
  const packPt = makeFixturePack("pt-br");
  const posPt = replayPackPositions(packPt);
  const bg5Pt = packPt.nodes.find((n) => n.id === "c1g5")!;
  const trapPt = packPt.nodes.find((n) => n.id === "c1g5/f6e4")!;

  assert.equal(
    checkNodeComment(packPt, bg5Pt, "4.Bg5 deixa a posição ganha para as brancas.", posPt).ok,
    false,
  );
  assert.equal(
    checkNodeComment(packPt, trapPt, "4...Ne4 mantém a igualdade na posição.", posPt).ok,
    false,
  );
  assert.equal(
    checkNodeComment(packPt, trapPt, "4...Ne4 deixa a posição ganha para nós; a refutação é 5.Bxd8 Nxc3 6.bxc3.", posPt).ok,
    true,
  );
});

test("positional claims: catches fake isolated pawn and accepts true claims in pt-br and en", () => {
  const packPt = makeFixturePack("pt-br");
  const posPt = replayPackPositions(packPt);
  const bg5Pt = packPt.nodes.find((n) => n.id === "c1g5")!;
  const exd5Pt = packPt.nodes.find((n) => n.id === "c4d5/e6d5")!;

  // Fake isolated pawn: d4 has a c4 pawn next to it (not isolated!)
  const fakeIsolatedPt = checkNodeComment(
    packPt,
    bg5Pt,
    "4.Bg5 deixa o peão isolado em d4 vulnerável.",
    posPt,
  );
  assert.equal(fakeIsolatedPt.ok, false);
  assert.ok(fakeIsolatedPt.issues.some((i) => i.kind === "claim" && i.message.includes("d4")));

  // True pin claim passes: Bg5 pins Nf6 to Qd8!
  const truePinPt = checkNodeComment(
    packPt,
    bg5Pt,
    "4.Bg5 crava o cavalo de f6: o bispo em g5 crava o cavalo de f6.",
    posPt,
  );
  assert.equal(truePinPt.ok, true, JSON.stringify(truePinPt.issues));

  // True half-open file claim after 4.cxd5 exd5: c-file is half-open for White, e-file is half-open for Black
  const trueFilePt = checkNodeComment(
    packPt,
    exd5Pt,
    "4...exd5 deixa a coluna c semiaberta para as brancas.",
    posPt,
  );
  assert.equal(trueFilePt.ok, true, JSON.stringify(trueFilePt.issues));

  // False open file claim on d-file (pawns on d4 and d5)
  const fakeOpenFilePt = checkNodeComment(
    packPt,
    exd5Pt,
    "A coluna d está aberta para as torres.",
    posPt,
  );
  assert.equal(fakeOpenFilePt.ok, false);
  assert.ok(fakeOpenFilePt.issues.some((i) => i.kind === "claim" && i.message.includes("d-file")));

  // English fake isolated pawn & true pin
  const packEn = makeFixturePack("en");
  const posEn = replayPackPositions(packEn);
  const bg5En = packEn.nodes.find((n) => n.id === "c1g5")!;
  assert.equal(
    checkNodeComment(packEn, bg5En, "The isolated pawn on d4 is weak.", posEn).ok,
    false,
  );
  assert.equal(
    checkNodeComment(packEn, bg5En, "The bishop on g5 pins the knight on f6.", posEn).ok,
    true,
  );
});

test("buildMinimalComment produces data-only comments that pass validation in both pt-br and en", () => {
  for (const lang of ["pt-br", "en"] as const) {
    const pack = makeFixturePack(lang);
    const comments: Record<string, string> = {};
    for (const node of pack.nodes) {
      comments[node.id] = buildMinimalComment(node, pack.context);
      assert.ok(comments[node.id].length > 0);
    }
    const checks = checkChapterComments(pack, comments);
    for (const [id, result] of checks) {
      assert.equal(result.ok, true, `minimal comment failed for ${lang}/${id}: ${JSON.stringify(result.issues)}`);
    }
  }
});

test("validateAndRepairChapterComments: regenerates all failures in ONE batch call, flags second failures, and reports accurate counts", async () => {
  const pack = makeFixturePack("pt-br");

  const initialComments: Record<string, string> = {
    root: "Posição inicial do Gambito da Dama Recusado, em igualdade.",
    c1g5: "4.Bg5 aparece em 45% das partidas da base e deixa o peão isolado em d4.", // FAILS: wrong % + fake isolated pawn
    "c1g5/f8e7": "4...Be7 ocorre em cerca de 30% das partidas da base (42 partidas).", // PASSES
    "c1g5/f6e4": "4...Ne4 mantém a igualdade na posição.", // FAILS: eval mismatch
    c4d5: "4.cxd5 prepara 4...Bxe5 em 18% das partidas da base.", // FAILS: illegal move
    "c4d5/e6d5": "4...exd5 mantém a igualdade.", // PASSES
  };

  const calls: RegenerateBatchInput[] = [];
  const result = await validateAndRepairChapterComments(pack, initialComments, async (input) => {
    calls.push(input);
    return {
      ok: true,
      comments: {
        // Fixed properly -> should become "regenerated"
        c1g5: "4.Bg5 aparece em 71% das partidas da base (cerca de 4.100 partidas) e mantém a igualdade.",
        // Still broken on second try -> should become minimal comment + "flagged"
        "c1g5/f6e4": "4...Ne4 ainda mantém a igualdade na posição.",
        // Fixed properly -> should become "regenerated"
        c4d5: "4.cxd5 aparece em 18% das partidas da base e leva à igualdade após 4...exd5.",
      },
    };
  });

  // Regenerate was called ONCE with all 3 failing targets together
  assert.equal(calls.length, 1);
  assert.equal(calls[0].mode, "regenerate");
  assert.deepEqual(
    calls[0].targets.map((t) => t.nodeId),
    ["c1g5", "c1g5/f6e4", "c4d5"],
  );
  // Each target carries its specific error
  assert.match(calls[0].targets[0].error, /45%/);
  assert.match(calls[0].targets[0].error, /d4/);
  assert.match(calls[0].targets[1].error, /igualdade/i);
  assert.match(calls[0].targets[2].error, /4\.\.\.Bxe5/);

  // Report counts
  assert.equal(result.report.total, 6);
  assert.equal(result.report.passed, 3);
  assert.equal(result.report.regenerated, 2);
  assert.equal(result.report.flagged, 1);
  assert.deepEqual(result.flaggedNodeIds, ["c1g5/f6e4"]);

  // Per-node statuses
  assert.equal(result.report.nodes["root"].status, "passed");
  assert.equal(result.report.nodes["c1g5"].status, "regenerated");
  assert.equal(result.report.nodes["c1g5"].needsReview, false);
  assert.equal(result.report.nodes["c1g5/f6e4"].status, "flagged");
  assert.equal(result.report.nodes["c1g5/f6e4"].needsReview, true);
  assert.ok(result.report.nodes["c1g5/f6e4"].errors.length > 0);
  assert.equal(result.report.nodes["c4d5"].status, "regenerated");

  // Flagged node received the minimal data-only comment
  const trapNode = pack.nodes.find((n) => n.id === "c1g5/f6e4")!;
  assert.equal(result.comments["c1g5/f6e4"], buildMinimalComment(trapNode, pack.context));
});

test("validateAndRepairChapterComments: when regenerate fails entirely, all failing nodes become minimal comments and flagged", async () => {
  const pack = makeFixturePack("en");
  const initialComments: Record<string, string> = {
    root: "Starting position for Queen's Gambit Declined.",
    c1g5: "4.Bg5 appears in 12% of the database games.", // FAILS
    "c1g5/f8e7": "4...Be7 is played in about 30% of the database games.", // PASSES
    "c1g5/f6e4": "4...Ne4 leaves an equal position.", // FAILS
    c4d5: "4.cxd5 is played in 18% of the database games.", // PASSES
    "c4d5/e6d5": "4...exd5 keeps the position equal.", // PASSES
  };

  let callCount = 0;
  const result = await validateAndRepairChapterComments(pack, initialComments, async () => {
    callCount += 1;
    throw new Error("upstream 503");
  });

  assert.equal(callCount, 1);
  assert.equal(result.report.passed, 4);
  assert.equal(result.report.regenerated, 0);
  assert.equal(result.report.flagged, 2);
  assert.deepEqual(result.flaggedNodeIds, ["c1g5", "c1g5/f6e4"]);

  for (const id of result.flaggedNodeIds) {
    const node = pack.nodes.find((n) => n.id === id)!;
    assert.equal(result.comments[id], buildMinimalComment(node, pack.context));
    assert.equal(result.report.nodes[id].needsReview, true);
    assert.ok(result.report.nodes[id].errors.some((e) => e.includes("upstream 503")));
  }
});

test("validateAndRepairChapterComments: skips regenerate call when every node passes", async () => {
  const pack = makeFixturePack("en");
  const initialComments: Record<string, string> = {};
  for (const node of pack.nodes) {
    initialComments[node.id] = buildMinimalComment(node, pack.context);
  }

  let called = false;
  const result = await validateAndRepairChapterComments(pack, initialComments, async () => {
    called = true;
    return { ok: true, comments: {} };
  });

  assert.equal(called, false);
  assert.equal(result.report.passed, pack.nodes.length);
  assert.equal(result.report.regenerated, 0);
  assert.equal(result.report.flagged, 0);
  assert.deepEqual(result.flaggedNodeIds, []);
});

test("model-game citations accept Base XD names and reject games absent from the current node", () => {
  const pack = makeFixturePack("en");
  const [root, child] = pack.nodes;
  root.games = [{
    id: "1",
    white: "Carlsen, Magnus",
    black: "Vachier-Lagrave, Maxime",
    year: 2019,
    event: "Test tournament",
    result: "draw",
    citation: "Carlsen–Vachier-Lagrave, 2019",
  }];

  for (const citation of [
    "Carlsen–Vachier-Lagrave, 2019",
    "See Carlsen-Vachier-Lagrave, 2019",
    "In Carlsen–Vachier-Lagrave, 2019 White doubled rooks.",
    "Na partida Carlsen–Vachier-Lagrave, 2019, as brancas dobraram as torres.",
    "Compare Magnus Carlsen–Vachier-Lagrave, 2019.",
    "Carlsen – Vachier-Lagrave, 2019",
    "Carlsen—Vachier-Lagrave, 2019",
    "Carlsen - Vachier-Lagrave, 2019",
    "Magnus Carlsen–Maxime Vachier-Lagrave, 2019",
    "Carlsen, Magnus–Vachier-Lagrave, Maxime, 2019",
  ]) {
    assert.equal(checkNodeComment(pack, root, citation).ok, true, citation);
  }

  for (const citation of [
    "Carlsen–Vachier-Lagrave, 2020",
    "Vachier-Lagrave–Carlsen, 2019",
    "Unknown–Player, 2019",
    "Unknown – Player, 2019",
    "Unknown—Player, 2019",
    "Fischer - Spassky, 1972",
    "{{ game 1 }}",
    "{{game:1}}",
    "Carlsen–Vachier-Lagrave, 2019; Carlsen–Vachier-Lagrave, 2019",
  ]) {
    assert.ok(checkNodeComment(pack, root, citation).issues.some((issue) => issue.kind === "game"), citation);
  }
  assert.ok(checkNodeComment(pack, child, "Carlsen–Vachier-Lagrave, 2019")
    .issues.some((issue) => issue.kind === "game"));
  assert.equal(checkNodeComment(pack, child, "Opening plans – Middlegame ideas, 2019–2020.").ok, true);
  // Long runs of capitalised words or hyphens stay linear.
  for (const prose of ["A-".repeat(5000), "Alpha Beta, Gamma de la Delta-Echo ".repeat(500), "Ab-Cd ".repeat(2000) + ", 2019"]) {
    const started = performance.now();
    checkNodeComment(pack, child, prose);
    assert.ok(performance.now() - started < 1000, `slow on ${prose.slice(0, 20)}…`);
  }
});

test("an unsupported model game is sent to comment regeneration", async () => {
  const pack = makeFixturePack("en");
  const initial = Object.fromEntries(pack.nodes.map((node) => [node.id, buildMinimalComment(node, pack.context)]));
  initial.root = "See Carlsen–Caruana, 2019.";
  const result = await validateAndRepairChapterComments(pack, initial, async ({ targets }) => {
    assert.deepEqual(targets.map((target) => target.nodeId), ["root"]);
    assert.match(targets[0].error, /absent from this node's Base XD games/);
    return { ok: true, comments: { root: "Watch for the central pawn break." } };
  });
  assert.equal(result.comments.root, "Watch for the central pawn break.");
});
