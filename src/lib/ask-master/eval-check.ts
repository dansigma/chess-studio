import { Chess } from "chess.js";

// Shared evaluation-word and legal-move helpers for Ask the Master
// (SIG-1676) and the AI-chapter checker (SIG-1671, `comments-checker.ts`).
//
// Frame difference: the chapter checker has an "our side" (the repertoire
// side, `context.side`), so relative words ("for us", "para nós") resolve to
// that side. Ask the Master has no "our side": relative words resolve to the
// side to move, and explicit colours in the sentence always resolve to
// themselves. Callers pass whichever reference side applies; sentences that
// name no colour and no clear relative subject return no favour and are not
// failed for attributing the evaluation to the wrong side.

export type EvalBucket = "equal" | "small_advantage" | "clear_advantage" | "winning";
export type EvalColour = "white" | "black";
/** Absolute favour (White's point of view), or "equal" inside the equal band. */
export type EvalFavor = EvalColour | "equal";
export type EvalAssessment = { bucket: EvalBucket; favor: EvalFavor };

export type EvalIssueCode = "winning" | "winning_wrong_side" | "clear_advantage" | "advantage_wrong_side" | "equal";

export type EvalSentenceIssue = {
  code: EvalIssueCode;
  /** The matched evaluation phrase, from the folded sentence. */
  phrase: string;
  /** True for "lost"/"perdida" phrasing: the named side is the loser. */
  losing: boolean;
  /** Effective favoured colour claimed by the sentence (after "lost" inversion), when one is named. */
  claimedFavor: EvalColour | null;
};

export const EVAL_FUTURE_RE = /\[\[|\b\d+\.{1,3}\s*[KQRBN]?[a-h]?x?[a-h][1-8]|\b(?:apos|depois|seguido|em seguida|entao|after|then|followed|if|would|could|might|se\s+(?:as\s+)?(?:brancas|pretas|jogar\w*|tomar\w*|capturar\w*)|seria|poderia|ficaria|deixaria)\b/i;
export const EVAL_NEGATION_RE = /(?:\b(?:not|no|never|far\s+from|hardly|nao|longe\s+de|nunca|sem)\b[^.,;:\n]{0,20})$/i;

export const WINNING_EVAL_RE = /\b(?:(?:is|are)\s+(?:completely\s+|decisively\s+|clearly\s+)?(?:winning|lost)|winning\s+(?:position|advantage|endgame)|winning\s+for\s+(?:us|white|black|the\s+opponent)|decisive\s+advantage|crushing\s+advantage|completely\s+lost|lost\s+position|posicao\s+(?:completamente\s+)?ganha|esta\s+(?:completamente\s+)?ganh[oa]|(?:esta|estao|estamos)\s+ganhando|vantagem\s+decisiva|posicao\s+(?:completamente\s+)?perdida|(?:esta|estao)\s+(?:completamente\s+)?perdid[oa]s?|ganh[oa]\s+para\s+(?:nos|as\s+brancas|as\s+pretas|o\s+adversario))\b/i;

export const EQUAL_EVAL_RE = /\b(?:position\s+is\s+(?:roughly\s+|completely\s+)?equal|is\s+(?:roughly\s+|completely\s+)?equal|equal\s+position|completely\s+equal|roughly\s+equal|even\s+position|balanced\s+position|equality|igualdade|posicao\s+(?:totalmente\s+)?igual|esta\s+(?:totalmente\s+)?igual|(?:e|eh)\s+igual|posicao\s+equilibrada|equilibrio\s+total)\b/i;

export const ADVANTAGE_EVAL_RE = /\b(?:small|slight|clear|big|large)\s+(?:advantage|edge)|\b(?:is|are|stands?)\s+(?:slightly\s+|clearly\s+)?better\b|\bhas\s+(?:the\s+)?(?:small\s+|slight\s+|clear\s+|big\s+|large\s+)?advantage\b|\badvantage\s+for\s+(?:white|black|us|the\s+opponent)\b|\bbetter\s+for\s+(?:white|black|us|the\s+opponent)\b|(?:pequena|ligeira|leve|clara|grande)\s+vantagem|vantagem\s+(?:clara|pequena)|vantagem\s+para\s+(?:as\s+(?:brancas|pretas)|o\s+adversario|nos|white|black|us)\b|tem\s+(?:uma\s+)?(?:pequena\s+|ligeira\s+|leve\s+|clara\s+|grande\s+)?vantagem(?:\s+(?:clara|pequena|grande))?|melhor\s+para\s+(?:as\s+(?:brancas|pretas)|o\s+adversario|nos)\b|(?:esta|estao|fica|ficam)\s+(?:um\s+pouco\s+|claramente\s+)?melhor(?:es)?\b/i;

export function foldEvalText(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "");
}

function opposite(colour: EvalColour): EvalColour {
  return colour === "white" ? "black" : "white";
}

/**
 * The colour a sentence gives the evaluation to, in absolute terms:
 * relative words first ("for us", "gives us", "para nós" resolve to
 * `referenceSide`; "for the opponent" / "o adversário" to the other colour),
 * then a named colour as beneficiary ("gives White", "for Black",
 * "para as brancas") or as subject that has the edge ("White is better",
 * "as pretas têm vantagem"). Sentences that name no side return null; with
 * no `referenceSide`, relative words also return null.
 */
export function inferClaimedFavorColour(sentence: string, referenceSide: EvalColour | null): EvalColour | null {
  const folded = foldEvalText(sentence);
  if (referenceSide) {
    if (/\b(?:for\s+us|gives?\s+us|we\s+(?:have|keep|get|are)|para\s+nos|nos\s+da|temos|ficamos|estamos)\b/i.test(folded)) return referenceSide;
    if (/\b(?:for\s+the\s+opponent|gives?\s+the\s+opponent|the\s+opponent\s+(?:has|keeps|gets|is)|para\s+o\s+adversario|o\s+adversario\s+(?:tem|fica|esta))\b/i.test(folded)) return opposite(referenceSide);
  }
  const beneficiary = /\b(?:for|gives?|to)\s+(white|black)\b|\b(?:para|a)s?\s+(brancas|pretas)\b/i.exec(folded);
  if (beneficiary) return /^(?:white|brancas)$/i.test(beneficiary[1] ?? beneficiary[2]) ? "white" : "black";
  const subject = /\b(white|black)\s+(?:has|have|keeps|gets|is|stands)\b|\bas\s+(brancas|pretas)\s+(?:tem|ficam|estao|mantem)\b/i.exec(folded);
  if (subject) return /^(?:white|brancas)$/i.test(subject[1] ?? subject[2]) ? "white" : "black";
  return null;
}

/**
 * Chapter-checker frame: the favour relative to `referenceSide` (the
 * repertoire side in `comments-checker.ts`, the side to move for Ask the
 * Master), as "us" / "opponent" / null.
 */
export function inferClaimedFavor(sentence: string, referenceSide: EvalColour): "us" | "opponent" | null {
  const colour = inferClaimedFavorColour(sentence, referenceSide);
  if (!colour) return null;
  return colour === referenceSide ? "us" : "opponent";
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export type CheckEvalSentenceOptions = {
  /** Side relative words ("we"/"us"/"nós") resolve to: repertoire side (chapters) or side to move (Master). */
  referenceSide?: EvalColour | null;
  /** Move label that produced the current position, so citing it does not trigger the future-sentence skip. */
  currentMoveLabel?: string;
};

/**
 * Check one sentence against an evaluation assessment. Returns the issue
 * when the sentence contradicts the assessment, or null when it passes,
 * names no checkable claim, or is about a future/hypothetical position.
 * Bands (shared with SIG-1671): "winning"/"lost" fails in the equal and
 * small-advantage bands and when attributed to the wrong side; a clear
 * advantage fails in the equal band; any advantage/"better" attributed to
 * the wrong side fails; "equal" fails in the clear-advantage and winning
 * bands. Sentences naming no side are never failed for the side.
 */
export function checkEvalSentence(sentence: string, assessment: EvalAssessment, options: CheckEvalSentenceOptions = {}): EvalSentenceIssue | null {
  const folded = foldEvalText(sentence);
  const currentMovePattern = options.currentMoveLabel
    ? new RegExp(`(?:\\b(?:after|apos|depois\\s+de|with|com)\\s+)?\\b${escapeRegExp(options.currentMoveLabel.replace(/\u2026/g, "..."))}`, "gi")
    : null;
  const forFuture = currentMovePattern ? folded.replace(currentMovePattern, " ") : folded;
  if (EVAL_FUTURE_RE.test(forFuture)) return null;

  const referenceSide = options.referenceSide ?? null;
  const effectiveFavor = (losing: boolean): EvalColour | null => {
    const claimed = inferClaimedFavorColour(folded, referenceSide);
    return losing && claimed ? opposite(claimed) : claimed;
  };
  const isNegatedBefore = (match: RegExpExecArray) => EVAL_NEGATION_RE.test(folded.slice(0, match.index));

  const winMatch = WINNING_EVAL_RE.exec(folded);
  if (winMatch && !isNegatedBefore(winMatch)) {
    const losing = /\b(?:lost|losing|perdid|perdendo)/i.test(winMatch[0]);
    const claimedFavor = effectiveFavor(losing);
    if (assessment.bucket === "equal" || assessment.bucket === "small_advantage") {
      return { code: "winning", phrase: winMatch[0], losing, claimedFavor };
    }
    if (claimedFavor && assessment.favor !== "equal" && claimedFavor !== assessment.favor) {
      return { code: "winning_wrong_side", phrase: winMatch[0], losing, claimedFavor };
    }
    return null;
  }

  const advMatch = ADVANTAGE_EVAL_RE.exec(folded);
  if (advMatch && !isNegatedBefore(advMatch)) {
    const claimedFavor = inferClaimedFavorColour(folded, referenceSide);
    if (assessment.bucket === "equal" && /\b(?:clear|big|large|clearly)\b|clara|grande|claramente/i.test(advMatch[0])) {
      return { code: "clear_advantage", phrase: advMatch[0], losing: false, claimedFavor };
    }
    if (claimedFavor && assessment.favor !== "equal" && claimedFavor !== assessment.favor) {
      return { code: "advantage_wrong_side", phrase: advMatch[0], losing: false, claimedFavor };
    }
    return null;
  }

  const eqMatch = EQUAL_EVAL_RE.exec(folded);
  if (eqMatch && !isNegatedBefore(eqMatch)) {
    if (assessment.bucket === "winning" || assessment.bucket === "clear_advantage") {
      return { code: "equal", phrase: eqMatch[0], losing: false, claimedFavor: null };
    }
  }
  return null;
}

/**
 * Band an evaluation from White's point of view (pawns), following the
 * Ask the Master system prompt: equal up to 0.3, small advantage up to 1,
 * clear advantage up to 2.5, winning beyond that.
 */
export function assessmentFromWhitePawns(pawns: number): EvalAssessment {
  const abs = Math.abs(pawns);
  if (abs <= 0.3) return { bucket: "equal", favor: "equal" };
  const favor: EvalColour = pawns > 0 ? "white" : "black";
  if (abs <= 1) return { bucket: "small_advantage", favor };
  if (abs <= 2.5) return { bucket: "clear_advantage", favor };
  return { bucket: "winning", favor };
}

export type EngineEvalAssessment = EvalAssessment & {
  /** The pack's eval string verbatim, e.g. "+0.42" or "-#2". */
  eval: string;
  pawns: number | null;
  /** Signed mate in N from White's point of view, when the eval is a mate score. */
  mate: number | null;
};

/**
 * Parse a position-pack engine eval (`engine[0].eval`, from White's point
 * of view: "+0.42", "-1.20", "#3", "-#2") into a banded assessment.
 * Returns null for missing or unparseable values.
 */
export function assessmentFromEngineEval(value: unknown): EngineEvalAssessment | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return { ...assessmentFromWhitePawns(value), eval: String(value), pawns: value, mate: null };
  }
  if (typeof value !== "string") return null;
  const text = value.trim();
  const mateMatch = /^([+-]?)[#M](\d+)$/i.exec(text);
  if (mateMatch) {
    const mate = (mateMatch[1] === "-" ? -1 : 1) * Number(mateMatch[2]);
    return { bucket: "winning", favor: mate > 0 ? "white" : "black", eval: text, pawns: null, mate };
  }
  const pawnsMatch = /^([+-]?\d+(?:[.,]\d+)?)/.exec(text);
  if (!pawnsMatch) return null;
  const pawns = Number.parseFloat(pawnsMatch[1].replace(",", "."));
  if (!Number.isFinite(pawns)) return null;
  return { ...assessmentFromWhitePawns(pawns), eval: text, pawns, mate: null };
}

/** The assessment from a position pack's first engine line, when present. */
export function engineEvalAssessment(context: unknown): EngineEvalAssessment | null {
  if (!context || typeof context !== "object" || !("engine" in context)) return null;
  const engine = (context as { engine?: unknown }).engine;
  if (!Array.isArray(engine) || engine.length === 0) return null;
  const first = engine[0] as { eval?: unknown } | null;
  return first && typeof first === "object" ? assessmentFromEngineEval(first.eval) : null;
}

/** Side to move from a FEN, or null when the turn field is missing/invalid. */
export function sideToMoveFromFen(fen: string | null | undefined): EvalColour | null {
  const turn = typeof fen === "string" ? fen.trim().split(/\s+/)[1] : undefined;
  return turn === "w" ? "white" : turn === "b" ? "black" : null;
}

export const LEGAL_HINT_MAX_MOVES = 40;

/** Legal moves from `fen`, listed in the error so the model can pick a real move. */
export function legalMovesHint(fen: string | null | undefined): string {
  if (!fen) return "";
  try {
    const moves = new Chess(fen).moves();
    if (moves.length === 0) return "";
    const listed = moves.slice(0, LEGAL_HINT_MAX_MOVES).join(", ");
    return `; legal moves here: ${listed}${moves.length > LEGAL_HINT_MAX_MOVES ? ", ..." : ""}`;
  } catch {
    return "";
  }
}
