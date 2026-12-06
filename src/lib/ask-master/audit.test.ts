import assert from "node:assert/strict";
import test from "node:test";
import { Chess, DEFAULT_POSITION } from "chess.js";
import { auditAnswer, extractClaims, replayAnswerPosition, offEngineLines, proseClaims, stripCopiedExampleRun, stripFalse, stripUnknownGames } from "./audit.ts";

test("extracts claims and hides missing, malformed and truncated metadata", () => {
  const claim = { type: "pins", piece: "Re1", target: "e7" };
  assert.deepEqual(extractClaims(`Draft.<claims>${JSON.stringify([claim])}</claims>`), {
    body: "Draft.", claims: [claim],
  });
  for (const text of [
    "Draft.", "Draft.<claims>not JSON</claims>", "Draft.<claims>[{}]</claims>",
    "Draft.<claims>[", "Draft.</claims>",
  ]) {
    assert.deepEqual(extractClaims(text), { body: "Draft.", claims: [] });
  }
});

test("checks the pinning piece, blocked diagonal, defense, hanging piece and threats", () => {
  const position = replayAnswerPosition("4k3/4n3/8/3p1B2/2N5/3P4/8/4R1K1 w - - 0 1", undefined);
  const audit = auditAnswer("", [
    { type: "pins", piece: "Re1", target: "e7" },
    { type: "pins", piece: "Re1", target: "c4" },
    { type: "attacks", piece: "Bf5", target: "c2" },
    { type: "defends", piece: "Pd3", target: "c4" },
    { type: "hanging", piece: "Nc4" },
    { type: "threatens", piece: "d5", target: "c4" },
    { type: "threatens", piece: "d5", target: "e7" },
  ], position);
  assert.equal(audit.ok, false);
  assert.deepEqual(audit.falseClaims.map(({ claim }) => "target" in claim ? claim.target : undefined), ["c4", "c2", "e7"]);
  assert.match(audit.falseClaims[0].truth, /e7/);
});

test("drops the sentence around an illegal line instead of leaving a gap", () => {
  const position = replayAnswerPosition(DEFAULT_POSITION, undefined);
  const body = "### Linha principal\nO engine aponta [[1.e5]] como continuação principal. A avaliação é de igualdade.";
  const audit = auditAnswer(body, [], position);
  assert.deepEqual(audit.illegalLines, ["1.e5"]);
  assert.equal(stripFalse(body, audit), "### Linha principal\nA avaliação é de igualdade.");
  const unclosed = "O engine aponta [[1.e5]] e [[ fica solto. Desenvolva.";
  assert.equal(stripFalse(unclosed, auditAnswer(unclosed, [], position)), "Desenvolva.");
  const note = "O engine aponta [[1.e5]] e a nota [[aberta]]. Desenvolva.";
  assert.equal(stripFalse(note, auditAnswer(note, [], position)), "Desenvolva.");
});

test("checks historical lines only when replay reaches the current board", () => {
  const chess = new Chess();
  chess.move("c4");
  chess.move("e5");
  const position = replayAnswerPosition(chess.fen(), { moves: ["c4", "e5"] });
  const body = "[[1...c5 2.Nf3]] [[2.Nf3]] [[2.Bh8]]";
  assert.deepEqual(auditAnswer(body, [], position).illegalLines, ["2.Bh8"]);
  const divergent = replayAnswerPosition(chess.fen(), { moves: ["d4", "d5"] });
  assert.deepEqual(auditAnswer(body, [], divergent).illegalLines, ["1...c5 2.Nf3", "2.Bh8"]);
  const customFen = "4k3/8/8/8/8/8/8/4K2R w - - 0 23";
  const custom = new Chess(customFen);
  custom.move("Rh2");
  const customPosition = replayAnswerPosition(custom.fen(), { startFen: customFen, moves: ["Rh2"] });
  assert.equal(auditAnswer("[[23.Rh3]]", [], customPosition).ok, true);
});

test("removes whole false sentences and illegal lines while keeping nearby prose and legal lines", () => {
  const position = replayAnswerPosition(DEFAULT_POSITION, undefined);
  const body = "Try [[1.e4 e5]]. The bishop on c1 attacks h6. Develop a knight. [[1.Bh6]]";
  const audit = auditAnswer(body, [{ type: "attacks", piece: "Bc1", target: "h6" }], position);
  assert.equal(stripFalse(body, audit), "Try [[1.e4 e5]]. Develop a knight.");
});

test("rejects the production claim that the d-file is open and strips its sentence", () => {
  const position = replayAnswerPosition("rn1qkb1r/pp2pppp/5n2/2pp1b2/3P1B2/2N1PP2/PPP3PP/R2QKBNR b KQkq - 0 5", undefined);
  const { body, claims } = extractClaims(
    'Os reis ainda não rocaram: o branco está em e1 e o preto em e8, ambos com a coluna d aberta na frente do rei. ' +
    'Desenvolva as peças.<claims>[{"type":"file","file":"d","state":"open"}]</claims>',
  );
  const audit = auditAnswer(body, claims, position);
  assert.equal(audit.ok, false);
  assert.equal(audit.falseClaims[0].truth, "d-file is closed (pawns on d4 and d5).");
  assert.equal(stripFalse(body, audit), "Desenvolva as peças.");
});

test("checks half-open files for the named side on the current board", () => {
  const chess = new Chess();
  const moves = "d4 d5 c4 e6 Nc3 Nf6 cxd5 exd5".split(" ");
  for (const move of moves) chess.move(move);
  const position = replayAnswerPosition(chess.fen(), { moves });
  const valid = { type: "file", file: "c", state: "half-open", for: "white" } as const;
  assert.equal(auditAnswer("", [valid], position).ok, true);
  const body = "A coluna de c está semi-aberta para as pretas. Observe a coluna c.";
  const audit = auditAnswer(body, [{ ...valid, for: "black" }], position);
  assert.match(audit.falseClaims[0].truth, /half-open for White/);
  assert.equal(stripFalse(body, audit), "Observe a coluna c.");
});

test("checks pawn traits and castling status and strips false claims in prose", () => {
  const position = replayAnswerPosition("4k3/3p4/8/8/3P4/8/8/4K3 w - - 0 1", undefined);
  assert.equal(auditAnswer("", [
    { type: "pawn", square: "d4", kind: "isolated" },
    { type: "king", side: "white", state: "uncastled" },
  ], position).ok, true);
  const body = "O peão de d4 está isolado. As brancas têm peões dobrados em d4. O rei branco já rocou.";
  const audit = auditAnswer(body, [
    { type: "pawn", square: "d4", kind: "doubled" },
    { type: "king", side: "white", state: "castled" },
  ], position);
  assert.deepEqual(audit.falseClaims.map(({ truth }) => truth), [
    "Pawn traits on d4: isolated.",
    "The white king is uncastled on e1.",
  ]);
  assert.equal(stripFalse(body, audit), "O peão de d4 está isolado.");
});

test("checks a pawn break against the computed targets for its side", () => {
  const chess = new Chess();
  for (const move of ["e4", "e6", "d4", "d5", "e5"]) chess.move(move);
  const position = replayAnswerPosition(chess.fen(), undefined);
  assert.equal(auditAnswer("", [{ type: "break", side: "black", move: "c5" }], position).ok, true);
  const body = "White can use the c5 pawn break. Build pressure on c5.";
  const audit = auditAnswer(body, [{ type: "break", side: "white", move: "c5" }], position);
  assert.equal(audit.ok, false);
  assert.equal(stripFalse(body, audit), "Build pressure on c5.");
});

test("ignores malformed structural claim metadata", () => {
  for (const claim of [
    { type: "file", file: "i", state: "open" },
    { type: "file", file: "c", state: "empty" },
    { type: "file", file: "c", state: "half-open" },
    { type: "file", file: "c", state: "half-open", for: "w" },
    { type: "pawn", square: "d9", kind: "isolated" },
    { type: "pawn", square: "d4", kind: "blocked" },
    { type: "king", side: "w", state: "castled" },
    { type: "king", side: "white", state: "can-castle" },
    { type: "break", side: "black", move: "c7c5" },
    { type: "break", move: "c5" },
  ]) {
    assert.deepEqual(extractClaims(`Draft.<claims>${JSON.stringify([claim])}</claims>`), {
      body: "Draft.", claims: [],
    });
  }
});

test("drops the sentence holding a copied style-example run (SIG-1675)", () => {
  const body = "Frase sintética de voz para o teste da rota aqui. Desenvolva o centro.";
  assert.equal(
    stripCopiedExampleRun(body, "Frase sintética de voz para o teste da rota aqui"),
    "Desenvolva o centro.",
  );
  assert.equal(stripCopiedExampleRun(body, "frase que não existe"), body);
});

test("drops sentences citing games missing from the pack", () => {
  const context = { xdGames: [{ id: "g1" }] };
  assert.equal(
    stripUnknownGames("Play c5. See {{game:g1}}. Strong games like {{game:x}} and {{game:<id>}} show it.", context),
    "Play c5. See {{game:g1}}.",
  );
  assert.equal(stripUnknownGames("Play c5. Games like {{game:g1}} show it.", {}), "Play c5.");
  assert.equal(stripUnknownGames("Play [[8...O-O 9.Ne5]]. Fine.", context), "Play [[8...O-O 9.Ne5]]. Fine.");
});

// Sindarov–Gukesh, move 39: the answer invented a rook on g1 and misread the files.
const endgameFen = "r2r2k1/1pp2p2/2n4B/2p4R/2P2P2/1PbN3P/8/3R2K1 w - - 0 39";
const endgame = { currentFen: endgameFen, lineFens: [], lineStartPly: 0 };

test("reads pieces on squares and file openness from the prose", () => {
  const body = [
    "O lance natural é Kh1, liberando a torre de g1 para entrar em jogo.",
    "A coluna f está meio-aberta para as brancas e as colunas g e h estão meio-abertas para as negras.",
    "O cavalo de d3 está cravado pela torre preta de d8.",
  ].join(" ");
  const audit = auditAnswer(body, [], endgame);
  assert.deepEqual(audit.falseClaims.map(({ claim }) => claim), [
    { type: "on", piece: "R", square: "g1" },
    { type: "file", file: "f", state: "half-open", for: "white" },
    { type: "file", file: "g", state: "half-open", for: "black" },
  ]);
  assert.match(audit.falseClaims[0].truth, /White king/);
  assert.equal(stripFalse(body, audit), "O cavalo de d3 está cravado pela torre preta de d8.");
});

test("skips piece mentions in sentences about a later position", () => {
  const body = "Depois de [[39.Rg5+ Kh8]], a torre em g5 controla a coluna g.";
  assert.deepEqual(proseClaims(body, endgame).filter(({ type }) => type === "on"), []);
});

test("flags lines from the current position that leave the engine lines", () => {
  const context = {
    engine: [{ san: ["Rg5+", "Kh8", "Rh5+", "Kg8"] }, { san: ["Kf1", "Bb4", "Rg5+", "Kh7"] }],
    lichess: [], xd: [],
  };
  const body = "Repita com [[39.Rg5+ Kh8 40.Rh5+]]. Para jogar, [[39.Kh1 Ne5 40.Rg5+ Ng6 41.Rxc5]] ganha o peão. Ou [[39.Kf1]].";
  const audit = auditAnswer(body, [], endgame, context);
  assert.deepEqual(audit.unverifiedLines, [{ raw: "39.Kh1 Ne5 40.Rg5+ Ng6 41.Rxc5" }]);
  assert.equal(stripFalse(body, audit), "Repita com [[39.Rg5+ Kh8 40.Rh5+]]. Ou [[39.Kf1]].");

  const deviates = "Repita com [[39.Rg5+ Kh7 40.Rh5]].";
  const partial = auditAnswer(deviates, [], endgame, context);
  assert.deepEqual(partial.unverifiedLines, [{ raw: "39.Rg5+ Kh7 40.Rh5", keep: "39.Rg5+" }]);
  assert.equal(stripFalse(deviates, partial), "Repita com [[39.Rg5+]].");
  assert.deepEqual(offEngineLines(body, endgame, {}), []);
});

const ruyFen = "1rbq1rk1/b1p2ppp/p1np1n2/Pp2p3/3PP3/1BP1BN1P/1P3PP1/RN1Q1RK1 b - - 0 12";
const ruy = { currentFen: ruyFen, lineFens: [], lineStartPly: 0 };

test("checks the attacker the prose names for a loose or attacked piece", () => {
  const wrong = "The pawn on e4 is hanging to the knight on c6, so Black must decide.";
  assert.deepEqual(proseClaims(wrong, ruy).filter(({ type }) => type === "attacks"), [{ type: "attacks", piece: "Nc6", target: "e4" }]);
  const audit = auditAnswer(wrong, [], ruy);
  assert.equal(audit.ok, false);
  assert.match(audit.falseClaims[0].truth, /Attacked squares/);
  for (const right of [
    "The pawn on e4 is hanging to the knight on f6.",
    "O peão de e4 está atacado pelo cavalo de f6.",
    "O cavalo de f6 ataca o peão de e4.",
    "The knight on f6 attacks the pawn on e4.",
  ]) assert.equal(auditAnswer(right, [], ruy).ok, true, right);
  assert.equal(auditAnswer("O cavalo de c6 ataca o peão de e4.", [], ruy).ok, false);
});

test("reads defends, pins, hanging, pawn traits and outposts from en and pt-br prose", () => {
  // Re1 pins Ne7 to Ke8; Pd3 defends Nc4; Nc4 is hanging (attacked by Pd5, defended by Pd3, wait: d5 pawn attacks c4 so Nc4 is hanging!).
  const pos = replayAnswerPosition("4k3/4n3/8/3p1B2/2N5/3P4/8/4R1K1 w - - 0 1", undefined);
  assert.equal(auditAnswer("The pawn on d3 defends the knight on c4.", [], pos).ok, true);
  assert.equal(auditAnswer("O peão de d3 defende o cavalo de c4.", [], pos).ok, true);
  assert.equal(auditAnswer("The pawn on d3 defends the bishop on f5.", [], pos).ok, false);
  assert.equal(auditAnswer("The rook on e1 pins the knight on e7.", [], pos).ok, true);
  assert.equal(auditAnswer("O cavalo de e7 está cravado pela torre de e1.", [], pos).ok, true);
  assert.equal(auditAnswer("The rook on e1 pins the knight on c4.", [], pos).ok, false);
  assert.equal(auditAnswer("The knight on c4 is hanging.", [], pos).ok, true);
  assert.equal(auditAnswer("O cavalo em c4 está pendurado.", [], pos).ok, true);
  assert.equal(auditAnswer("The rook on e1 is hanging.", [], pos).ok, false);
  assert.equal(auditAnswer("A torre em e1 está pendurada.", [], pos).ok, false);

  // Pawn traits & negation
  const isolatedPos = replayAnswerPosition("4k3/3p4/8/8/3P4/8/8/4K3 w - - 0 1", undefined);
  assert.equal(auditAnswer("The isolated pawn on d4 needs support.", [], isolatedPos).ok, true);
  assert.equal(auditAnswer("O peão isolado em d4 precisa de apoio.", [], isolatedPos).ok, true);
  assert.equal(auditAnswer("The doubled pawn on d4 is weak.", [], isolatedPos).ok, false);
  assert.equal(auditAnswer("O peão de d4 não está dobrado.", [], isolatedPos).ok, true);

  // Outpost: White knight on d5 backed by c4/e4 pawns, no black c/e pawns to challenge it
  const outpostPos = replayAnswerPosition("4k3/pp3ppp/8/3N4/2P1P3/8/PP3PPP/4K3 w - - 0 1", undefined);
  assert.equal(auditAnswer("The knight on d5 is an outpost.", [], outpostPos).ok, true);
  assert.equal(auditAnswer("O cavalo em d5 ocupa um posto avançado.", [], outpostPos).ok, true);
  assert.equal(auditAnswer("O posto avançado em d5 domina o tabuleiro.", [], outpostPos).ok, true);

  // Fake outpost on e5 (starting-like pawns where d6/f6 could challenge, or empty non-weak square)
  assert.equal(auditAnswer("The knight on f6 is an outpost.", [], ruy).ok, false);
  assert.equal(auditAnswer("Há um posto avançado em e4.", [], ruy).ok, false);

  // Hypothetical and currentMoveLabel handling
  const withMove = proseClaims("Com 12.Rd1, o cavalo em c6 ataca e4.", ruy, { currentMoveLabel: "12.Rd1" });
  assert.ok(withMove.some((c) => c.type === "attacks" && c.piece === "Nc6" && c.target === "e4"));
  const hypothetical = proseClaims("If White plays Rd1, the knight on c6 would attack e4.", ruy);
  assert.deepEqual(hypothetical.filter((c) => c.type === "attacks"), []);
});

const evalContext = (evalStr: string) => ({ engine: [{ san: ["e4"], eval: evalStr }], lichess: [], xd: [] });

test("fails evaluation words that contradict the first engine line, in en and pt-br, for each band and side", () => {
  const position = replayAnswerPosition(DEFAULT_POSITION, undefined);
  // [engine eval (White's POV), sentence, shouldFail]
  const cases: Array<[string, string, boolean]> = [
    // Equal band (+0.10): winning/lost and clear advantage fail.
    ["+0.10", "White is winning.", true],
    ["+0.10", "Black is completely lost.", true],
    ["+0.10", "As brancas estão ganhando.", true],
    ["+0.10", "As pretas estão perdidas.", true],
    ["+0.10", "White has a clear advantage.", true],
    ["+0.10", "As pretas têm uma vantagem clara.", true],
    ["+0.10", "The position is equal.", false],
    ["+0.10", "A posição está igual.", false],
    ["+0.10", "White is slightly better.", false],
    // Small advantage for White (+0.80).
    ["+0.80", "White is winning.", true],
    ["+0.80", "As brancas estão ganhando.", true],
    ["+0.80", "Black is slightly better.", true],
    ["+0.80", "As pretas estão melhores.", true],
    ["+0.80", "White has a small advantage.", false],
    ["+0.80", "As brancas têm uma pequena vantagem.", false],
    ["+0.80", "The position is equal.", false],
    ["+0.80", "There is a small advantage.", false],
    // Clear advantage for White (+1.80): equal and wrong-side claims fail.
    ["+1.80", "The position is equal.", true],
    ["+1.80", "A posição está igual.", true],
    ["+1.80", "Black has a clear advantage.", true],
    ["+1.80", "As pretas têm vantagem clara.", true],
    ["+1.80", "Black is winning.", true],
    ["+1.80", "White has a clear advantage.", false],
    ["+1.80", "As brancas têm uma vantagem clara.", false],
    ["+1.80", "White is winning.", false],
    // Winning for White (+3.20).
    ["+3.20", "White is winning.", false],
    ["+3.20", "As brancas estão ganhando.", false],
    ["+3.20", "Black is completely lost.", false],
    ["+3.20", "As pretas estão completamente perdidas.", false],
    ["+3.20", "The position is winning.", false],
    ["+3.20", "Black is winning.", true],
    ["+3.20", "White is completely lost.", true],
    ["+3.20", "As pretas estão ganhando.", true],
    ["+3.20", "As brancas estão perdidas.", true],
    ["+3.20", "The position is equal.", true],
    // Winning for Black (-3.20, White to move).
    ["-3.20", "Black is winning.", false],
    ["-3.20", "As pretas estão ganhando.", false],
    ["-3.20", "White is completely lost.", false],
    ["-3.20", "Black has a clear advantage.", false],
    ["-3.20", "White is winning.", true],
    ["-3.20", "As brancas estão ganhando.", true],
    ["-3.20", "White has a clear advantage.", true],
    // Small advantage for Black (-0.80).
    ["-0.80", "Black is winning.", true],
    ["-0.80", "Black is slightly better.", false],
    ["-0.80", "White is slightly better.", true],
    ["-0.80", "As pretas têm uma pequena vantagem.", false],
    ["-0.80", "As brancas têm uma pequena vantagem.", true],
    // Forced mate for Black.
    ["-#2", "Black is winning.", false],
    ["-#2", "The position is equal.", true],
  ];
  for (const [evalStr, sentence, shouldFail] of cases) {
    const audit = auditAnswer(sentence, [], position, evalContext(evalStr));
    assert.equal(audit.falseEvalSentences.length > 0, shouldFail, `${evalStr}: ${sentence} -> ${JSON.stringify(audit.falseEvalSentences)}`);
    assert.equal(audit.ok, !shouldFail, `${evalStr}: ${sentence}`);
    if (shouldFail) {
      assert.equal(audit.falseEvalSentences[0].sentence, sentence);
      assert.match(audit.falseEvalSentences[0].reason, new RegExp(evalStr.replace(/[+#]/g, "\\$&")));
    }
  }
});

test("does not fail evaluation words without an engine eval, or in future, hypothetical, and negated sentences", () => {
  const position = replayAnswerPosition(DEFAULT_POSITION, undefined);
  assert.deepEqual(auditAnswer("White is winning.", [], position).falseEvalSentences, []);
  assert.deepEqual(auditAnswer("White is winning.", [], position, { engine: [] }).falseEvalSentences, []);
  assert.deepEqual(auditAnswer("If White plays e4, White is winning.", [], position, evalContext("+0.10")).falseEvalSentences, []);
  assert.deepEqual(auditAnswer("After 1.e4, White is winning.", [], position, evalContext("+0.10")).falseEvalSentences, []);
  assert.deepEqual(auditAnswer("White is not winning at the moment.", [], position, evalContext("+3.20")).falseEvalSentences, []);
});

test("relative evaluation words resolve to the side to move", () => {
  // Black to move, winning for White: "we are winning" claims Black, so it fails.
  const blackToMove = replayAnswerPosition("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR b KQkq - 0 1", undefined);
  assert.equal(auditAnswer("We are winning.", [], blackToMove, evalContext("+3.20")).ok, false);
  assert.equal(auditAnswer("We are winning.", [], blackToMove, evalContext("-3.20")).ok, true);
  assert.equal(auditAnswer("Estamos ganhando.", [], blackToMove, evalContext("-3.20")).ok, true);
  assert.equal(auditAnswer("Estamos ganhando.", [], blackToMove, evalContext("+3.20")).ok, false);
});

test("strips sentences with false evaluation words, keeping the rest of the answer", () => {
  const position = replayAnswerPosition(DEFAULT_POSITION, undefined);
  const body = "White is winning. Develop a knight. As brancas estão ganhando. Controle o centro.";
  const audit = auditAnswer(body, [], position, evalContext("+0.10"));
  assert.equal(audit.falseEvalSentences.length, 2);
  assert.equal(stripFalse(body, audit), "Develop a knight. Controle o centro.");
});

test("illegal line reasons list the legal moves of the intended position for regeneration", () => {
  const position = replayAnswerPosition(DEFAULT_POSITION, undefined);
  const body = "Try [[1.e5]] here. Develop a knight.";
  const audit = auditAnswer(body, [], position);
  assert.deepEqual(audit.illegalLines, ["1.e5"]);
  assert.equal(audit.illegalLineReasons.length, 1);
  assert.match(audit.illegalLineReasons[0], /^1\.e5 is illegal here; legal moves here: .*e4/);
  assert.equal(stripFalse(body, audit), "Develop a knight.");

  // A multi-move line that breaks later lists the moves of the failing position.
  const later = auditAnswer("Try [[1.e4 e5 2.Bh6]] here.", [], replayAnswerPosition(new Chess().fen(), undefined));
  const afterE5 = new Chess();
  afterE5.move("e4");
  afterE5.move("e5");
  assert.equal(later.illegalLineReasons[0], `1.e4 e5 2.Bh6 is illegal here; legal moves here: ${afterE5.moves().join(", ")}`);

  // The line starts from an earlier position in the replayed line, so the
  // hint lists that position's moves (d4 is legal there), not the current one's.
  const afterC4 = replayAnswerPosition(new Chess().move("c4").after, { moves: ["c4"] });
  const historical = auditAnswer("Try [[1.d5]] here.", [], afterC4);
  assert.deepEqual(historical.illegalLines, ["1.d5"]);
  const listed = historical.illegalLineReasons[0].replace(/^1\.d5 is illegal here; legal moves here: /, "").split(", ");
  assert.ok(listed.includes("d4"), historical.illegalLineReasons[0]);
  assert.ok(!listed.includes("d5"), historical.illegalLineReasons[0]);
});
