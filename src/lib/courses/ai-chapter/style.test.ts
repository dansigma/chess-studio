import assert from "node:assert/strict";
import test from "node:test";
import type { CourseLanguage } from "@/src/courses/types";
import {
  CHAPTER_PACK_VERSION,
  type ChapterPack,
  type ChapterPackNode,
} from "./chapter-pack.ts";
import {
  checkNodeComment,
  DEFAULT_COPY_NGRAM_WORDS,
  findCopiedExampleRun,
  validateAndRepairChapterComments,
} from "./comments-checker.ts";
import {
  buildChapterCommentsMessages,
  buildRegenerateCommentsMessages,
} from "./comments-prompt.ts";
import { writeChapterComments } from "./comments-writer.ts";
import {
  convertPortugueseSanToEnglish,
  importExamplesFromPgn,
  splitOpponentAndReplyComment,
} from "./example-import.ts";
import {
  DEFAULT_STYLE_EXAMPLES_MAX_BYTES,
  selectStyleExamplesForPart,
  selectStyleExamplesForPosition,
  type CourseCommentExample,
} from "./style-examples.ts";
import { getCourseStyleGuide } from "./style-guide.ts";

const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

function makeSyntheticPack(language: CourseLanguage = "en"): ChapterPack {
  const nodes: ChapterPackNode[] = [
    {
      id: "root",
      parentId: null,
      ply: 0,
      role: "main",
      move: null,
    },
    {
      id: "e2e4",
      parentId: "root",
      ply: 1,
      role: "main",
      move: { san: "e4", uci: "e2e4", moveNumber: 1, by: "our", label: "1.e4" },
    },
    {
      id: "e2e4/e7e5",
      parentId: "e2e4",
      ply: 2,
      role: "main",
      move: { san: "e5", uci: "e7e5", moveNumber: 1, by: "opponent", label: "1...e5" },
    },
    {
      id: "e2e4/c7c5",
      parentId: "e2e4",
      ply: 2,
      role: "alternative",
      move: { san: "c5", uci: "c7c5", moveNumber: 1, by: "opponent", label: "1...c5" },
    },
    {
      id: "e2e4/f7f6",
      parentId: "e2e4",
      ply: 2,
      role: "trap",
      move: { san: "f6", uci: "f7f6", moveNumber: 1, by: "opponent", label: "1...f6" },
      trap: {
        maiaProbPct: 6,
        maiaProbText: "6%",
        lossPct: 24,
        evalSource: "wdl",
        popular: false,
        refutation: { move: "2.Qh5+", line: "2.Qh5+ g6 3.Qxe5+" },
      },
    },
    {
      id: "e2e4/f7f6/d1h5",
      parentId: "e2e4/f7f6",
      ply: 3,
      role: "trap",
      isRefutation: true,
      move: { san: "Qh5+", uci: "d1h5", moveNumber: 2, by: "our", label: "2.Qh5+" },
    },
  ];

  return {
    kind: "ai-chapter-pack",
    version: CHAPTER_PACK_VERSION,
    context: {
      rootLine: "1.e4",
      rootMoves: ["e4"],
      startFen: START_FEN,
      side: "white",
      level: "intermediate",
      eloLabel: "1600-2000",
      language,
      profile: "pratica",
      opening: { eco: "B00", name: "King's Pawn" },
      character: null,
      popularitySource: {
        name: "Base XD",
        citationNote: language === "pt-br"
          ? "Cite como nas partidas da base."
          : "Cite as in the database games.",
      },
      maiaElo: 1800,
    },
    nodes,
    meta: {
      totalNodes: nodes.length,
      budget: {
        maxBytes: 120 * 1024,
        actualBytes: 512,
        trimmed: false,
        droppedFields: [],
        droppedNodes: 0,
      },
    },
  };
}

function makeSyntheticExampleBank(): CourseCommentExample[] {
  return [
    {
      language: "en",
      kind: "study_welcome",
      side: "white",
      text: "In this synthetic lesson we explore central pawn tension from move one.",
      sourceCourse: "synth-en",
      sourceRef: "en-welcome-1",
    },
    {
      language: "en",
      kind: "our_move",
      side: "white",
      text: "We claim the central squares right away so our minor pieces get open diagonals.",
      sourceCourse: "synth-en",
      sourceRef: "en-our-1",
    },
    {
      language: "en",
      kind: "opponent_move",
      side: "white",
      text: "Black mirrors our central push to fight for equal space.",
      sourceCourse: "synth-en",
      sourceRef: "en-opp-1",
    },
    {
      language: "en",
      kind: "deviation",
      side: "white",
      text: "This flank counterattack tries to sidestep symmetrical structures early.",
      sourceCourse: "synth-en",
      sourceRef: "en-dev-1",
    },
    {
      language: "en",
      kind: "trap",
      side: "white",
      text: "Weakening the king diagonal here is a serious blunder that drops material.",
      sourceCourse: "synth-en",
      sourceRef: "en-trap-1",
    },
    {
      language: "en",
      kind: "refutation",
      side: "white",
      text: "We punish the mistake at once with a queen check on the exposed king.",
      sourceCourse: "synth-en",
      sourceRef: "en-ref-1",
    },
    {
      language: "en",
      kind: "end_of_line",
      side: "white",
      text: "We stand clearly better here; finish castling and bring a rook to the open center.",
      sourceCourse: "synth-en",
      sourceRef: "en-eol-1",
    },
    {
      language: "pt-br",
      kind: "study_welcome",
      side: "white",
      text: "Neste estudo sintético vamos trabalhar o domínio central desde o primeiro lance.",
      sourceCourse: "synth-pt",
      sourceRef: "pt-welcome-1",
    },
    {
      language: "pt-br",
      kind: "our_move",
      side: "white",
      text: "Jogamos para controlar o centro e liberar rapidamente o desenvolvimento das peças.",
      sourceCourse: "synth-pt",
      sourceRef: "pt-our-1",
    },
    {
      language: "pt-br",
      kind: "opponent_move",
      side: "white",
      text: "As pretas disputam o espaço central de forma direta.",
      sourceCourse: "synth-pt",
      sourceRef: "pt-opp-1",
    },
    {
      language: "pt-br",
      kind: "deviation",
      side: "white",
      text: "Esse desvio lateral foge da simetria e pede atenção com o controle de d5.",
      sourceCourse: "synth-pt",
      sourceRef: "pt-dev-1",
    },
    {
      language: "pt-br",
      kind: "trap",
      side: "white",
      text: "Abrir a diagonal do rei tão cedo é um erro grave que custa material.",
      sourceCourse: "synth-pt",
      sourceRef: "pt-trap-1",
    },
    {
      language: "pt-br",
      kind: "refutation",
      side: "white",
      text: "Punimos na hora com xeque de dama e ataque direto ao rei adversário.",
      sourceCourse: "synth-pt",
      sourceRef: "pt-ref-1",
    },
    {
      language: "pt-br",
      kind: "end_of_line",
      side: "white",
      text: "Ficamos com vantagem clara; o plano agora é rocar e ativar a torre na coluna aberta.",
      sourceCourse: "synth-pt",
      sourceRef: "pt-eol-1",
    },
  ];
}

// ---------------------------------------------------------------------------
// 1. PGN import: per-move split, PT->EN notation conversion, wrong-move drop
// ---------------------------------------------------------------------------

test("convertPortugueseSanToEnglish converts C/T/D/R piece letters and promotions while keeping B and prose", () => {
  const input =
    "Desenvolvemos com 3.Cf3 e depois Ta1 ou Tad1, preparando De2 e Rf1. O bispo vai para Bc4 e o peão promove em e8=D.";
  const converted = convertPortugueseSanToEnglish(input);
  assert.equal(
    converted,
    "Desenvolvemos com 3.Nf3 e depois Ra1 ou Rad1, preparando Qe2 e Kf1. O bispo vai para Bc4 e o peão promove em e8=Q.",
  );
  // Regular Portuguese words starting with C/T/D/R must stay untouched.
  assert.equal(
    convertPortugueseSanToEnglish("De fato, Com calma, Todos os planos do Rei funcionam."),
    "De fato, Com calma, Todos os planos do Rei funcionam.",
  );
});

test("splitOpponentAndReplyComment separates opponent description from our reply", () => {
  const enSplit = splitOpponentAndReplyComment(
    "White develops the bishop to c4 targeting f7. We respond with 3...Nf6, attacking e4 right away.",
    "Nf6",
    "en",
  );
  assert.equal(enSplit.opponentText, "White develops the bishop to c4 targeting f7.");
  assert.equal(enSplit.ourReplyText, "We respond with 3...Nf6, attacking e4 right away.");

  const ptSplit = splitOpponentAndReplyComment(
    "As pretas avançam o peão para desafiar o centro. Vamos responder com 3.Nf3 mantendo a pressão.",
    "Nf3",
    "pt-br",
  );
  assert.equal(ptSplit.opponentText, "As pretas avançam o peão para desafiar o centro.");
  assert.equal(ptSplit.ourReplyText, "Vamos responder com 3.Nf3 mantendo a pressão.");
});

test("importExamplesFromPgn splits combined comments, converts PT SAN, and drops empty and illegal moves", () => {
  const syntheticPtPgn = [
    '[Event "Synthetic Opening"]',
    '[Study "Synthetic Study 1"]',
    '[Result "*"]',
    "",
    "{Bem-vindo a este estudo sintético sobre 2.Cf3 e controle central.}",
    "1.e4 e5 {As pretas ocupam o centro com 1...e5. Respondemos com 2.Cf3 atacando o peão.} 2.Nf3 Nc6 {As pretas defendem com 2...Cc6. Vamos jogar 3.Bb5 pressionando o defensor.} ( 2...f6 {Abrir a diagonal com 2...f6 é um erro grave.} 3.Nxe5 {Punimos o erro capturando o peão central.} ) 3.Bb5 a6 {.} 4.Ba4 Nf6 {Aqui um comentário com lance ilegal 4.Dxh8 deve ser descartado.}",
    "*",
  ].join("\n");

  const result = importExamplesFromPgn(syntheticPtPgn, {
    language: "pt-br",
    side: "white",
    sourceCourse: "synthetic-course",
    fileLabel: "synth.pgn",
  });

  // Welcome comment had 2.Cf3 -> 2.Nf3 and validated against the study main line.
  const welcome = result.examples.find((ex) => ex.kind === "study_welcome");
  assert.ok(welcome);
  assert.match(welcome.text, /2\.Nf3/);
  assert.doesNotMatch(welcome.text, /Cf3/);

  // 1...e5 comment was split: opponent description stayed on e5, our reply moved to 2.Nf3.
  const oppMove = result.examples.find((ex) => ex.sourceRef.endsWith(":e2e4/e7e5"));
  const ourMove = result.examples.find((ex) => ex.sourceRef.endsWith(":e2e4/e7e5/g1f3"));
  assert.ok(oppMove);
  assert.ok(ourMove);
  assert.equal(oppMove.kind, "opponent_move");
  assert.equal(ourMove.kind, "our_move");
  assert.match(ourMove.text, /2\.Nf3/);
  assert.doesNotMatch(ourMove.text, /Cf3/);

  // Trap + refutation classified properly.
  const trap = result.examples.find((ex) => ex.kind === "trap");
  const refutation = result.examples.find((ex) => ex.kind === "refutation");
  assert.ok(trap);
  assert.ok(refutation);

  // Empty "{.}" and illegal "4.Dxh8" (converted to 4.Qxh8) were dropped.
  assert.ok(result.dropped.some((d) => d.reason === "empty"));
  assert.ok(result.dropped.some((d) => d.reason === "invalid_move" && d.detail?.includes("4.Qxh8")));
});

test("importExamplesFromPgn drops off-by-one move-number typos for the current move", () => {
  const syntheticEnPgn = [
    '[Event "Synthetic Black Repertoire"]',
    '[Study "Synthetic Study 2"]',
    '[Result "*"]',
    "",
    "1.e4 c6 2.d4 d5 3.Nc3 {White defends the e4 pawn. We play 2...dxe4 instead of waiting.} dxe4 *",
  ].join("\n");

  const result = importExamplesFromPgn(syntheticEnPgn, {
    language: "en",
    side: "black",
    sourceCourse: "synthetic-en",
    fileLabel: "typo.pgn",
  });

  assert.ok(
    result.dropped.some((d) => d.reason === "invalid_move" && d.detail?.includes("2...dxe4")),
  );
});

// ---------------------------------------------------------------------------
// 2. Deterministic per-part selection & budget
// ---------------------------------------------------------------------------

test("selectStyleExamplesForPart is deterministic, language-filtered, kind-matched, and respects budget", () => {
  const pack = makeSyntheticPack("pt-br");
  const bank = makeSyntheticExampleBank();

  const first = selectStyleExamplesForPart({
    partId: "full",
    context: pack.context,
    nodes: pack.nodes,
    examples: bank,
  });
  const second = selectStyleExamplesForPart({
    partId: "full",
    context: pack.context,
    nodes: [...pack.nodes],
    examples: [...bank].reverse(),
  });

  assert.deepEqual(first, second);
  assert.ok(first.length >= 3 && first.length <= 5, `expected 3..5 examples, got ${first.length}`);

  // All selected examples are Portuguese (none of the English texts leaked in).
  for (const ex of first) {
    assert.ok(bank.some((b) => b.language === "pt-br" && b.text === ex.text));
  }

  // Serialized payload fits inside the ~1.5 KB budget.
  const bytes = Buffer.byteLength(JSON.stringify(first), "utf8");
  assert.ok(bytes <= DEFAULT_STYLE_EXAMPLES_MAX_BYTES, `bytes ${bytes} exceeded budget`);

  // Tight budget caps the number of selected examples cleanly.
  const tight = selectStyleExamplesForPart({
    partId: "full",
    context: pack.context,
    nodes: pack.nodes,
    examples: bank,
    maxBytes: 220,
  });
  assert.ok(Buffer.byteLength(JSON.stringify(tight), "utf8") <= 220);
  assert.ok(tight.length < first.length);
});

test("ask-master guide keeps the course voice without repertoire framing (SIG-1675)", () => {
  assert.match(getCourseStyleGuide("en"), /our move's comment/);
  const enMaster = getCourseStyleGuide("en", "ask-master");
  assert.match(enMaster, /the side to move/);
  assert.doesNotMatch(enMaster, /our move|leaf node|main repertoire choices/);
  assert.ok(enMaster.includes("Idea before description:"));

  const ptMaster = getCourseStyleGuide("pt-br", "ask-master");
  assert.match(ptMaster, /o lado que joga/);
  assert.doesNotMatch(ptMaster, /nosso lance|nó folha|escolhas principais do repertório/);
  assert.ok(ptMaster.includes("Ideia antes da descrição:"));
});

test("selectStyleExamplesForPosition is deterministic per position, language-filtered, and budgeted (SIG-1675)", () => {
  const bank = makeSyntheticExampleBank();
  const fen = "r1bqkbnr/pppp1ppp/2n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3";
  const first = selectStyleExamplesForPosition({ fen, language: "pt-br", examples: bank });
  // Move counters do not change the position; bank order must not matter either.
  const second = selectStyleExamplesForPosition({
    fen: "r1bqkbnr/pppp1ppp/2n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 0 9",
    language: "pt-br",
    examples: [...bank].reverse(),
  });
  assert.deepEqual(first, second);
  assert.ok(first.length >= 1 && first.length <= 5, `expected 1..5 examples, got ${first.length}`);
  for (const ex of first) {
    assert.ok(bank.some((b) => b.language === "pt-br" && b.text === ex.text));
  }
  assert.ok(Buffer.byteLength(JSON.stringify(first), "utf8") <= DEFAULT_STYLE_EXAMPLES_MAX_BYTES);
  assert.deepEqual(selectStyleExamplesForPosition({ fen, language: "en", examples: [] }), []);
});

// ---------------------------------------------------------------------------
// 3. Prompt includes style guide and separate <style-examples> data block
// ---------------------------------------------------------------------------

for (const language of ["pt-br", "en"] as const) {
  test(`prompt includes style guide and separate <style-examples> block (${language})`, () => {
    const pack = makeSyntheticPack(language);
    const bank = makeSyntheticExampleBank();
    const selected = selectStyleExamplesForPart({
      partId: "full",
      context: pack.context,
      nodes: pack.nodes,
      examples: bank,
    });

    const messages = buildChapterCommentsMessages({
      kind: "full",
      context: pack.context,
      nodes: pack.nodes,
      styleExamples: selected,
    });

    const systemMsg = messages[0];
    assert.equal(systemMsg.role, "system");
    assert.ok(systemMsg.content.includes(getCourseStyleGuide(language)));
    // Examples must NOT be interpolated into the system prompt rules.
    for (const ex of selected) {
      assert.equal(systemMsg.content.includes(ex.text), false);
    }

    // Examples must live in their own user data block.
    const examplesMsg = messages.find(
      (m) => m.role === "user" && m.content.startsWith("<style-examples>"),
    );
    assert.ok(examplesMsg);
    for (const ex of selected) {
      assert.ok(examplesMsg.content.includes(ex.text));
    }

    // Regeneration prompt also carries style guide and <style-examples>.
    const regenMessages = buildRegenerateCommentsMessages({
      pack,
      targets: [{ nodeId: "e2e4", error: "rewrite without copying" }],
      styleExamples: selected,
    });
    assert.ok(regenMessages[0].content.includes(getCourseStyleGuide(language)));
    assert.ok(regenMessages.some((m) => m.role === "user" && m.content.startsWith("<style-examples>")));
  });
}

test("writer attaches selected styleExamples metadata on part results when examples are supplied", async () => {
  const pack = makeSyntheticPack("en");
  const bank = makeSyntheticExampleBank();
  const res = await writeChapterComments(pack, {
    config: { baseUrl: "https://provider.test/v1", apiKey: "k", model: "m" },
    styleExamples: bank,
    fetchProvider: async (_url, init) => {
      const req = JSON.parse(String(init?.body)) as { messages: Array<{ role: string; content: string }> };
      assert.ok(req.messages.some((m) => m.role === "user" && m.content.startsWith("<style-examples>")));
      const out = Object.fromEntries(pack.nodes.map((n) => [n.id, `Original note for ${n.id}.`]));
      return new Response(
        JSON.stringify({ choices: [{ message: { content: JSON.stringify(out) }, finish_reason: "stop" }] }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    },
  });

  assert.equal(res.ok, true);
  assert.ok(Array.isArray(res.parts[0].styleExamples));
  assert.ok(res.parts[0].styleExamples!.length >= 3 && res.parts[0].styleExamples!.length <= 5);
});

// ---------------------------------------------------------------------------
// 4. Copy check (8-word folded n-grams) & regeneration handoff
// ---------------------------------------------------------------------------

test("findCopiedExampleRun flags 8+ consecutive folded words and allows 7-word overlap", () => {
  const example = "Jogamos para controlar o centro e liberar rapidamente o desenvolvimento das peças.";

  // 7 consecutive words -> allowed.
  const sevenWords = "Aqui jogamos para controlar o centro e liberar nossas torres.";
  assert.equal(findCopiedExampleRun(sevenWords, [example], DEFAULT_COPY_NGRAM_WORDS), null);

  // 8 consecutive words with different accents/casing -> flagged.
  const eightWords = "Nesta linha, JOGAMOS para controlar o centro e liberar rapidamente o bispo.";
  const match = findCopiedExampleRun(eightWords, [example], DEFAULT_COPY_NGRAM_WORDS);
  assert.ok(match);
  // The longest run is reported ("... rapidamente o" = 9 words), in the comment's own spelling.
  assert.equal(match.wordCount, 9);
  assert.equal(match.matchedPhrase, "JOGAMOS para controlar o centro e liberar rapidamente o");

  const accented = findCopiedExampleRun(
    "Assim, jogamos pra controlar o centro e liberar rápido o desenvolvimento das peças, com calma.",
    ["Jogamos pra controlar o centro e liberar rapido o desenvolvimento das pecas."],
    DEFAULT_COPY_NGRAM_WORDS,
  );
  assert.ok(accented);
  assert.equal(accented.wordCount, 12);
  assert.equal(accented.matchedPhrase, "jogamos pra controlar o centro e liberar rápido o desenvolvimento das peças");
});

test("checkNodeComment and validateAndRepairChapterComments reject copied phrasing and pass the error to regeneration", async () => {
  const pack = makeSyntheticPack("en");
  const exampleText = "We claim the central squares right away so our minor pieces get open diagonals.";

  const copiedComment =
    "With 1.e4 we claim the central squares right away so our rook can enter later.";
  const node = pack.nodes.find((n) => n.id === "e2e4")!;
  const check = checkNodeComment(pack, node, copiedComment, undefined, {
    styleExamples: [exampleText],
  });
  assert.equal(check.ok, false);
  assert.ok(check.issues.some((i) => i.kind === "copy"));

  // Full validate + repair cycle: only the copied node is sent for regeneration,
  // and regeneration receives the copy error message.
  const initialComments: Record<string, string> = {
    root: "This chapter covers 1.e4 and central activity.",
    e2e4: copiedComment,
    "e2e4/e7e5": "Black answers 1...e5 to contest the center.",
    "e2e4/c7c5": "Black chooses 1...c5 to create an asymmetrical fight.",
    "e2e4/f7f6": "1...f6 weakens the king diagonal badly; 2.Qh5+ g6 3.Qxe5+ refutes it.",
    "e2e4/f7f6/d1h5": "2.Qh5+ punishes the weakened diagonal immediately.",
  };

  let receivedError = "";
  const repaired = await validateAndRepairChapterComments(
    pack,
    initialComments,
    async (input) => {
      assert.equal(input.targets.length, 1);
      assert.equal(input.targets[0].nodeId, "e2e4");
      receivedError = input.targets[0].error;
      return {
        ok: true,
        comments: {
          e2e4: "1.e4 grabs central space and opens lines for both our queen and bishop.",
        },
      };
    },
    { styleExamples: [exampleText] },
  );

  assert.match(receivedError, /copies \d+ consecutive words/i);
  assert.equal(repaired.report.regenerated, 1);
  assert.equal(repaired.report.flagged, 0);
  assert.equal(repaired.flaggedNodeIds.length, 0);
});

test("every Ask the Master style-guide replacement still matches the course guide", async () => {
  const { ASK_MASTER_LINE_REPLACEMENTS, ASK_MASTER_TEXT_REPLACEMENTS, getCourseStyleGuide } = await import("./style-guide.ts");
  for (const language of ["en", "pt-br"] as const) {
    const guide = getCourseStyleGuide(language);
    for (const [prefix] of ASK_MASTER_LINE_REPLACEMENTS[language]) {
      assert.ok(guide.split("\n").some((line) => line.startsWith(prefix)), `${language} line prefix drifted: ${prefix}`);
    }
    for (const [from] of ASK_MASTER_TEXT_REPLACEMENTS[language]) {
      assert.ok(guide.includes(from), `${language} text drifted: ${from}`);
    }
  }
});
