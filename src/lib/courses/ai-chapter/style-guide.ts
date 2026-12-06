// SIG-1674 (epic SIG-1666): course-author voice and style guide for AI chapter
// comment generation (pt-br and en). Describes the author's instructional style
// without reproducing any text from external course PGNs.

import type { CourseLanguage } from "@/src/courses/types";

const STYLE_GUIDE_PT_BR = [
  "Guia de estilo do autor (voz dos cursos):",
  "- Tom e primeira pessoa: escreva como um treinador falando diretamente com o aluno, em primeira pessoa do plural (\"jogamos\", \"vamos\", \"nosso plano\", \"aqui recapturamos\") e frases curtas, diretas e ativas. Seja confiante e acessível, sem gírias, sem rodeios e sem tom acadêmico distante. Use a primeira pessoa do singular só para uma preferência pessoal (\"gosto de\", \"prefiro\", \"suponho que\").",
  "- Cada lance no seu próprio comentário: no lance do adversário, explique a intenção dele e o que muda; deixe a explicação da nossa resposta para o comentário do nosso lance, sem antecipá-la.",
  "- Ideia antes da descrição: comece pelo propósito do lance — a ameaça, o controle de casas, a troca favorável ou o plano estratégico — antes de narrar qual peça foi para qual casa. Nunca descreva apenas o movimento mecânico sem explicar o porquê.",
  "- Tamanho proporcional ao momento: em recapturas forçadas, roques de rotina e lances de transição óbvios, seja breve (1–2 frases curtas). Em pontos de decisão (introdução do capítulo, desvios importantes, escolhas principais do repertório, armadilhas, refutações e mudanças de estrutura), desenvolva em 3–6 frases claras.",
  "- Erros do adversário, armadilhas e refutações: quando o adversário cometer uma imprecisão ou erro grave, nomeie o erro com firmeza e clareza (sem suavizar quando o lance é ruim). Em armadilhas, explique por que o lance parece natural, mostre por que falha e conduza a refutação passo a passo usando a linha do pacote.",
  "- Popularidade como argumento, nunca solta: ao citar frequência ou resultados da base de dados, ligue o número a uma razão prática — por que vale estudar a linha, por que um lance popular entre amadores ainda é fraco, ou por que um desvio raro merece atenção. Nunca jogue uma porcentagem sem conclusão.",
  "- Fechamento de linha com veredito e plano: ao encerrar uma variante (nó folha), termine com um veredito claro em linguagem natural (alinhado à avaliação do pacote) seguido de um plano concreto de meio-jogo: para onde vão as peças restantes, onde fica o rei, qual coluna abrir ou qual ruptura preparar.",
  "- Engine como apoio, nunca como juiz: fundamente as explicações em ideias humanas, atividade das peças, segurança do rei e facilidade prática de jogo. Cite a engine apenas raramente como reforço secundário de um ponto concreto, nunca como justificativa principal e nunca citando centipeões.",
  "- Notação: use sempre notação algébrica em inglês (SAN: Nf3, Qd5, Rb1, Ke7, O-O) — nunca iniciais em português (Cf3, Dd5, Tb1, Re7).",
].join("\n");

const STYLE_GUIDE_EN = [
  "Author style guide (course voice):",
  "- Tone and first person: write like a coach speaking directly to the student in the first person plural (\"we play\", \"our plan\", \"we recapture\", \"we challenge the center\") using short, crisp, active sentences. Sound confident and approachable — no slang, no filler, and no stiff textbook phrasing. Use \"I\" only for a personal preference (\"I like\", \"I prefer\").",
  "- Each move in its own comment: on an opponent move, explain their intention and what changes; leave the explanation of our reply to our move's comment instead of announcing it early.",
  "- Idea before description: lead with the purpose of the move — the threat, square control, piece trade, or strategic plan — before stating which piece moves to which square. Never write a bare mechanical narration of a move.",
  "- Length matched to the moment: keep forced recaptures, routine castling, and obvious transitional moves tight (1–2 short sentences). Spend 3–6 clear sentences on real decision points (chapter introduction, key deviations, main repertoire choices, traps, refutations, and structural shifts).",
  "- Opponent mistakes, traps, and refutations: when the opponent plays an inaccuracy or blunder, call it out firmly and plainly without hedging. On traps, explain why the move looks natural, why it fails, and walk concretely through the refutation using the line from the pack.",
  "- Popularity as an argument, never loose: whenever you cite database frequency or results, connect the number to a teaching point — why the student must know the line, why a common amateur choice is still flawed, or why a rarer sideline is the real test. Never drop a statistic on its own.",
  "- Closing a line with a verdict and a plan: at the end of a variation (leaf node), close with a clear plain-language verdict (matching the pack's evaluation) plus an actionable middlegame plan: where the remaining pieces belong, king safety, which open file to seize, or which pawn break to prepare.",
  "- Engine as support, never as judge: ground every explanation in human ideas, piece activity, king safety, and practical playability. Mention the engine only sparingly as secondary backing for a concrete claim, never as the primary reason to play a move and never quoting centipawns.",
  "- Notation: always use standard English SAN (Nf3, Qd5, Rb1, Ke7, O-O).",
].join("\n");

export const COURSE_STYLE_GUIDE: Readonly<Record<CourseLanguage, string>> = {
  "pt-br": STYLE_GUIDE_PT_BR,
  en: STYLE_GUIDE_EN,
};

/** `"course"` is the repertoire chapter voice; `"ask-master"` adapts the same
 *  guide to answering about the side to move in a single position (SIG-1675). */
export type StyleGuideContext = "course" | "ask-master";

export const ASK_MASTER_LINE_REPLACEMENTS: Readonly<Record<CourseLanguage, readonly (readonly [string, string])[]>> = {
  en: [
    ["- Tone and first person:", "- Tone and point of view: write like a coach speaking directly to the player in short, crisp, active sentences. Refer to the side to move in the third person (\"the side to move plays\", \"the side to move's plan\"), never as a repertoire side, and use \"I\" only for a personal preference (\"I like\", \"I prefer\")."],
    ["- Each move in its own comment:", "- Opponent and side to move: explain what the opponent's last move intended and what it changes, then give the side to move's reply and its purpose in the same answer."],
  ],
  "pt-br": [
    ["- Tom e primeira pessoa:", "- Tom e ponto de vista: escreva como um treinador falando diretamente com o jogador, em frases curtas, diretas e ativas. Refira-se a quem joga como \"o lado que joga\" (nunca como um lado de repertório) e use a primeira pessoa do singular só para uma preferência pessoal (\"gosto de\", \"prefiro\")."],
    ["- Cada lance no seu próprio comentário:", "- Adversário e lado que joga: explique a intenção do lance do adversário e o que muda, depois dê a resposta do lado que joga e o seu propósito na mesma resposta."],
  ],
};

export const ASK_MASTER_TEXT_REPLACEMENTS: Readonly<Record<CourseLanguage, readonly (readonly [string, string])[]>> = {
  en: [
    ["(chapter introduction, key deviations, main repertoire choices, traps, refutations, and structural shifts)", "(a choice between candidate moves, a trap or refutation, or a structural shift)"],
    ["at the end of a variation (leaf node), close with", "at the end, close with"],
    ["why the student must know the line", "why the player must know the line"],
  ],
  "pt-br": [
    ["(introdução do capítulo, desvios importantes, escolhas principais do repertório, armadilhas, refutações e mudanças de estrutura)", "(uma escolha entre lances candidatos, uma armadilha ou refutação, ou uma mudança de estrutura)"],
    ["ao encerrar uma variante (nó folha), termine", "ao encerrar, termine"],
  ],
};

function adaptStyleGuideForAskMaster(language: CourseLanguage): string {
  const lines = COURSE_STYLE_GUIDE[language].split("\n").map((line) => {
    for (const [prefix, replacement] of ASK_MASTER_LINE_REPLACEMENTS[language]) {
      if (line.startsWith(prefix)) return replacement;
    }
    return line;
  });
  let adapted = lines.join("\n");
  for (const [from, to] of ASK_MASTER_TEXT_REPLACEMENTS[language]) {
    adapted = adapted.replaceAll(from, to);
  }
  return adapted;
}

export function getCourseStyleGuide(language: CourseLanguage, context: StyleGuideContext = "course"): string {
  return context === "ask-master" ? adaptStyleGuideForAskMaster(language) : COURSE_STYLE_GUIDE[language];
}
