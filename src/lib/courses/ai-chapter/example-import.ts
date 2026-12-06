// SIG-1674 (epic SIG-1666): pure PGN -> style-example importer.
// Parses study PGNs, converts Portuguese piece letters to English SAN, splits
// combined "opponent move + our reply" comments per move, classifies each
// excerpt by kind, and drops empty comments or excerpts with illegal numbered
// moves. No filesystem or network I/O here so tests stay pure.

import { parseGame, type ParseTree } from "@mliebelt/pgn-parser";
import type { PgnMove } from "@mliebelt/pgn-types";
import { Chess, DEFAULT_POSITION } from "chess.js";
import { pgnGameChunks } from "@/src/chess/pgn-clean";
import type { CourseColor, CourseLanguage } from "@/src/courses/types";
import { fenPly, parseAnswer, type AnswerPosition } from "@/src/lib/ask-master/answer-lines";
import type { CommentExampleKind, CourseCommentExample } from "./style-examples";

export type ImportedCommentExample = CourseCommentExample & {
  sourceCourse: string;
  sourceRef: string;
};

export type DroppedExampleRecord = {
  sourceRef: string;
  reason: "empty" | "invalid_move";
  detail?: string;
  text: string;
};

export type ImportPgnExamplesOptions = {
  language: CourseLanguage;
  side: CourseColor;
  sourceCourse: string;
  /** File label (e.g. "cap1.pgn") used to build deterministic `sourceRef` keys. */
  fileLabel?: string;
};

export type ImportPgnExamplesResult = {
  examples: ImportedCommentExample[];
  dropped: DroppedExampleRecord[];
};

const PT_PIECE_TO_EN: Readonly<Record<string, string>> = {
  C: "N",
  T: "R",
  D: "Q",
  R: "K",
};

const PT_SAN_RE =
  /(^|[\s([{"'.,;:/\u2013\u2014-]|\d\.{1,3})([CTDR])([a-h]?[1-8]?x?[a-h][1-8](?:=[CTDRBNQ])?[+#!?]*)(?=$|[\s)\]}"'.,;:!?\u2013\u2014-])/g;

const PT_PROMO_RE =
  /(^|[\s([{"'.,;:/\u2013\u2014-]|\d\.{1,3})([a-h](?:x[a-h])?[18])=([CTDR])([+#!?]*)(?=$|[\s)\]}"'.,;:!?\u2013\u2014-])/g;

/**
 * Convert Portuguese SAN piece letters (`C` -> `N`, `T` -> `R`, `D` -> `Q`,
 * `R` -> `K`; `B` stays `B`) in prose to standard English SAN.
 */
export function convertPortugueseSanToEnglish(text: string): string {
  const withPieces = text.replace(PT_SAN_RE, (_full, prefix: string, piece: string, rest: string) => {
    const mapped = PT_PIECE_TO_EN[piece] ?? piece;
    const mappedRest = rest.replace(/=([CTDR])/, (_p, promo: string) => `=${PT_PIECE_TO_EN[promo] ?? promo}`);
    return `${prefix}${mapped}${mappedRest}`;
  });
  return withPieces.replace(
    PT_PROMO_RE,
    (_full, prefix: string, pawnMove: string, promo: string, suffix: string) =>
      `${prefix}${pawnMove}=${PT_PIECE_TO_EN[promo] ?? promo}${suffix}`,
  );
}

function normalizeWhitespace(text: string): string {
  return text.replace(/\r\n?/g, "\n").replace(/[ \t]*\n[ \t]*/g, " ").replace(/\s{2,}/g, " ").trim();
}

/** True when a comment has no meaningful prose (empty or punctuation-only like "."). */
export function isEmptyOrTrivialComment(text: string): boolean {
  const cleaned = normalizeWhitespace(text);
  if (!cleaned) return true;
  return !/[A-Za-zÀ-ÿ0-9]/.test(cleaned);
}

/**
 * Split prose into sentences while preserving chess move numbers (`1.e4`,
 * `5...cxd4`, `...d5`).
 */
export function splitIntoSentences(text: string): string[] {
  const normalized = normalizeWhitespace(text);
  if (!normalized) return [];

  // Temporarily mask move-number dots and ellipsis so they never trigger splits.
  const masked = normalized
    .replace(/\.{3}/g, "\u0001\u0001\u0001")
    .replace(
      /(\d+)\.(?=\s*(?:O-O-O|O-O|0-0-0|0-0|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8]|[a-h][1-8])\b)/g,
      "$1\u0002",
    );

  const rawParts = masked.split(/(?<=[.!?])\s+(?=[A-ZÀ-Ý0-9\u0001"'(])/);
  return rawParts
    .map((part) => part.replace(/\u0001\u0001\u0001/g, "...").replace(/\u0002/g, ".").trim())
    .filter(Boolean);
}

const WELCOME_RE =
  /\b(welcome|bem-vind[oa]|in this (?:first |second |third |final )?(?:chapter|study)|in our (?:first |second |third |final )?(?:chapter|study)|neste (?:primeiro |segundo |terceiro )?(?:capítulo|estudo)|no (?:primeiro |segundo |terceiro )?estudo|nossa análise de)\b/i;

const EN_OUR_REPLY_RE =
  /\b(we\s+(?:respond|reply|play|continue|capture|recapture|take|trade|exchange|develop|castle|challenge|strike|counterattack|calmly|simply|immediately|now|can|will|should|choose|go|push|slide|pin|unpin|block|retreat|defend|protect|support|reinforce|solidify|consolidate|prepare|plan|conclude|switch|give|throw|double|sacrifice|avoid|keep|leave|create|start)|we'll|we're\s+(?:ready|fine)|our\s+(?:response|reply|idea|plan|solution|focus)|let's|instead\s+we|naturally,\s+we|don't\s+fear|not\s+at\s+all!)\b/i;

const PT_OUR_REPLY_RE =
  /\b(nós\b|respondemos|jogamos|jogaremos|vamos|podemos|devemos|faremos|recapturamos|recapturaremos|capturamos|capturaremos|desenvolvemos|desenvolveremos|trocamos|bloqueamos|gosto\s+de|sugiro|nossa\s+(?:ideia|resposta|escolha)|nosso\s+plano|agora\s+(?:jogamos|jogaremos|[a-h][1-8]|[KQRBN][a-h]?[1-8]?)|simplesmente\s+(?:capturamos|recapturamos|desenvolvemos|bloqueamos|nos\s+desenvolveremos)|apenas\s+(?:capturamos|recapturamos|desenvolveremos)|então\s+(?:apenas\s+)?(?:recapturamos|desenvolveremos|desenvolvemos)|e\s+agora\s+(?:jogamos|jogaremos|[a-h][1-8])|fazer\s+o\s+roque\s+aqui|primeiro,\s+porém,\s+faremos|primeiro\s+garantimos)\b/i;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function sentenceCitesSan(sentence: string, san: string): boolean {
  const bare = san.replace(/[+#!?]+$/, "");
  if (!bare) return false;
  const escaped = escapeRegExp(bare);
  const re = new RegExp(`(?:^|[\\s(\\[{"'.,;:/\\-]|\.\.\.|\\d\\.{1,3})${escaped}[+#!?]*(?=$|[\\s)\\]}"'.,;:!?\\-])`);
  return re.test(sentence);
}

/**
 * Split a comment attached to an opponent's move into:
 * - `opponentText`: sentences describing the opponent's move
 * - `ourReplyText`: sentences announcing/explaining our immediate reply
 */
export function splitOpponentAndReplyComment(
  comment: string,
  nextOurSan: string | null,
  language: CourseLanguage,
): { opponentText: string; ourReplyText: string } {
  const normalized = normalizeWhitespace(comment);
  if (!normalized || !nextOurSan) {
    return { opponentText: normalized, ourReplyText: "" };
  }

  const sentences = splitIntoSentences(normalized);
  if (sentences.length < 2) {
    return { opponentText: normalized, ourReplyText: "" };
  }

  const replyCue = language === "pt-br" ? PT_OUR_REPLY_RE : EN_OUR_REPLY_RE;
  let splitIndex = -1;
  for (let i = 1; i < sentences.length; i += 1) {
    const s = sentences[i];
    if (sentenceCitesSan(s, nextOurSan) || replyCue.test(s)) {
      splitIndex = i;
      break;
    }
  }

  if (splitIndex <= 0) {
    return { opponentText: normalized, ourReplyText: "" };
  }

  return {
    opponentText: sentences.slice(0, splitIndex).join(" "),
    ourReplyText: sentences.slice(splitIndex).join(" "),
  };
}

const NUMBERED_MOVE_SEQ_RE =
  /(?<![A-Za-z0-9.])(\d+(?:\.{3}|\u2026|\.)\s*(?:O-O-O|O-O|0-0-0|0-0|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8]|[a-h][1-8])(?:=[QRBN])?[+#]?(?:\s+(?:\d+(?:\.{3}|\u2026|\.)\s*)?(?:O-O-O|O-O|0-0-0|0-0|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8]|[a-h][1-8])(?:=[QRBN])?[+#]?)*)/g;

/**
 * Validate every numbered move sequence in `text` using `parseAnswer`
 * (`src/lib/ask-master/answer-lines.ts`) against the node's replayed
 * `AnswerPosition` (and optionally one ply ahead if the comment mentions an
 * immediate reply). Returns `{ ok: true }` or `{ ok: false, invalidMove }`.
 */
export function validateExcerptNumberedMoves(
  text: string,
  position: AnswerPosition,
  extraForwardFens: readonly string[] = [],
  options?: {
    currentMoveSan?: string | null;
    currentMovePly?: number | null;
    lineMoves?: readonly string[];
    studyMainLinePosition?: AnswerPosition;
  },
): { ok: true } | { ok: false; invalidMove: string } {
  const candidatePositions: AnswerPosition[] = [position];
  if (extraForwardFens.length > 0) {
    const extendedLineFens = [...position.lineFens];
    for (const f of extraForwardFens) {
      extendedLineFens.push(f);
      candidatePositions.push({
        currentFen: f,
        lineFens: [...extendedLineFens],
        lineStartPly: position.lineStartPly,
      });
    }
  }
  if (options?.studyMainLinePosition) {
    candidatePositions.push(options.studyMainLinePosition);
  }

  const currentBareSan = options?.currentMoveSan?.replace(/[+#!?]+$/, "") ?? null;

  for (const match of text.matchAll(NUMBERED_MOVE_SEQ_RE)) {
    const rawSeq = match[1].trim();
    let matchedLine: { startPly: number; firstSan: string } | null = null;
    for (const pos of candidatePositions) {
      const segments = parseAnswer(`[[${rawSeq}]]`, pos);
      const lineSeg = segments.find((seg) => seg.type === "line");
      if (lineSeg && lineSeg.type === "line" && lineSeg.moves.length > 0) {
        matchedLine = { startPly: lineSeg.startPly, firstSan: lineSeg.moves[0].san };
        break;
      }
    }
    if (!matchedLine) {
      return { ok: false, invalidMove: rawSeq };
    }

    // Catch off-by-one move-number typos for the node's own move (e.g. writing
    // "6...Bg4" on 7...Bg4 when Bg4 was not actually played on move 6).
    if (
      currentBareSan &&
      options?.currentMovePly != null &&
      options?.lineMoves &&
      matchedLine.startPly < options.currentMovePly &&
      matchedLine.firstSan.replace(/[+#!?]+$/, "") === currentBareSan
    ) {
      const actualMoveAtStartPly = options.lineMoves[matchedLine.startPly - position.lineStartPly];
      if (actualMoveAtStartPly && actualMoveAtStartPly.replace(/[+#!?]+$/, "") !== currentBareSan) {
        return { ok: false, invalidMove: rawSeq };
      }
    }
  }

  return { ok: true };
}

const TRAP_RE =
  /\b(blunder|mistake|loses|losing|hanging|falls?\s+into|trap|greedy|greedily|bad\s+idea|isn't\s+a\s+good\s+idea|shouldn't|erro\s+grave|erro\b|perde\b|pendurada|injogável|armadilha|isca|ruim\b|não\s+é\s+nada\s+bom|não\s+é\s+assim|problemático|não\s+deveriam)\b/i;

const REFUTATION_RE =
  /\b(wins?\s+(?:a\s+piece|material|the\s+queen|a\s+knight)|fork|refut|punish|winning|crushing|overwhelming|ganha(?:mos|r)?\s+(?:uma\s+peça|material|um\s+cavalo)|perde\s+um\s+cavalo|vence\b|decisivo|ataque\s+vencedor|ataque\s+descoberto|completamente\s+ganhas|praticamente\s+ganhas|praticamente\s+ganho|estão\s+perdidas|estão\s+ganhas)\b/i;

function classifyExcerptKind(params: {
  text: string;
  isRoot: boolean;
  ply: number;
  by: "our" | "opponent" | null;
  isVariationStart: boolean;
  isLeaf: boolean;
  parentWasTrap: boolean;
}): CommentExampleKind {
  const { text, isRoot, ply, by, isVariationStart, isLeaf, parentWasTrap } = params;
  if (isRoot || (ply <= 2 && WELCOME_RE.test(text))) {
    return "study_welcome";
  }
  if (by === "opponent" && TRAP_RE.test(text)) {
    return "trap";
  }
  if (by === "our" && (parentWasTrap || REFUTATION_RE.test(text))) {
    return "refutation";
  }
  if (isLeaf) {
    return "end_of_line";
  }
  if (by === "opponent" && isVariationStart) {
    return "deviation";
  }
  return by === "our" ? "our_move" : "opponent_move";
}

function headerValue(headers: ParseTree["tags"], name: string): string | null {
  if (!headers || typeof headers !== "object") return null;
  const raw = (headers as Record<string, unknown>)[name];
  return typeof raw === "string" && raw.trim() ? raw.trim() : null;
}

function cleanMoveComment(raw: string | undefined, language: CourseLanguage): string {
  if (!raw) return "";
  const cleaned = normalizeWhitespace(raw);
  if (isEmptyOrTrivialComment(cleaned)) return "";
  return language === "pt-br" ? convertPortugueseSanToEnglish(cleaned) : cleaned;
}

type PendingNode = {
  ref: string;
  ply: number;
  san: string | null;
  by: "our" | "opponent" | null;
  isRoot: boolean;
  isVariationStart: boolean;
  isLeaf: boolean;
  parentWasTrap: boolean;
  text: string;
  position: AnswerPosition;
  lineMoves: string[];
  extraForwardFens: string[];
};

/**
 * Import style examples from a PGN string (one or more studies/games).
 * Pure function — no filesystem or network access.
 */
export function importExamplesFromPgn(
  pgnText: string,
  options: ImportPgnExamplesOptions,
): ImportPgnExamplesResult {
  const { language, side, sourceCourse, fileLabel = "study.pgn" } = options;
  const ourTurn = side === "white" ? "w" : "b";
  const chunks = pgnGameChunks(pgnText);
  const examples: ImportedCommentExample[] = [];
  const dropped: DroppedExampleRecord[] = [];

  for (let gameIdx = 0; gameIdx < chunks.length; gameIdx += 1) {
    const chunk = chunks[gameIdx];
    let parsed: ParseTree;
    try {
      parsed = parseGame(chunk, { startRule: "game" });
    } catch {
      continue;
    }

    const studyLabel =
      headerValue(parsed.tags, "Study") ??
      headerValue(parsed.tags, "Event") ??
      `study-${gameIdx + 1}`;
    const startFen = headerValue(parsed.tags, "FEN") ?? DEFAULT_POSITION;
    const baseStartPly = fenPly(startFen);
    const pending: PendingNode[] = [];

    // Game-level comment before move 1 (e.g. Alapin study welcomes).
    const rootRaw = parsed.gameComment?.comment;
    if (rootRaw !== undefined) {
      const cleaned = cleanMoveComment(rootRaw, language);
      const ref = `${fileLabel}#${gameIdx + 1}:root`;
      if (!cleaned) {
        dropped.push({ sourceRef: ref, reason: "empty", text: rootRaw });
      } else {
        pending.push({
          ref,
          ply: 0,
          san: null,
          by: null,
          isRoot: true,
          isVariationStart: false,
          isLeaf: false,
          parentWasTrap: false,
          text: cleaned,
          position: { currentFen: startFen, lineFens: [startFen], lineStartPly: baseStartPly },
          lineMoves: [],
          extraForwardFens: [],
        });
      }
    }

    // Pre-compute the study's full main-line FENs so `study_welcome` intros
    // that preview the study's theme move (e.g. "4.c3", "2...d6") validate cleanly.
    const mainLineFens: string[] = [startFen];
    if (Array.isArray(parsed.moves)) {
      const mainChess = new Chess(startFen);
      for (const m of parsed.moves) {
        const tok = m.notation?.notation;
        if (!tok) break;
        try {
          const played = mainChess.move(tok);
          if (!played) break;
          mainLineFens.push(mainChess.fen());
        } catch {
          break;
        }
      }
    }
    const studyMainLinePosition: AnswerPosition = {
      currentFen: mainLineFens[mainLineFens.length - 1],
      lineFens: mainLineFens,
      lineStartPly: baseStartPly,
    };

    const walkLine = (
      moves: readonly PgnMove[],
      startFenForLine: string,
      lineFensPrefix: readonly string[],
      lineMovesPrefix: readonly string[],
      pathPrefix: string,
      isVariationLine: boolean,
      inheritedParentTrap: boolean,
    ) => {
      const chess = new Chess(startFenForLine);
      const lineFens = [...lineFensPrefix];
      const lineMoves = [...lineMovesPrefix];
      let currentPath = pathPrefix;
      let parentWasTrap = inheritedParentTrap;
      let carriedOurReply: { text: string; ref: string } | null = null;

      for (let i = 0; i < moves.length; i += 1) {
        const moveObj = moves[i];
        const fenBefore = chess.fen();
        const turnBefore = chess.turn();
        const sanToken = moveObj.notation?.notation;
        if (!sanToken) break;

        let played;
        try {
          played = chess.move(sanToken);
        } catch {
          break;
        }
        if (!played) break;

        const fenAfter = chess.fen();
        const ply = lineFens.length;
        const movePath = currentPath ? `${currentPath}/${played.lan}` : played.lan;
        const ref = `${fileLabel}#${gameIdx + 1}:${movePath}`;
        const by: "our" | "opponent" = turnBefore === ourTurn ? "our" : "opponent";
        const isVariationStart = isVariationLine && i === 0;
        const isLeaf = i === moves.length - 1;

        // Walk sibling variations attached to this move (branching from `fenBefore`).
        if (Array.isArray(moveObj.variations) && moveObj.variations.length > 0) {
          for (let vIdx = 0; vIdx < moveObj.variations.length; vIdx += 1) {
            const variationMoves = moveObj.variations[vIdx];
            if (Array.isArray(variationMoves) && variationMoves.length > 0) {
              walkLine(
                variationMoves,
                fenBefore,
                lineFens,
                lineMoves,
                currentPath,
                true,
                parentWasTrap,
              );
            }
          }
        }

        currentPath = movePath;
        lineFens.push(fenAfter);
        lineMoves.push(played.san);
        const currentPos: AnswerPosition = {
          currentFen: fenAfter,
          lineFens: [...lineFens],
          lineStartPly: baseStartPly,
        };

        // Peek at the next main-line move (if any) to support splitting
        // opponent+our comments and validating immediate-reply citations.
        const nextMoveObj = moves[i + 1];
        let nextSan: string | null = null;
        let nextBy: "our" | "opponent" | null = null;
        const extraForwardFens: string[] = [];
        if (nextMoveObj?.notation?.notation) {
          try {
            const peek = new Chess(fenAfter);
            const nextTurn = peek.turn();
            const peekPlayed = peek.move(nextMoveObj.notation.notation);
            if (peekPlayed) {
              nextSan = peekPlayed.san;
              nextBy = nextTurn === ourTurn ? "our" : "opponent";
              extraForwardFens.push(peek.fen());
            }
          } catch {
            // Ignore unplayable peek move.
          }
        }

        const rawComment = [moveObj.commentMove, moveObj.commentAfter]
          .filter((c): c is string => typeof c === "string" && c.length > 0)
          .join(" ");

        if (rawComment.length > 0 && isEmptyOrTrivialComment(rawComment)) {
          dropped.push({ sourceRef: ref, reason: "empty", text: rawComment });
        }

        const cleaned = cleanMoveComment(rawComment, language);

        // Attach any split-off reply text from the previous opponent move.
        let ownText = cleaned;
        if (by === "our" && carriedOurReply) {
          ownText = ownText ? `${carriedOurReply.text} ${ownText}` : carriedOurReply.text;
          carriedOurReply = null;
        } else {
          carriedOurReply = null;
        }

        const isWelcomeMove = ply <= 2 && WELCOME_RE.test(ownText);

        // If this is an opponent move followed by our move, split sentences
        // announcing our reply onto our move's node (unless it's a study welcome).
        if (
          by === "opponent" &&
          ownText &&
          !isWelcomeMove &&
          nextBy === "our" &&
          nextSan
        ) {
          const { opponentText, ourReplyText } = splitOpponentAndReplyComment(
            ownText,
            nextSan,
            language,
          );
          ownText = opponentText;
          if (ourReplyText) {
            carriedOurReply = { text: ourReplyText, ref };
          }
        }

        let thisWasTrap = false;
        if (ownText) {
          const kind = classifyExcerptKind({
            text: ownText,
            isRoot: false,
            ply,
            by,
            isVariationStart,
            isLeaf,
            parentWasTrap,
          });
          thisWasTrap = kind === "trap";
          pending.push({
            ref,
            ply,
            san: played.san,
            by,
            isRoot: false,
            isVariationStart,
            isLeaf,
            parentWasTrap,
            text: ownText,
            position: currentPos,
            lineMoves: [...lineMoves],
            extraForwardFens,
          });
        }

        parentWasTrap = thisWasTrap;
      }
    };

    if (Array.isArray(parsed.moves) && parsed.moves.length > 0) {
      walkLine(parsed.moves, startFen, [startFen], [], "", false, false);
    }

    // Validate numbered moves in every pending excerpt and emit final records.
    for (const item of pending) {
      const kind = classifyExcerptKind({
        text: item.text,
        isRoot: item.isRoot,
        ply: item.ply,
        by: item.by,
        isVariationStart: item.isVariationStart,
        isLeaf: item.isLeaf,
        parentWasTrap: item.parentWasTrap,
      });
      const check = validateExcerptNumberedMoves(item.text, item.position, item.extraForwardFens, {
        currentMoveSan: item.san,
        currentMovePly: item.ply > 0 ? baseStartPly + item.ply - 1 : null,
        lineMoves: item.lineMoves,
        ...(kind === "study_welcome" ? { studyMainLinePosition } : {}),
      });
      if (!check.ok) {
        dropped.push({
          sourceRef: item.ref,
          reason: "invalid_move",
          detail: `illegal or misnumbered move: ${check.invalidMove}`,
          text: item.text,
        });
        continue;
      }
      examples.push({
        language,
        kind,
        side,
        text: item.text,
        sourceCourse,
        sourceRef: `${studyLabel} :: ${item.ref}`,
      });
    }
  }

  return { examples, dropped };
}
