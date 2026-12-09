// SIG-1671 (epic SIG-1666, step 5/7): validates AI-generated chapter comments
// (step 4/7) against the ChapterPack (step 3/7) and the actual board positions.
// Pure validation (no network) so it runs both in the browser and in tests;
// batch regeneration takes an injected function so step 6/7 can pass a fetch
// wrapper to POST /api/admin/courses/ai-chapter/comments and tests can pass a fake.
//
// Design & rules documented here:
// 1. SAN move resolution:
//    - Bracketed lines `[[...]]` and numbered move sequences (`7.Ne5`, `7...d6`,
//      `7.Ne5 d6 8.Bxf6`) are validated via `parseAnswer` (`answer-lines.ts`)
//      against the node's replayed `AnswerPosition` (which includes `parentFen`
//      and earlier line FENs), or accepted if they belong to a pack line
//      (`eval.pv`, `trap.refutation.line`, `transposesTo.line`, `rootLine`, or
//      ancestor/sibling/descendant lines in `pack.nodes`).
//    - Unambiguous bare SAN (`Nf6`, `Bxe5`, `O-O`, `cxd5`, `e8=Q`) is accepted
//      if legal from the node's position, legal from the parent's position, or
//      present in a pack line for the node.
//    - Bare square names (`e4`, `d5`, `f7`) standing alone in prose are NOT
//      checked as pawn moves because chess prose routinely references squares
//      ("peão de d4", "outpost on d5").
//    - Errors for an illegal move list the legal moves of the position it was
//      meant for (node or parent), so the regeneration call can pick a real move.
// 2. Cited numbers & rounding tolerance:
//    - Percentages:
//      - Labeled results (`26% de vitórias`, `34% draws`, `40% losses`, `score`)
//        must match the corresponding `node.results` field (exact `±0.5`, or
//        `±2` when prefaced by an approximation like `cerca de` / `about`).
//      - Other percentages must match one of the node's pack percentages
//        (`popularity.sharePct`, `results.{win,draw,loss,score}Pct`,
//        `trap.{maiaProbPct,lossPct}`):
//        - Exact pack share (`"71%"`): `±0.5` for plain citations, `±3` when
//          prefaced by `cerca de` / `about` / `~`.
//        - Approximate pack share (`"cerca de 30%"` / `"about 30%"`, rounded to
//          nearest 5%): `±2.5` tolerance.
//        - Upper-bound pack share (`"menos de 1%"`/`"under 1%"` or `"menos de 5%"`/
//          `"under 5%"`): accepts matching upper-bound phrasing or values below
//          the threshold.
//    - Game counts (`42 partidas`, `cerca de 4.100 partidas`, `1,400 games`):
//      matched ONLY when attached to `partida(s)` / `game(s)` (ignoring Elo
//      ratings, pawn counts, move numbers, etc.), using the same rounding bands
//      as `formatGameCount` (`<100` exact; `100..999` nearest 10; `1000..9999`
//      nearest 100; `>=10000` nearest 1000).
// 3. Positional claims:
//    - Reuses `proseClaims` and `claimTruth` from `src/lib/ask-master/audit.ts`
//      with `currentMoveLabel: node.move?.label` so citing the node's own move
//      does not trigger the future-sentence skip, while genuinely future,
//      hypothetical, or negated sentences are skipped to avoid false positives.
//    - The node's own move used as a subject ("5.Bg5 pins our knight on f6") is
//      rewritten as the piece on its destination square ("the bishop on g5")
//      before the claims are read, so those claims are checked too.
// 4. Evaluation consistency:
//    - Checks unambiguous winning/equal evaluation statements in non-future,
//      non-hypothetical sentences against `node.eval.bucket` and `node.eval.favor`:
//      - Claiming "winning" when Stockfish says `equal` or `small_advantage` fails.
//      - Claiming "equal" when Stockfish says `winning` or `clear_advantage` fails.
//      - Reversing the winning side (us vs opponent / White vs Black) fails.
//      - An advantage statement ("small advantage", "White is better", "as
//        pretas têm vantagem") given to the wrong side fails; a "clear"/"big"
//        advantage when Stockfish says `equal` fails. Sentences that name no
//        side are not checked for the side.
// 5. Regeneration & fallback:
//    - All failing nodes are sent together in ONE batch call to `regenerateBatch`.
//    - Each regenerated comment is re-checked once. Still-failing nodes (or all
//      failing nodes if the batch call fails/throws) receive a minimal comment
//      built strictly from pack data and are flagged `needsReview: true`. The
//      minimal comment is written as full sentences ("The opponent plays 7.Ne5.
//      ... Warning: this is the trap move. ... Refutation: ...") and itself
//      passes the checker.

import { Chess, DEFAULT_POSITION } from "chess.js";
import { fenPly, parseAnswer, type AnswerPosition } from "@/src/lib/ask-master/answer-lines";
import { claimTruth, proseClaims, type Claim } from "@/src/lib/ask-master/audit";
import {
  checkEvalSentence,
  legalMovesHint,
  type EvalAssessment,
  type EvalColour,
} from "@/src/lib/ask-master/eval-check";
import type {
  ChapterPack,
  ChapterPackContext,
  ChapterPackNode,
} from "./chapter-pack";
import type { RegenerationTarget } from "./comments-prompt";

/** Matches `MAX_TARGET_ERROR_CHARS` in `app/api/admin/courses/ai-chapter/comments/route.ts`. */
export const MAX_REGENERATION_ERROR_CHARS = 2_000;

// Re-exported so existing imports keep working; the prompt reads the same value.
export { DEFAULT_COPY_NGRAM_WORDS } from "./style-examples";
import { DEFAULT_COPY_NGRAM_WORDS } from "./style-examples";

export type CommentIssueKind = "move" | "number" | "claim" | "eval" | "missing" | "copy" | "game";

export type CheckCommentOptions = {
  /** Style example texts sent in the LLM call for this node/part (used for n-gram copy detection). */
  styleExamples?: readonly string[];
  /** Minimum consecutive folded words that count as copying (default 8). */
  minCopyWords?: number;
};

export type ValidateAndRepairOptions = {
  /** Flat list of style example texts applied to every node. */
  styleExamples?: readonly string[];
  /** Optional per-node style example texts (takes precedence over `styleExamples` when present for a node). */
  styleExamplesByNode?: Readonly<Record<string, readonly string[]>>;
  /** Minimum consecutive folded words that count as copying (default 8). */
  minCopyWords?: number;
};

export type CommentIssue = {
  kind: CommentIssueKind;
  message: string;
};

export type NodeCheckResult = {
  nodeId: string;
  ok: boolean;
  issues: CommentIssue[];
};

export type NodeValidationStatus = "passed" | "regenerated" | "flagged";

export type NodeValidationReport = {
  status: NodeValidationStatus;
  needsReview: boolean;
  /** Errors found on the initial pass (empty when passed on first try). */
  initialErrors: string[];
  /** Remaining errors after regeneration (empty unless flagged). */
  errors: string[];
};

export type ChapterValidationReport = {
  passed: number;
  regenerated: number;
  flagged: number;
  total: number;
  nodes: Record<string, NodeValidationReport>;
};

export type RegenerateBatchInput = {
  mode: "regenerate";
  pack: ChapterPack;
  targets: RegenerationTarget[];
  existingComments: Record<string, string>;
};

export type RegenerateBatchResult = {
  ok: boolean;
  comments: Record<string, string>;
  error?: string;
  /** Provider usage of the regeneration call (tokens + cost), when reported. */
  usage?: { promptTokens?: number | null; completionTokens?: number | null; totalTokens?: number | null; cost?: number | null } | null;
  model?: string;
};

export type RegenerateBatchFn = (
  input: RegenerateBatchInput,
) => Promise<RegenerateBatchResult>;

export type ValidateAndRepairChapterCommentsResult = {
  comments: Record<string, string>;
  flaggedNodeIds: string[];
  report: ChapterValidationReport;
};

export type ReplayedNodePosition = {
  fen: string;
  parentFen: string | null;
  answerPosition: AnswerPosition;
};

// ---------------------------------------------------------------------------
// 1. Position replay from ChapterPack
// ---------------------------------------------------------------------------

function normalizeFenPosition(fen: string): string {
  return fen.trim().split(/\s+/).slice(0, 4).join(" ");
}

function replayRootLine(context: ChapterPackContext): { lineFens: string[]; lineStartPly: number } {
  const targetNorm = normalizeFenPosition(context.startFen);
  if (context.rootMoves.length > 0) {
    try {
      const chess = new Chess(DEFAULT_POSITION);
      const fens = [chess.fen()];
      for (const san of context.rootMoves) {
        const move = chess.move(san);
        if (!move) break;
        fens.push(chess.fen());
      }
      if (normalizeFenPosition(chess.fen()) === targetNorm) {
        fens[fens.length - 1] = context.startFen;
        return { lineFens: fens, lineStartPly: fenPly(fens[0]) };
      }
    } catch {
      // Fall back to starting at `startFen` only.
    }
  }
  return { lineFens: [context.startFen], lineStartPly: fenPly(context.startFen) };
}

function playUciMove(fen: string, uci: string, fallbackSan?: string): string | null {
  try {
    const chess = new Chess(fen);
    if (/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) {
      const from = uci.slice(0, 2);
      const to = uci.slice(2, 4);
      const promotion = uci.length === 5 ? uci[4] : undefined;
      const played = chess.move({ from, to, ...(promotion ? { promotion } : {}) });
      if (played) return chess.fen();
    }
    if (fallbackSan) {
      const played = chess.move(fallbackSan);
      if (played) return chess.fen();
    }
  } catch {
    // Invalid move or FEN
  }
  return null;
}

/**
 * Replay every node in `pack.nodes` from `pack.context.startFen` using each
 * node's UCI path (`id`) to obtain its FEN, parent FEN, and `AnswerPosition`.
 */
export function replayPackPositions(pack: ChapterPack): Map<string, ReplayedNodePosition> {
  const positions = new Map<string, ReplayedNodePosition>();
  const { lineFens: rootFens, lineStartPly: rootStartPly } = replayRootLine(pack.context);

  const rootPos: ReplayedNodePosition = {
    fen: pack.context.startFen,
    parentFen: rootFens.length >= 2 ? rootFens[rootFens.length - 2] : null,
    answerPosition: {
      currentFen: pack.context.startFen,
      lineFens: rootFens,
      lineStartPly: rootStartPly,
    },
  };
  positions.set("root", rootPos);

  for (const node of pack.nodes) {
    if (node.id === "root") continue;
    const parentPos = node.parentId ? positions.get(node.parentId) : undefined;
    let fen: string | null = null;
    let parentFen: string | null = null;
    let lineFens: string[] = [];
    let lineStartPly = rootStartPly;

    if (parentPos && node.move) {
      parentFen = parentPos.fen;
      fen = playUciMove(parentPos.fen, node.move.uci, node.move.san);
      if (fen) {
        lineFens = [...parentPos.answerPosition.lineFens, fen];
        lineStartPly = parentPos.answerPosition.lineStartPly;
      }
    }

    // Fallback: replay full UCI path from startFen if nodes were out of order.
    if (!fen) {
      let curFen = pack.context.startFen;
      const pathFens = [...rootFens];
      let prevFen: string | null = rootPos.parentFen;
      let ok = true;
      for (const uci of node.id.split("/")) {
        const nextFen = playUciMove(curFen, uci);
        if (!nextFen) {
          ok = false;
          break;
        }
        prevFen = curFen;
        curFen = nextFen;
        pathFens.push(curFen);
      }
      if (ok) {
        fen = curFen;
        parentFen = prevFen;
        lineFens = pathFens;
        lineStartPly = rootStartPly;
      }
    }

    if (fen) {
      positions.set(node.id, {
        fen,
        parentFen,
        answerPosition: {
          currentFen: fen,
          lineFens,
          lineStartPly,
        },
      });
    }
  }

  return positions;
}

// ---------------------------------------------------------------------------
// 2. Pack line indexing & SAN validation
// ---------------------------------------------------------------------------

function normalizeCastle(san: string): string {
  return san.replace(/^0-0(?:-0)?/, (c) => c.replaceAll("0", "O"));
}

function sanKey(san: string): string {
  return normalizeCastle(san.trim()).replace(/[+#!?]+$/, "");
}

const SAN_TOKEN_RE = /^(?:O-O-O|O-O|0-0-0|0-0|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8]|[a-h][1-8])(?:=[QRBN])?[+#]?[!?]*$/;
const NUMBERED_MOVE_START_RE = /(?<![A-Za-z0-9.])(\d+)(\.{3}|\u2026|\.)\s*([KQRBNO0a-h][^\s,;:)[\]]*)/g;
const BARE_SAN_RE = /(?<![A-Za-z0-9])((?:O-O-O|O-O|0-0-0|0-0|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8])(?:=[QRBN])?[+#]?)(?![A-Za-z0-9])/g;

type NormalizedLine = {
  /** Sequence of `{ ply?: number; key: string }` parsed from a move line. */
  tokens: Array<{ ply?: number; key: string }>;
};

function parseLineTokens(line: string): NormalizedLine {
  const source = line.trim().replace(/\u2026/g, "...");
  const tokens: Array<{ ply?: number; key: string }> = [];
  let lastPly: number | undefined;

  for (const rawPart of source.split(/\s+/)) {
    const cleaned = rawPart.replace(/[,;:)[\].]+$/, (trail) => (trail === "..." ? "..." : ""));
    if (!cleaned) continue;
    const numbered = /^(\d+)(\.{3}|\.)(.+)$/.exec(cleaned);
    if (numbered) {
      const moveNum = Number(numbered[1]);
      const ply = (moveNum - 1) * 2 + (numbered[2] === "..." ? 1 : 0);
      const san = numbered[3].replace(/[,;:)[\].]+$/, "");
      if (SAN_TOKEN_RE.test(san)) {
        tokens.push({ ply, key: sanKey(san) });
        lastPly = ply;
      }
      continue;
    }
    const bare = cleaned.replace(/[,;:)[\].]+$/, "");
    if (SAN_TOKEN_RE.test(bare)) {
      const ply = lastPly !== undefined ? lastPly + 1 : undefined;
      tokens.push({ ply, key: sanKey(bare) });
      if (ply !== undefined) lastPly = ply;
    }
  }
  return { tokens };
}

type NodePackLines = {
  lines: NormalizedLine[];
  bareSans: Set<string>;
};

function collectNodePackLines(pack: ChapterPack, node: ChapterPackNode): NodePackLines {
  const rawLines: string[] = [];
  const bareSans = new Set<string>();

  if (pack.context.rootLine) rawLines.push(pack.context.rootLine);
  for (const san of pack.context.rootMoves) bareSans.add(sanKey(san));

  const byId = new Map(pack.nodes.map((n) => [n.id, n]));
  const relevantIds = new Set<string>([node.id]);

  // Ancestors
  let cur: ChapterPackNode | undefined = node;
  while (cur?.parentId) {
    relevantIds.add(cur.parentId);
    cur = byId.get(cur.parentId);
  }
  // Siblings & descendants
  const prefix = node.id === "root" ? "" : `${node.id}/`;
  for (const candidate of pack.nodes) {
    if (candidate.parentId === node.parentId && node.parentId !== null) {
      relevantIds.add(candidate.id);
    } else if (node.id === "root" || candidate.id.startsWith(prefix)) {
      relevantIds.add(candidate.id);
    }
  }
  if (node.transposesTo?.nodeId) {
    relevantIds.add(node.transposesTo.nodeId);
  }

  for (const id of relevantIds) {
    const n = byId.get(id);
    if (!n) continue;
    if (n.move) {
      rawLines.push(n.move.label);
      bareSans.add(sanKey(n.move.san));
    }
    if (n.eval?.pv) rawLines.push(n.eval.pv);
    if (n.trap?.refutation.move) rawLines.push(n.trap.refutation.move);
    if (n.trap?.refutation.line) rawLines.push(n.trap.refutation.line);
    if (n.transposesTo?.line) rawLines.push(n.transposesTo.line);
  }

  const lines = rawLines.map(parseLineTokens).filter((l) => l.tokens.length > 0);
  for (const line of lines) {
    for (const token of line.tokens) {
      bareSans.add(token.key);
    }
  }
  return { lines, bareSans };
}

function sequenceInPackLines(seq: NormalizedLine, packLines: NodePackLines): boolean {
  if (seq.tokens.length === 0) return false;
  for (const line of packLines.lines) {
    if (line.tokens.length < seq.tokens.length) continue;
    for (let i = 0; i <= line.tokens.length - seq.tokens.length; i += 1) {
      let matched = true;
      for (let j = 0; j < seq.tokens.length; j += 1) {
        const expected = line.tokens[i + j];
        const actual = seq.tokens[j];
        if (expected.key !== actual.key) {
          matched = false;
          break;
        }
        if (expected.ply !== undefined && actual.ply !== undefined && expected.ply !== actual.ply) {
          matched = false;
          break;
        }
      }
      if (matched) return true;
    }
  }
  return false;
}

function legalSanSet(fen: string | null): Set<string> {
  if (!fen) return new Set();
  try {
    const chess = new Chess(fen);
    return new Set(chess.moves().map(sanKey));
  } catch {
    return new Set();
  }
}

/** The position a numbered sequence starts from, when it is the node's or its parent's. */
function sequenceStartFen(raw: string, pos: ReplayedNodePosition): string | null {
  const m = /^(\d+)(\.{3}|\u2026|\.)/.exec(raw);
  if (!m) return null;
  const ply = (Number(m[1]) - 1) * 2 + (m[2] === "." ? 0 : 1);
  if (ply === fenPly(pos.fen)) return pos.fen;
  if (pos.parentFen && ply === fenPly(pos.parentFen)) return pos.parentFen;
  return null;
}

type ExtractedSequence = {
  raw: string;
  start: number;
  end: number;
};

/**
 * Extract numbered chess move sequences from plain prose (outside `[[...]]`),
 * e.g. `"7.Ne5"`, `"7...d6"`, `"7.Ne5 d6 8.Bxf6"`.
 */
function extractNumberedSequences(text: string): ExtractedSequence[] {
  const sequences: ExtractedSequence[] = [];
  let cursor = 0;

  while (cursor < text.length) {
    NUMBERED_MOVE_START_RE.lastIndex = cursor;
    const match = NUMBERED_MOVE_START_RE.exec(text);
    if (!match) break;

    const moveNum = Number(match[1]);
    const dots = match[2] === "\u2026" ? "..." : match[2];
    const rawFirstSan = match[3].replace(/[,;:)[\].]+$/, "");
    if (!Number.isSafeInteger(moveNum) || moveNum <= 0 || !SAN_TOKEN_RE.test(rawFirstSan)) {
      cursor = match.index + 1;
      continue;
    }

    const start = match.index;
    const firstTokenText = `${match[1]}${dots}${rawFirstSan}`;
    let end = match.index + match[0].length - (match[3].length - rawFirstSan.length);
    const parts: string[] = [firstTokenText];

    // Greedily consume immediately following SAN tokens (with optional move numbers)
    // as long as no sentence-ending punctuation separated them.
    let scan = end;
    while (scan < text.length) {
      const ws = /^\s+/.exec(text.slice(scan));
      if (!ws) break;
      const nextPos = scan + ws[0].length;
      const rest = text.slice(nextPos);

      const nextNumbered = /^(\d+)(\.{3}|\u2026|\.)\s*([KQRBNO0a-h][^\s,;:)[\]]*)/.exec(rest);
      if (nextNumbered) {
        const nextSan = nextNumbered[3].replace(/[,;:)[\].]+$/, "");
        if (SAN_TOKEN_RE.test(nextSan)) {
          const nextDots = nextNumbered[2] === "\u2026" ? "..." : nextNumbered[2];
          parts.push(`${nextNumbered[1]}${nextDots}${nextSan}`);
          scan = nextPos + nextNumbered[0].length - (nextNumbered[3].length - nextSan.length);
          end = scan;
          continue;
        }
      }

      const nextBare = /^([^\s,;:)[\]]+)/.exec(rest);
      if (nextBare) {
        const candidate = nextBare[1].replace(/[,;:)[\].]+$/, "");
        if (SAN_TOKEN_RE.test(candidate)) {
          parts.push(candidate);
          scan = nextPos + candidate.length;
          end = scan;
          continue;
        }
      }

      break;
    }

    sequences.push({ raw: parts.join(" "), start, end });
    cursor = end;
  }

  return sequences;
}

function checkCitedMoves(
  comment: string,
  pos: ReplayedNodePosition,
  packLines: NodePackLines,
): CommentIssue[] {
  const issues: CommentIssue[] = [];
  const reported = new Set<string>();

  // 1. Bracketed lines `[[...]]` via `parseAnswer`
  for (const segment of parseAnswer(comment, pos.answerPosition)) {
    if (segment.type === "invalid-line") {
      const parsed = parseLineTokens(segment.raw);
      if (!sequenceInPackLines(parsed, packLines)) {
        const key = `line:${segment.raw}`;
        if (!reported.has(key)) {
          reported.add(key);
          issues.push({
            kind: "move",
            message: `${segment.raw} is illegal here (and not in any pack line)`,
          });
        }
      }
    }
  }

  // Mask `[[...]]` so we don't double-check their contents.
  const withoutBrackets = comment.replace(/\[\[[\s\S]*?\]\]/g, (m) => " ".repeat(m.length));

  // 2. Numbered move sequences in prose
  const numbered = extractNumberedSequences(withoutBrackets);
  let maskedForBare = withoutBrackets;
  for (const seq of numbered) {
    maskedForBare =
      maskedForBare.slice(0, seq.start) +
      " ".repeat(seq.end - seq.start) +
      maskedForBare.slice(seq.end);

    const segments = parseAnswer(`[[${seq.raw}]]`, pos.answerPosition);
    const isLegalHere = segments.some((segment) => segment.type === "line") &&
      !segments.some((segment) => segment.type === "invalid-line");
    if (isLegalHere) continue;

    const parsed = parseLineTokens(seq.raw);
    if (sequenceInPackLines(parsed, packLines)) continue;

    const key = `num:${seq.raw}`;
    if (!reported.has(key)) {
      reported.add(key);
      issues.push({
        kind: "move",
        message: `${seq.raw} is illegal here (and not in any pack line)${legalMovesHint(sequenceStartFen(seq.raw, pos))}`,
      });
    }
  }

  // 3. Unambiguous bare SAN in prose
  const legalAtNode = legalSanSet(pos.fen);
  const legalAtParent = legalSanSet(pos.parentFen);

  for (const match of maskedForBare.matchAll(BARE_SAN_RE)) {
    const rawSan = match[1];
    const key = sanKey(rawSan);
    if (legalAtNode.has(key) || legalAtParent.has(key) || packLines.bareSans.has(key)) {
      continue;
    }
    const errKey = `bare:${key}`;
    if (!reported.has(errKey)) {
      reported.add(errKey);
      issues.push({
        kind: "move",
        message: `${rawSan} is illegal here (and not in any pack line)${legalMovesHint(pos.fen)}`,
      });
    }
  }

  return issues;
}

// ---------------------------------------------------------------------------
// 3. Cited numbers (percentages, game counts, results)
// ---------------------------------------------------------------------------

const APPROX_BEFORE_RE = /(?:cerca\s+de|aproximadamente|em\s+torno\s+de|por\s+volta\s+de|around|about|roughly|nearly|approx\.?|~)\s*$/i;
const UNDER_BEFORE_RE = /(?:menos\s+de|abaixo\s+de|under|less\s+than|below|<)\s*$/i;

function foldText(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "");
}

type ResultLabel = "win" | "draw" | "loss" | "score";

function detectResultLabel(before: string, after: string): ResultLabel | null {
  const afterClause = foldText(after).split(/[,.;:\n]/)[0] ?? "";
  if (/^\s*(?:de\s+)?(?:vitorias?|wins?)\b/i.test(afterClause)) return "win";
  if (/^\s*(?:de\s+)?(?:empates?|draws?)\b/i.test(afterClause)) return "draw";
  if (/^\s*(?:de\s+)?(?:derrotas?|losses?)\b/i.test(afterClause)) return "loss";
  if (/^\s*(?:de\s+)?(?:pontuacao|score)\b/i.test(afterClause)) return "score";

  const beforeClause = foldText(before).split(/[,.;:\n]/).at(-1) ?? "";
  if (/(?:vitorias?|wins?|win\s+rate)\s*(?:de|of|:)?\s*(?:cerca\s+de|about|around|roughly|~)?\s*$/i.test(beforeClause)) return "win";
  if (/(?:empates?|draws?|draw\s+rate)\s*(?:de|of|:)?\s*(?:cerca\s+de|about|around|roughly|~)?\s*$/i.test(beforeClause)) return "draw";
  if (/(?:derrotas?|losses?|loss\s+rate)\s*(?:de|of|:)?\s*(?:cerca\s+de|about|around|roughly|~)?\s*$/i.test(beforeClause)) return "loss";
  if (/(?:pontuacao|score)\s*(?:de|of|:)?\s*(?:cerca\s+de|about|around|roughly|~)?\s*$/i.test(beforeClause)) return "score";

  return null;
}

function matchesPopularityShare(
  value: number,
  isApprox: boolean,
  isUnder: boolean,
  sharePct: number,
  shareText: string | undefined,
): boolean {
  const foldedShare = foldText(shareText ?? "").toLowerCase();
  if (foldedShare.startsWith("menos de 1%") || foldedShare.startsWith("under 1%")) {
    return (isUnder && value === 1) || value <= 1;
  }
  if (foldedShare.startsWith("menos de 5%") || foldedShare.startsWith("under 5%")) {
    return (isUnder && value === 5) || value < 5;
  }
  const packIsApprox = foldedShare.startsWith("cerca de ") || foldedShare.startsWith("about ");
  if (packIsApprox) {
    // Pack rounded to nearest 5% (e.g. "cerca de 30%"): allow ±2.5 around the rounded value.
    return Math.abs(value - sharePct) <= 2.5;
  }
  // Exact pack integer %: allow ±0.5 for exact citations, or ±3 when the prose explicitly approximates.
  return Math.abs(value - sharePct) <= (isApprox ? 3 : 0.5);
}

function describePackPercentages(node: ChapterPackNode): string {
  const parts: string[] = [];
  if (node.popularity?.shareText) parts.push(`popularity ${node.popularity.shareText}`);
  if (node.results) {
    parts.push(`results ${node.results.winPct}%/${node.results.drawPct}%/${node.results.lossPct}% (score ${node.results.scorePct}%)`);
  }
  if (node.trap) {
    parts.push(`Maia ${node.trap.maiaProbText} / loss ${node.trap.lossPct}%`);
  }
  return parts.join(", ");
}

function matchesGameCount(cited: number, actual: number, isApprox: boolean): boolean {
  if (cited === actual) return true;
  if (actual < 100) return false;
  if (actual < 1_000) {
    const rounded = Math.round(actual / 10) * 10;
    return cited === rounded || (isApprox && Math.abs(cited - actual) <= 10);
  }
  if (actual < 10_000) {
    const rounded = Math.round(actual / 100) * 100;
    return cited === rounded || (isApprox && Math.abs(cited - actual) <= 100);
  }
  const rounded = Math.round(actual / 1_000) * 1_000;
  return cited === rounded || (isApprox && Math.abs(cited - actual) <= 1_000);
}

function checkCitedNumbers(comment: string, node: ChapterPackNode): CommentIssue[] {
  const issues: CommentIssue[] = [];

  // 1. Percentages
  const pctRe = /(\d+(?:[.,]\d+)?)\s*%/g;
  for (const match of comment.matchAll(pctRe)) {
    const rawNum = match[1];
    const value = Number.parseFloat(rawNum.replace(",", "."));
    if (!Number.isFinite(value)) continue;

    const idx = match.index ?? 0;
    const before = comment.slice(Math.max(0, idx - 40), idx);
    const after = comment.slice(idx + match[0].length, idx + match[0].length + 40);
    const foldedBefore = foldText(before);
    const isApprox = APPROX_BEFORE_RE.test(foldedBefore);
    const isUnder = UNDER_BEFORE_RE.test(foldedBefore);

    const resultLabel = detectResultLabel(before, after);
    if (resultLabel) {
      if (!node.results) {
        issues.push({
          kind: "number",
          message: `cites ${rawNum}% (${resultLabel}), but the pack has no results for this node`,
        });
        continue;
      }
      const expected =
        resultLabel === "win" ? node.results.winPct
          : resultLabel === "draw" ? node.results.drawPct
            : resultLabel === "loss" ? node.results.lossPct
              : node.results.scorePct;
      const tolerance = isApprox ? 2 : 0.5;
      if (Math.abs(value - expected) > tolerance) {
        issues.push({
          kind: "number",
          message: `says ${rawNum}% ${resultLabel} but the pack says ${expected}% (${node.results.winPct}%/${node.results.drawPct}%/${node.results.lossPct}%)`,
        });
      }
      continue;
    }

    // Unlabeled percentage: must match at least one percentage field on the node.
    let matched = false;
    let hasAnyPct = false;

    if (node.popularity?.sharePct !== undefined) {
      hasAnyPct = true;
      if (matchesPopularityShare(value, isApprox, isUnder, node.popularity.sharePct, node.popularity.shareText)) {
        matched = true;
      }
    }
    if (!matched && node.results) {
      hasAnyPct = true;
      const tol = isApprox ? 2 : 0.5;
      const targets = [node.results.winPct, node.results.drawPct, node.results.lossPct, node.results.scorePct];
      if (targets.some((t) => Math.abs(value - t) <= tol)) {
        matched = true;
      }
    }
    if (!matched && node.trap) {
      hasAnyPct = true;
      const tol = isApprox ? 2 : 0.5;
      if (Math.abs(value - node.trap.maiaProbPct) <= tol || Math.abs(value - node.trap.lossPct) <= tol) {
        matched = true;
      }
    }

    if (!matched) {
      issues.push({
        kind: "number",
        message: hasAnyPct
          ? `says ${rawNum}% but the pack says ${describePackPercentages(node)}`
          : `says ${rawNum}% but the pack has no percentage data for this node`,
      });
    }
  }

  // 2. Game counts ("42 partidas", "cerca de 4.100 partidas", "1,400 games")
  const gameCountRe = /(?<![A-Za-z0-9.])(\d{1,3}(?:[.,]\d{3})+|\d+)\s+(partidas?|games?)\b/gi;
  for (const match of comment.matchAll(gameCountRe)) {
    const rawCount = match[1];
    const cited = Number.parseInt(rawCount.replace(/[.,]/g, ""), 10);
    if (!Number.isFinite(cited)) continue;

    const idx = match.index ?? 0;
    const before = foldText(comment.slice(Math.max(0, idx - 30), idx));
    const isApprox = APPROX_BEFORE_RE.test(before);

    const allowedCounts: number[] = [];
    if (node.popularity) allowedCounts.push(node.popularity.games);
    if (node.results) allowedCounts.push(node.results.sample);

    if (allowedCounts.length === 0) {
      issues.push({
        kind: "number",
        message: `cites ${match[0]} but the pack has no game count for this node`,
      });
      continue;
    }

    if (!allowedCounts.some((actual) => matchesGameCount(cited, actual, isApprox))) {
      const expected = node.popularity?.gamesText ?? `${node.results?.sample} games`;
      issues.push({
        kind: "number",
        message: `says ${match[0]} but the pack says ${expected}`,
      });
    }
  }

  return issues;
}

// ---------------------------------------------------------------------------
// 4. Positional claims (via audit.ts)
// ---------------------------------------------------------------------------

function formatClaimError(claim: Claim, truth: string): string {
  switch (claim.type) {
    case "pawn":
      return `calls ${claim.square} ${claim.kind}, but ${truth}`;
    case "file":
      return `claims ${claim.file}-file is ${claim.state}, but ${truth}`;
    case "outpost":
      return `calls ${claim.square} an outpost, but ${truth}`;
    case "attacks":
      return `claims ${claim.piece} attacks ${claim.target}, but ${truth}`;
    case "defends":
      return `claims ${claim.piece} defends ${claim.target}, but ${truth}`;
    case "pins":
      return `claims ${claim.piece} pins ${claim.target}, but ${truth}`;
    case "pinned":
      return `claims ${claim.piece} is pinned, but ${truth}`;
    case "hanging":
      return `claims ${claim.piece} is hanging, but ${truth}`;
    case "on":
      return `places ${claim.piece} on ${claim.square}, but ${truth}`;
    default:
      return truth;
  }
}

const PIECE_NOUNS = {
  en: { K: "king", Q: "queen", R: "rook", B: "bishop", N: "knight", P: "pawn" },
  "pt-br": { K: "rei", Q: "dama", R: "torre", B: "bispo", N: "cavalo", P: "peão" },
} as const;

/**
 * Comments often use the node's own move as the subject ("5.Bg5 pins our
 * knight on f6"). The move has been played in the node position, so rewrite
 * its label as the piece on its destination square ("the bishop on g5") and
 * let the audit.ts patterns check the claim.
 */
function rewriteOwnMoveLabel(comment: string, node: ChapterPackNode, language: ChapterPackContext["language"]): string {
  const label = node.move?.label;
  const uci = node.id.split("/").at(-1) ?? "";
  if (!label || !/^[a-h][1-8][a-h][1-8]/.test(uci)) return comment;
  const san = label.replace(/^\d+\.(?:\.\.)?/, "");
  if (/^O-O/.test(san)) return comment;
  const letter = (/^[KQRBN]/.exec(san)?.[0] ?? "P") as keyof typeof PIECE_NOUNS.en;
  const square = uci.slice(2, 4);
  const phrase = language === "pt-br"
    ? `${letter === "Q" || letter === "R" ? "a" : "o"} ${PIECE_NOUNS["pt-br"][letter]} em ${square}`
    : `the ${PIECE_NOUNS.en[letter]} on ${square}`;
  const variants = [label, label.replace("...", "\u2026")];
  let out = comment;
  for (const variant of variants) {
    out = out.replace(new RegExp(`(?<![\\w.])${escapeRegExp(variant)}[!?]*(?![\\w])`, "g"), phrase);
  }
  return out;
}

function checkPositionalClaims(
  comment: string,
  pos: ReplayedNodePosition,
  node: ChapterPackNode,
  language: ChapterPackContext["language"],
): CommentIssue[] {
  const claims = proseClaims(rewriteOwnMoveLabel(comment, node, language), pos.answerPosition, {
    ...(node.move?.label ? { currentMoveLabel: node.move.label } : {}),
  });
  const issues: CommentIssue[] = [];
  for (const claim of claims) {
    const truth = claimTruth(claim, pos.answerPosition);
    if (truth !== undefined) {
      issues.push({
        kind: "claim",
        message: formatClaimError(claim, truth),
      });
    }
  }
  return issues;
}

// ---------------------------------------------------------------------------
// 5. Evaluation consistency
// ---------------------------------------------------------------------------

// Evaluation words, the claimed-favour inference, and the future/negation
// skips live in `src/lib/ask-master/eval-check.ts` (shared with Ask the
// Master, SIG-1676); the repertoire side is the reference for "us"/"opponent".

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function checkEvalConsistency(
  comment: string,
  node: ChapterPackNode,
  context: ChapterPackContext,
): CommentIssue[] {
  if (!node.eval) return [];
  const issues: CommentIssue[] = [];
  const folded = foldText(comment);

  const sentences = folded.split(/(?<=[.!?])\s+|\n+/);
  const ourSide: EvalColour = context.side;
  const assessment: EvalAssessment = {
    bucket: node.eval.bucket,
    favor: node.eval.favor === "equal" ? "equal" : node.eval.favor === "us" ? ourSide : ourSide === "white" ? "black" : "white",
  };

  for (const sentence of sentences) {
    const issue = checkEvalSentence(sentence, assessment, {
      referenceSide: ourSide,
      ...(node.move?.label ? { currentMoveLabel: node.move.label } : {}),
    });
    if (!issue) continue;
    const message = issue.code === "winning"
      ? `calls the position winning ("${issue.phrase}"), but Stockfish says ${node.eval.label}`
      : issue.code === "winning_wrong_side"
        ? `attributes the winning evaluation to the wrong side; Stockfish says ${node.eval.label}`
        : issue.code === "clear_advantage"
          ? `claims a clear advantage ("${issue.phrase}"), but Stockfish says ${node.eval.label}`
          : issue.code === "advantage_wrong_side"
            ? `gives the advantage to the wrong side ("${issue.phrase}"); Stockfish says ${node.eval.label}`
            : `calls the position equal ("${issue.phrase}"), but Stockfish says ${node.eval.label}`;
    issues.push({ kind: "eval", message });
  }

  return issues;
}

// ---------------------------------------------------------------------------
// 5b. Style-example copy detection (8-word folded n-grams, pure/no network)
// ---------------------------------------------------------------------------

/**
 * Fold text to lowercase ASCII alphanumeric words (accents stripped) for
 * style-example n-gram copy detection. Comments are pt-br or en only, so the
 * Latin letters left after NFD cover them; other scripts are dropped.
 */
export function foldCopyWords(text: string): string[] {
  const folded = text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  const matches = folded.match(/[a-z0-9]+/g);
  return matches ?? [];
}

export type CopiedExampleMatch = {
  matchedPhrase: string;
  wordCount: number;
};

/**
 * Check whether `comment` repeats a consecutive run of at least `minWords`
 * (default 8) folded words from any string in `examples`.
 */
export function findCopiedExampleRun(
  comment: string,
  examples: readonly string[],
  minWords = DEFAULT_COPY_NGRAM_WORDS,
): CopiedExampleMatch | null {
  if (minWords <= 0 || examples.length === 0) return null;
  // Keep each folded word next to the original word it came from, so the
  // reported phrase keeps the comment's accents and case.
  const commentWords: string[] = [];
  const tokenOf: number[] = [];
  const tokens = comment.match(/\S+/g) ?? [];
  tokens.forEach((token, index) => {
    for (const folded of foldCopyWords(token)) {
      commentWords.push(folded);
      tokenOf.push(index);
    }
  });
  if (commentWords.length < minWords) return null;

  const ngrams = new Set<string>();
  for (const example of examples) {
    const words = foldCopyWords(example);
    if (words.length < minWords) continue;
    for (let i = 0; i <= words.length - minWords; i += 1) {
      ngrams.add(words.slice(i, i + minWords).join(" "));
    }
  }
  if (ngrams.size === 0) return null;

  // Report the longest copied run (consecutive overlapping n-gram hits).
  let best: { start: number; end: number } | null = null;
  let runStart = -1;
  for (let i = 0; i <= commentWords.length - minWords; i += 1) {
    const hit = ngrams.has(commentWords.slice(i, i + minWords).join(" "));
    if (hit && runStart < 0) runStart = i;
    if (runStart >= 0 && (!hit || i === commentWords.length - minWords)) {
      const end = (hit ? i : i - 1) + minWords;
      if (!best || end - runStart > best.end - best.start) best = { start: runStart, end };
      runStart = -1;
    }
  }
  if (!best) return null;
  return {
    matchedPhrase: tokens
      .slice(tokenOf[best.start], tokenOf[best.end - 1] + 1)
      .join(" ")
      .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""),
    wordCount: best.end - best.start,
  };
}

function checkExampleCopy(
  comment: string,
  options?: CheckCommentOptions,
): CommentIssue[] {
  const examples = options?.styleExamples;
  if (!examples || examples.length === 0) return [];
  const minWords = options?.minCopyWords ?? DEFAULT_COPY_NGRAM_WORDS;
  const match = findCopiedExampleRun(comment, examples, minWords);
  if (!match) return [];
  return [
    {
      kind: "copy",
      message: `comment copies ${match.wordCount} consecutive words from a style example ("${match.matchedPhrase}"); rewrite in your own words without borrowing phrasing from the examples`,
    },
  ];
}

// ---------------------------------------------------------------------------
// 6. Pure single-node & full-chapter check APIs
// ---------------------------------------------------------------------------

// Model-game citations join two proper names with a dash and end in ", year".
// Extraction is linear: find each ", year", then read name words backwards from
// it, so prose full of capitalised words or hyphens cannot cause backtracking.
const NAME_TOKEN = /^(?:\p{Lu}[\p{L}\p{M}'’]*(?:-\p{L}[\p{L}\p{M}'’]*)*\.?|da|de|del|della|dos|du|van|von|der|den|le|la)$/u;
const CITATION_YEAR = /,\s*(\d{4})(?!\d)/g;
/** Longest name text considered before a year; real names are far shorter. */
const MAX_CITATION_CHARS = 120;

type GameCitation = { text: string; year: number; splits: { white: string; black: string }[] };

/** Words of a name: capitalised words, surname particles, separated by spaces or commas. */
function isPlayerName(text: string): boolean {
  const words = text.split(/[\s,]+/).filter(Boolean);
  return words.length > 0 && words.length <= 8 && words.every((word) => NAME_TOKEN.test(word))
    && /\p{Lu}/u.test(text);
}

/** The run of name words that ends `text`; any prose before it is dropped. */
function trailingName(text: string): string {
  const parts = text.split(/([\s,]+)/);
  let start = parts.length;
  for (let i = parts.length - 1; i >= 0; i -= 2) {
    if (!NAME_TOKEN.test(parts[i])) break;
    start = i;
  }
  return parts.slice(start).join("");
}

function extractGameCitations(comment: string): GameCitation[] {
  const citations: GameCitation[] = [];
  for (const match of comment.matchAll(CITATION_YEAR)) {
    const before = comment.slice(Math.max(0, match.index - MAX_CITATION_CHARS), match.index);
    const splits: GameCitation["splits"] = [];
    let text = "";
    // With an ASCII separator, an internal surname hyphen looks identical, so try each dash.
    // Accept the en dash, em dash and ASCII hyphen, spaced or not: an LLM may "normalise"
    // the punctuation, and a citation the extractor skips is never checked against the games.
    for (const dash of before.matchAll(/\s?([–—-])\s?/g)) {
      const black = before.slice(dash.index + dash[0].length);
      const white = trailingName(before.slice(0, dash.index));
      if (!white || !/^\S/.test(black) || !isPlayerName(black)) continue;
      splits.push({ white, black });
      text ||= `${white}${dash[0]}${black}${match[0]}`;
    }
    if (splits.length) citations.push({ text, year: Number(match[1]), splits });
  }
  return citations;
}

function playerNameMatches(cited: string, database: string): boolean {
  const fold = (name: string) => name.normalize("NFD").replace(/\p{M}/gu, "")
    .replace(/[’]/g, "'").replace(/\s+/g, " ").trim().toLowerCase();
  const [first, ...rest] = database.split(",").map((part) => part.trim());
  const surname = rest.length ? first : first.split(/\s+/).at(-1) ?? first;
  const aliases = [database, surname];
  if (rest.length) aliases.push(`${rest.join(" ")} ${first}`);
  const foldedAliases = aliases.map(fold);
  return foldedAliases.includes(fold(cited));
}

/** The White side may carry capitalised lead-in words ("See", "Na partida de"), so try each word suffix. */
function whiteNameMatches(cited: string, database: string): boolean {
  const words = cited.trim().split(/\s+/);
  return words.some((_, start) => playerNameMatches(words.slice(start).join(" "), database));
}

function checkModelGames(comment: string, node: ChapterPackNode): CommentIssue[] {
  const citations = extractGameCitations(comment);
  const issues: CommentIssue[] = [];
  if (citations.length > 1) {
    issues.push({ kind: "game", message: "cite at most one model game in this comment" });
  }
  if (/\{\{\s*game\b/i.test(comment)) {
    issues.push({ kind: "game", message: "use a plain-text model game citation in White–Black, year format" });
  }
  for (const citation of citations) {
    if (!node.games?.some((game) => game.year === citation.year && citation.splits.some(({ white, black }) =>
      whiteNameMatches(white, game.white) && playerNameMatches(black, game.black)
    ))) {
      issues.push({
        kind: "game",
        message: `model game "${citation.text}" is absent from this node's Base XD games (${node.games?.length
          ? `available: ${node.games.map((game) => game.citation).join("; ")}`
          : "this node has none: cite no game here"})`,
      });
    }
  }
  return issues;
}

/**
 * Purely validate a single node's comment against its `ChapterPackNode`,
 * `ChapterPackContext`, and replayed board position.
 */
export function checkNodeComment(
  pack: ChapterPack,
  node: ChapterPackNode,
  comment: string | undefined,
  positions: ReadonlyMap<string, ReplayedNodePosition> = replayPackPositions(pack),
  options?: CheckCommentOptions,
): NodeCheckResult {
  const trimmed = typeof comment === "string" ? comment.trim() : "";
  if (!trimmed) {
    return {
      nodeId: node.id,
      ok: false,
      issues: [{ kind: "missing", message: "comment is missing or empty" }],
    };
  }

  const pos = positions.get(node.id);
  const packLines = collectNodePackLines(pack, node);
  const issues: CommentIssue[] = [];

  if (pos) {
    issues.push(...checkCitedMoves(trimmed, pos, packLines));
    issues.push(...checkPositionalClaims(trimmed, pos, node, pack.context.language));
  }
  issues.push(...checkCitedNumbers(trimmed, node));
  issues.push(...checkModelGames(trimmed, node));
  issues.push(...checkEvalConsistency(trimmed, node, pack.context));
  issues.push(...checkExampleCopy(trimmed, options));

  return {
    nodeId: node.id,
    ok: issues.length === 0,
    issues,
  };
}

function resolveNodeCheckOptions(
  nodeId: string,
  options?: ValidateAndRepairOptions,
): CheckCommentOptions | undefined {
  if (!options) return undefined;
  const styleExamples = options.styleExamplesByNode?.[nodeId] ?? options.styleExamples;
  if (!styleExamples?.length && options.minCopyWords === undefined) return undefined;
  return {
    ...(styleExamples?.length ? { styleExamples } : {}),
    ...(options.minCopyWords !== undefined ? { minCopyWords: options.minCopyWords } : {}),
  };
}

/**
 * Purely validate all node comments in a `ChapterPack` (no network).
 */
export function checkChapterComments(
  pack: ChapterPack,
  comments: Readonly<Record<string, string>>,
  options?: ValidateAndRepairOptions,
): Map<string, NodeCheckResult> {
  const positions = replayPackPositions(pack);
  const results = new Map<string, NodeCheckResult>();
  for (const node of pack.nodes) {
    results.set(
      node.id,
      checkNodeComment(pack, node, comments[node.id], positions, resolveNodeCheckOptions(node.id, options)),
    );
  }
  return results;
}

// ---------------------------------------------------------------------------
// 7. Minimal data-only fallback comment
// ---------------------------------------------------------------------------

/**
 * Build a minimal fallback comment strictly from pack data in the course
 * language (`pt-br` or `en`). Used when a node fails validation twice (or when
 * regeneration fails).
 */
export function buildMinimalComment(
  node: ChapterPackNode,
  context: ChapterPackContext,
): string {
  const pt = context.language === "pt-br";
  const parts: string[] = [];
  const say = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    const capitalized = trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
    parts.push(/[.!?]$/.test(capitalized) ? capitalized : `${capitalized}.`);
  };

  if (!node.move) {
    const opening = context.opening;
    if (pt) {
      say(opening
        ? `Posição inicial: ${opening.name} (${opening.eco}) após ${context.rootLine}`
        : `Posição inicial após ${context.rootLine}`);
    } else {
      say(opening
        ? `Starting position: ${opening.name} (${opening.eco}) after ${context.rootLine}`
        : `Starting position after ${context.rootLine}`);
    }
  } else if (pt) {
    say(node.move.by === "our" ? `Jogamos ${node.move.label}` : `O adversário joga ${node.move.label}`);
    if (node.isRefutation) say("Este é o lance de refutação");
  } else {
    say(node.move.by === "our" ? `We play ${node.move.label}` : `The opponent plays ${node.move.label}`);
    if (node.isRefutation) say("This is the refuting move");
  }

  if (node.opening && node.move) {
    say(pt ? `Abertura: ${node.opening.name} (${node.opening.eco})` : `Opening: ${node.opening.name} (${node.opening.eco})`);
  }
  if (node.popularity?.text) say(node.popularity.text);
  if (node.results?.text && !node.results.smallSample) say(node.results.text);
  if (node.eval?.label) say(pt ? `Avaliação: ${node.eval.label}` : `Evaluation: ${node.eval.label}`);
  if (node.trap) {
    if (pt) {
      if (!node.isRefutation) say("Cuidado: este é o lance da armadilha");
      say(`Probabilidade estimada do Maia: ${node.trap.maiaProbText}`);
      say(`Perda avaliada: ${node.trap.lossPct} pontos percentuais`);
      say(`Refutação: ${node.trap.refutation.line}`);
    } else {
      if (!node.isRefutation) say("Warning: this is the trap move");
      say(`Estimated Maia probability: ${node.trap.maiaProbText}`);
      say(`Evaluated loss: ${node.trap.lossPct} percentage points`);
      say(`Refutation: ${node.trap.refutation.line}`);
    }
  }
  if (node.transposesTo) {
    say(pt ? `Transpõe para ${node.transposesTo.line}` : `Transposes to ${node.transposesTo.line}`);
  }

  return parts.join(" ");
}

// ---------------------------------------------------------------------------
// 8. Orchestration: check -> single batch regenerate -> re-check -> fallback
// ---------------------------------------------------------------------------

function formatTargetError(issues: readonly CommentIssue[]): string {
  const joined = issues.map((issue) => issue.message).join("; ");
  if (joined.length <= MAX_REGENERATION_ERROR_CHARS) return joined;
  return `${joined.slice(0, MAX_REGENERATION_ERROR_CHARS - 3)}...`;
}

/**
 * Validate every comment in `pack`, regenerate all failing nodes together in
 * ONE batch call via `regenerateBatch`, re-validate the regenerated comments,
 * and replace any still-failing comment with a data-only minimal comment
 * flagged `needsReview: true`.
 */
export async function validateAndRepairChapterComments(
  pack: ChapterPack,
  initialComments: Readonly<Record<string, string>>,
  regenerateBatch: RegenerateBatchFn,
  options?: ValidateAndRepairOptions,
): Promise<ValidateAndRepairChapterCommentsResult> {
  const positions = replayPackPositions(pack);
  const initialChecks = new Map<string, NodeCheckResult>();
  const targets: RegenerationTarget[] = [];

  for (const node of pack.nodes) {
    const check = checkNodeComment(
      pack,
      node,
      initialComments[node.id],
      positions,
      resolveNodeCheckOptions(node.id, options),
    );
    initialChecks.set(node.id, check);
    if (!check.ok) {
      targets.push({
        nodeId: node.id,
        error: formatTargetError(check.issues),
      });
    }
  }

  const finalComments: Record<string, string> = {};
  const nodeReports: Record<string, NodeValidationReport> = {};
  const flaggedNodeIds: string[] = [];

  let passed = 0;
  let regenerated = 0;
  let flagged = 0;

  // Record all initially passing nodes first.
  for (const node of pack.nodes) {
    const initial = initialChecks.get(node.id)!;
    if (initial.ok) {
      finalComments[node.id] = initialComments[node.id].trim();
      nodeReports[node.id] = {
        status: "passed",
        needsReview: false,
        initialErrors: [],
        errors: [],
      };
      passed += 1;
    }
  }

  if (targets.length === 0) {
    return {
      comments: finalComments,
      flaggedNodeIds,
      report: {
        passed,
        regenerated,
        flagged,
        total: pack.nodes.length,
        nodes: nodeReports,
      },
    };
  }

  // Call regenerate ONCE for all failed nodes together.
  let regenResult: RegenerateBatchResult;
  try {
    regenResult = await regenerateBatch({
      mode: "regenerate",
      pack,
      targets,
      existingComments: { ...initialComments },
    });
  } catch (err) {
    regenResult = {
      ok: false,
      comments: {},
      error: err instanceof Error ? err.message : "Regeneration request failed",
    };
  }

  const byId = new Map(pack.nodes.map((n) => [n.id, n]));

  for (const target of targets) {
    const node = byId.get(target.nodeId)!;
    const initial = initialChecks.get(target.nodeId)!;
    const initialErrors = initial.issues.map((i) => i.message);

    if (!regenResult.ok) {
      finalComments[node.id] = buildMinimalComment(node, pack.context);
      flaggedNodeIds.push(node.id);
      flagged += 1;
      nodeReports[node.id] = {
        status: "flagged",
        needsReview: true,
        initialErrors,
        errors: [
          ...initialErrors,
          `regeneration failed: ${regenResult.error ?? "unknown error"}; replaced with the minimal comment`,
        ],
      };
      continue;
    }

    const candidate = regenResult.comments[node.id];
    const recheck = checkNodeComment(
      pack,
      node,
      candidate,
      positions,
      resolveNodeCheckOptions(node.id, options),
    );
    if (recheck.ok && typeof candidate === "string") {
      finalComments[node.id] = candidate.trim();
      regenerated += 1;
      nodeReports[node.id] = {
        status: "regenerated",
        needsReview: false,
        initialErrors,
        errors: [],
      };
    } else {
      finalComments[node.id] = buildMinimalComment(node, pack.context);
      flaggedNodeIds.push(node.id);
      flagged += 1;
      nodeReports[node.id] = {
        status: "flagged",
        needsReview: true,
        initialErrors,
        errors: [
          ...recheck.issues.map((i) => i.message),
          "regenerated comment failed again; replaced with the minimal comment",
        ],
      };
    }
  }

  return {
    comments: finalComments,
    flaggedNodeIds,
    report: {
      passed,
      regenerated,
      flagged,
      total: pack.nodes.length,
      nodes: nodeReports,
    },
  };
}

/**
 * Convenience helper for the admin UI (step 6/7) to wire `validateAndRepairChapterComments`
 * directly to `POST /api/admin/courses/ai-chapter/comments`.
 */
/** Client-side limit, above the route's 180 s provider timeout. */
export const ROUTE_REGENERATE_TIMEOUT_MS = 240_000;

export function createRouteRegenerator(
  endpoint = "/api/admin/courses/ai-chapter/comments",
  fetchFn: typeof fetch = fetch,
  timeoutMs = ROUTE_REGENERATE_TIMEOUT_MS,
): RegenerateBatchFn {
  return async (input) => {
    const response = await fetchFn(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      return {
        ok: false,
        comments: {},
        error: `HTTP ${response.status}`,
      };
    }
    let data: {
      ok?: boolean;
      comments?: Record<string, string>;
      model?: string;
      usage?: RegenerateBatchResult["usage"];
      part?: { status?: string; error?: { message?: string }; usage?: RegenerateBatchResult["usage"] };
    };
    try {
      data = await response.json();
    } catch {
      return { ok: false, comments: {}, error: "Regeneration returned invalid JSON" };
    }
    if (!data.ok || !data.comments || typeof data.comments !== "object") {
      return {
        ok: false,
        comments: {},
        error: data.part?.error?.message ?? "Regeneration returned unsuccessful result",
      };
    }
    return {
      ok: true,
      comments: data.comments,
      usage: data.usage ?? data.part?.usage ?? null,
      ...(typeof data.model === "string" ? { model: data.model } : {}),
    };
  };
}
