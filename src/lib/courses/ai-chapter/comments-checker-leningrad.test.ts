import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { buildChapterPack, type ChapterPack } from "./chapter-pack.ts";
import type { ChapterTree } from "./types.ts";
import { buildMinimalComment, checkNodeComment } from "./comments-checker.ts";

// Real Leningrad tree (5.Bg5 Ne4 6.Nxe4 fxe4 with the 7.Ne5? trap and its
// 7...d6 8.Qa4+ c6 9.Nxc6 bxc6 refutation), packed in both course languages.
// Each case is [language, nodeId, comment, expected, label]: wrong comments
// must fail and correct teacher-style comments must pass.
const tree = JSON.parse(
  readFileSync(new URL("./fixtures/leningrad-trap-tree.json", import.meta.url), "utf8"),
) as ChapterTree;

const CASES: Array<[ChapterPack["context"]["language"], string, string, "pass" | "fail", string]> = [
  ["en", "c1g5/f6e4/c3e4/f5e4/f3e5", "7.Ne5 looks natural, but it is a mistake: after 7...d6 the knight must retreat, and 8.Qa4+ c6 9.Nxc6 bxc6 wins material for us. Maia plays it 18% of the time.", "pass", "good trap comment"],
  ["en", "c1g5/f6e4/c3e4/f5e4/f3e5", "After 7.Ne5 we answer 7...Qxd2+ immediately.", "fail", "illegal numbered move"],
  ["en", "c1g5/f6e4/c3e4/f5e4/f3e5", "7.Ne5 is a mistake that Maia plays 45% of the time.", "fail", "wrong Maia %"],
  ["en", "c1g5/f6e4/c3e4/f5e4/f3e5", "After 7.Ne5 the position is equal.", "fail", "eval: equal vs winning"],
  ["en", "c1g5/f6e4/c3e4/f5e4/f3d2", "7.Nd2 attacks our pawn on e4. It is played in 83% of the database games.", "pass", "true attack + right %"],
  ["en", "c1g5/f6e4/c3e4/f5e4/f3d2", "7.Nd2 is played in 55% of the database games.", "fail", "wrong popularity"],
  ["en", "c1g5/f6e4/c3e4/f5e4/f3d2", "In this line Black scores 45% wins in the database games.", "fail", "wrong results %"],
  ["en", "c1g5/f6e4/c3e4/f5e4/f3d2", "After 7.Nd2 White is winning.", "fail", "eval: winning vs equal"],
  ["en", "c1g5/f6e4/c3e4/f5e4/f3d2", "Our pawn on e4 is isolated.", "fail", "fake isolated pawn"],
  ["en", "c1g5/f6e4/c3e4/f5e4/f3d2", "Our e-pawns on e7 and e4 are doubled, and the pawn on e4 is doubled.", "pass", "true doubled pawn"],
  ["en", "c1g5/f6e4/c3e4/f5e4/f3d2", "The f-file is open.", "fail", "open vs half-open file"],
  ["en", "c1g5/f6e4/c3e4/f5e4/f3d2", "The f-file is half-open for Black.", "pass", "true half-open file"],
  ["en", "c1g5/f6e4/c3e4/f5e4/f3d2", "White can also try Qxd7 here.", "fail", "illegal bare capture"],
  ["en", "c1g5/f6e4/c3e4/f5e4/f3d2", "This line was seen in about 400 games in the database.", "pass", "right game count"],
  ["en", "c1g5/f6e4/c3e4/f5e4/f3d2", "This line was seen in 900 games in the database.", "fail", "wrong game count"],
  ["en", "c1g5", "5.Bg5 attacks our knight on f6.", "pass", "true attack"],
  ["en", "c1g5", "5.Bg5 pins our knight on f6.", "fail", "fake pin (e7 pawn blocks)"],
  ["en", "c1g5", "If White later plays e3, the bishop on g5 would be cut off from the queenside.", "pass", "hypothetical, not checked"],
  ["en", "c1g5", "Players rated 1600-2000 meet 5.Bg5 in 100% of the database games here.", "pass", "Elo range + right %"],
  ["en", "c1g5", "5.Bg5 gives White a small advantage.", "fail", "eval side: favour is us"],
  ["en", "c1g5", "5.Bg5 is the only move in the database, but it gives us a small advantage.", "pass", "right eval + side"],
  ["pt-br", "c1g5/f6e4/c3e4/f5e4/f3d2", "As brancas jogam 7.Nd2, atacando o peão de e4, em 83% das partidas da base.", "pass", "pt good"],
  ["pt-br", "c1g5/f6e4/c3e4/f5e4/f3d2", "As brancas jogam 7.Nd2 em 60% das partidas da base.", "fail", "pt wrong %"],
  ["pt-br", "c1g5/f6e4/c3e4/f5e4/f3d2", "O nosso peão de e4 está isolado.", "fail", "pt fake isolated"],
  ["pt-br", "c1g5/f6e4/c3e4/f5e4/f3d2", "Depois de 7.Nd2 as brancas estão ganhando.", "fail", "pt eval"],
  ["pt-br", "c1g5/f6e4/c3e4/f5e4/f3e5", "7.Ne5 parece natural, mas perde: depois de 7...d6 8.Qa4+ c6 9.Nxc6 bxc6 ganhamos material. O Maia joga esse lance em 18% das vezes.", "pass", "pt good trap"],
  ["pt-br", "c1g5/f6e4/c3e4/f5e4/f3e5", "Depois de 7.Ne5 respondemos 7...Bxb2 na hora.", "fail", "pt illegal move"],
  ["en", "c1g5", "White develops the bishop to g5, the only move in the database games here. The idea is to pressure our knight on f6 and prepare e3. We respond with 5...Ne4, hitting the bishop and the knight on c3.", "pass", "fp: teacher 5.Bg5"],
  ["en", "c1g5/f6e4", "We jump into e4 with 5...Ne4, attacking the bishop on g5. It is played in 60% of the database games, and Black scores 37% wins.", "pass", "fp: 5...Ne4"],
  ["en", "c1g5/f6e4/c3e4", "White trades knights with 6.Nxe4, chosen in 83% of the games. We recapture with 6...fxe4, and the f-file becomes half-open for us.", "pass", "fp: future half-open"],
  ["en", "c1g5/f6e4/c3e4/f5e4", "After 6...fxe4 the knight on f3 is attacked, so White must decide where it goes. Our pawn on e4 gains space, but it can become a target.", "pass", "fp: knight attacked"],
  ["en", "c1g5/f6e4/c3e4/f5e4/f3d2", "7.Nd2 is the most common reply, in 83% of the database games, hitting the e4-pawn. We defend it with 7...d5, keeping a solid centre. The position is equal.", "pass", "fp: 7.Nd2 + equal"],
  ["en", "c1g5/f6e4/c3e4/f5e4/f3e5/d7d6", "7...d6! hits the knight on e5. It has no good square, and after 8.Qa4+ c6 9.Nxc6 bxc6 we win a piece and we are winning.", "pass", "fp: refutation"],
  ["en", "c1g5/f6e4/c3e4/f5e4/f3e5/d7d6/d1a4", "8.Qa4+ is White's best try: the queen checks our king and eyes the knight's escape. We block with 8...c6.", "pass", "fp: 8.Qa4+"],
  ["pt-br", "c1g5/f6e4/c3e4/f5e4/f3d2", "7.Nd2 é a resposta mais comum, em 83% das partidas da base, e ataca o peão de e4. Defendemos com 7...d5 e a posição fica igual.", "pass", "fp pt: 7.Nd2"],
  ["pt-br", "c1g5", "O bispo em g5 pressiona o nosso cavalo de f6. Com 5...Ne4, atacamos o bispo e trocamos peças.", "pass", "fp pt: 5.Bg5"],
  ["pt-br", "c1g5/f6e4/c3e4/f5e4/f3e5/d7d6", "7...d6! ataca o cavalo de e5. Depois de 8.Qa4+ c6 9.Nxc6 bxc6 ganhamos uma peça e estamos ganhando.", "pass", "fp pt: refutation"],
];

test("Leningrad pack: wrong comments fail and correct comments pass (en + pt-br)", async () => {
  const packs = {
    en: await buildChapterPack(tree, { language: "en" }),
    "pt-br": await buildChapterPack(tree, { language: "pt-br" }),
  };
  for (const [language, id, comment, expected, label] of CASES) {
    const pack = packs[language];
    const node = pack.nodes.find((n) => n.id === id);
    assert.ok(node, `${label}: node ${id}`);
    const result = checkNodeComment(pack, node, comment);
    assert.equal(
      result.ok ? "pass" : "fail",
      expected,
      `${label} (${language}): ${comment} -> ${JSON.stringify(result.issues)}`,
    );
  }
});

test("Leningrad pack: illegal move errors list the legal moves", async () => {
  const pack = await buildChapterPack(tree, { language: "en" });
  const node = pack.nodes.find((n) => n.id === "c1g5/f6e4/c3e4/f5e4/f3d2")!;
  const result = checkNodeComment(pack, node, "White can also try Qxd7 here.");
  assert.equal(result.ok, false);
  assert.match(result.issues[0].message, /Qxd7 is illegal here .*legal moves here: .*\bd5\b/);
});

test("Leningrad pack: minimal comments are full sentences and pass the checker", async () => {
  for (const language of ["en", "pt-br"] as const) {
    const pack = await buildChapterPack(tree, { language });
    for (const node of pack.nodes) {
      const minimal = buildMinimalComment(node, pack.context);
      const result = checkNodeComment(pack, node, minimal);
      assert.equal(result.ok, true, `${language} ${node.id}: ${minimal} -> ${JSON.stringify(result.issues)}`);
    }
    const trap = pack.nodes.find((n) => n.id === "c1g5/f6e4/c3e4/f5e4/f3e5")!;
    const text = buildMinimalComment(trap, pack.context);
    assert.match(text, language === "en" ? /^The opponent plays 7\.Ne5\. .*Warning: this is the trap move/ : /^O adversário joga 7\.Ne5\. .*Cuidado: este é o lance da armadilha/);
    assert.match(text, /7\.\.\.d6 8\.Qa4\+ c6 9\.Nxc6 bxc6/);
  }
});

test("minimal comment for a rare move with an under-1% share passes the checker", async () => {
  for (const language of ["en", "pt-br"] as const) {
    const pack = await buildChapterPack(tree, { language });
    const node = structuredClone(pack.nodes.find((n) => n.id === "c1g5/f6e4/c3e4/f5e4/f3d2")!);
    const under = language === "en" ? "under 1%" : "menos de 1%";
    node.popularity = {
      ...node.popularity!,
      games: 3,
      gamesText: language === "en" ? "3 games" : "3 partidas",
      sharePct: 0,
      shareText: under,
      text: language === "en" ? `${under} of the database games (3 games)` : `${under} das partidas da base (3 partidas)`,
    };
    delete node.results;
    const rare = { ...pack, nodes: pack.nodes.map((n) => (n.id === node.id ? node : n)) };
    const minimal = buildMinimalComment(node, rare.context);
    assert.match(minimal, new RegExp(under, "i"));
    const result = checkNodeComment(rare, node, minimal);
    assert.equal(result.ok, true, `${language}: ${minimal} -> ${JSON.stringify(result.issues)}`);
  }
});
