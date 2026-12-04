// SIG-1661: shared OpenRouter Decisions question for course comment moderation.
// Kept free of non-erasable TypeScript syntax and path aliases so plain Node
// ESM scripts (>=22) and Next/TypeScript callers can both import it directly.

export const MODERATION_QUESTION_KEY = "moderacao" as const;

export const MODERATION_LABELS = [
  "ok",
  "spam",
  "ofensivo",
  "fora_do_assunto",
] as const;

export type ModerationLabel = (typeof MODERATION_LABELS)[number];

export const MODERATION_INSTRUCTIONS =
  "Este comentário foi postado sob uma linha de um curso de xadrez. Qual destas opções o descreve melhor?";

export const MODERATION_CRITERIA: Record<ModerationLabel, string> = {
  ok: "comentário normal sobre xadrez ou sobre o curso, inclusive linguagem de xadrez como capturar, matar, atacar, sacrificar, mate, pretas/brancas, e críticas educadas ao curso.",
  spam: "propaganda, venda, convite para outro serviço ou grupo, link promocional, texto repetido.",
  ofensivo: "insulto, assédio, discurso de ódio, ameaça real, conteúdo sexual.",
  fora_do_assunto: "nada a ver com xadrez nem com o curso.",
};

export const MODERATION_QUESTION = {
  type: "choice" as const,
  instructions: MODERATION_INSTRUCTIONS,
  criteria: MODERATION_CRITERIA,
};

export type ModerationState = {
  curso: string;
  linha: string;
  comentario: string;
};

/**
 * Builds the sanitized Decisions `state` payload (never includes user ids, names, or emails).
 */
export function buildModerationState(input: {
  course: string;
  line: string;
  text: string;
}): ModerationState {
  return {
    curso: input.course,
    linha: input.line,
    comentario: input.text,
  };
}

// SIG-1665: OpenRouter Decisions question for public display name moderation.
export const DISPLAY_NAME_MODERATION_QUESTION_KEY = "nome" as const;

export const DISPLAY_NAME_MODERATION_LABELS = [
  "ok",
  "ofensivo",
  "propaganda",
] as const;

export type DisplayNameModerationLabel = (typeof DISPLAY_NAME_MODERATION_LABELS)[number];

export const DISPLAY_NAME_MODERATION_INSTRUCTIONS =
  "Este é um nome de usuário numa comunidade de xadrez. Ele é adequado?";

export const DISPLAY_NAME_MODERATION_CRITERIA: Record<DisplayNameModerationLabel, string> = {
  ok: "nome ou apelido normal de jogador de xadrez, inclusive títulos como GM/IM/FM ou referências a peças e aberturas.",
  ofensivo: "insulto, palavrão, assédio, discurso de ódio, ameaça ou conteúdo sexual.",
  propaganda: "nome de empresa, site, URL, telefone, venda ou divulgação promocional.",
};

export const DISPLAY_NAME_MODERATION_QUESTION = {
  type: "choice" as const,
  instructions: DISPLAY_NAME_MODERATION_INSTRUCTIONS,
  criteria: DISPLAY_NAME_MODERATION_CRITERIA,
};

export function buildDisplayNameModerationState(displayName: string): { nome: string } {
  return { nome: displayName };
}
