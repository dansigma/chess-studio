import { Chess, DEFAULT_POSITION, type Square } from "chess.js";
import { applyNullMoveFen } from "../../chess/null-move";
import { structureChanges } from "../../chess/facts/structure";
import type { PositionFacts, ThreatSet } from "../../chess/facts/types";
import { formatScore, type EngineLine } from "../../engine/stockfish-client";
import type { SiteLocale } from "../../i18n/locale";
import { formatGameCount, formatShare, SMALL_SAMPLE_PARENT_GAMES } from "../courses/ai-chapter/chapter-pack";
import type { ExplorerGameRow, ExplorerResponse } from "../explorer-types";
import { DEFAULT_ASK_MASTER_LEVEL, type AskMasterLevel } from "./level";
import type { OpeningCharacter } from "./opening-character";

export const POSITION_PACK_BYTES = 15 * 1024;
/** Fewer than this many games for a move marks its statistics as a small sample. */
export const SMALL_SAMPLE_GAMES = 30;

type PackInput = {
  fen: string;
  sanLine: readonly string[];
  level?: AskMasterLevel;
  locale?: SiteLocale;
  startFen?: string;
  opening?: { eco: string; name: string } | null;
  character?: OpeningCharacter | null;
  facts?: PositionFacts;
  threats?: readonly ThreatSet[];
  engineLines?: readonly EngineLine[];
  maia?: {
    elo: number;
    /** Set when the student's band is below the lowest Elo browser Maia supports. */
    floorNote?: string | null;
    moves: readonly { san: string; prob: number; trapLine?: EngineLine }[];
  };
  lichess?: ExplorerResponse;
  xd?: ExplorerResponse;
  xdGames?: readonly ExplorerGameRow[];
};

function lastMoveChanges(chess: Chess | undefined, { sanLine, startFen }: PackInput) {
  if (!chess || sanLine.length === 0) return undefined;
  try {
    const replay = new Chess(startFen);
    let before = replay.fen();
    for (const san of sanLine) {
      before = replay.move(san).before;
    }
    const after = replay.fen();
    // Counters do not affect pawn structure, and may differ in imported positions.
    if (after.split(" ", 4).join(" ") === chess.fen().split(" ", 4).join(" ")) {
      return structureChanges(before, after);
    }
  } catch {
    // The history alone cannot identify the previous position if replay fails.
  }
}

function boardFacts(facts: PositionFacts, changes: ReturnType<typeof lastMoveChanges>) {
  const pieces = new Map(facts.pieces.map(({ square, type }) => [
    square, `${type === "p" ? "" : type.toUpperCase()}${square}`,
  ]));
  const pieceAt = (square: string) => pieces.get(square) ?? square;
  return {
    hanging: facts.pieces.filter((piece) => piece.hanging).map(({ square, attackers, defenders }) => ({
      piece: pieceAt(square), attackers: attackers.map(pieceAt), defenders: defenders.map(pieceAt),
    })),
    pins: facts.pieces.flatMap(({ square, pinned }) => pinned
      ? [{ kind: pinned.kind, piece: pieceAt(square), by: pieceAt(pinned.by), to: pieceAt(pinned.to) }]
      : []),
    trapped: facts.pieces.filter((piece) => piece.trapped).map(({ square }) => pieceAt(square)),
    skewers: facts.skewers.map(({ by, front, behind }) => ({
      by: pieceAt(by), front: pieceAt(front), behind: pieceAt(behind),
    })),
    files: facts.files,
    pawns: [...facts.pawns],
    breaks: facts.breaks.map(({ side, to }) => ({ side, move: to })),
    centre: facts.centre,
    lastMoveChanges: changes,
    // A square held by a pawn is not a hole anyone can use.
    weakSquares: facts.weakSquares.filter(({ square }) => !facts.pieces.some((piece) => piece.square === square && piece.type === "p")),
    outposts: facts.outposts,
    kings: facts.kings,
  };
}

function explorerRows(
  chess: Chess | undefined,
  source: ExplorerResponse | undefined,
  locale: SiteLocale,
) {
  if (!chess || !source || source.notice) return undefined;
  const san = new Map(chess.moves({ verbose: true }).map((move) => [move.lan, move.san]));
  const legal = source.moves.filter((row) => row.games > 0 && san.has(row.uci))
    .sort((a, b) => b.games - a.games);
  const movesTotal = legal.reduce((sum, row) => sum + row.games, 0);
  const parentGames = Math.max(source.total ?? (source.white + source.draws + source.black), movesTotal);
  const sourceLabel = source.source === "lichess"
    ? (locale === "pt-br" ? "no Lichess" : "on Lichess")
    : (locale === "pt-br" ? "na Base XD" : "in Base XD");

  return legal.map((row) => {
    const moveSan = san.get(row.uci)!;
    const gamesText = formatGameCount(row.games, locale);
    const { shareText } = formatShare(parentGames > 0 ? row.games / parentGames : 0, parentGames, locale);
    // Warn whenever the share is approximate (thin parent sample, as in
    // formatShare) or the move itself was seen in few games.
    const smallSample = row.games < SMALL_SAMPLE_GAMES || parentGames < SMALL_SAMPLE_PARENT_GAMES;
    const text = locale === "pt-br"
      ? `${moveSan} aparece em ${shareText} das partidas ${sourceLabel} (${gamesText})${smallSample ? " — amostra pequena" : ""}`
      : `${moveSan} is played in ${shareText} of games ${sourceLabel} (${gamesText})${smallSample ? " — small sample" : ""}`;
    return {
      san: moveSan,
      games: row.games,
      whitePct: Math.round(row.white * 100 / row.games),
      drawPct: Math.round(row.draws * 100 / row.games),
      blackPct: Math.round(row.black * 100 / row.games),
      ...(smallSample ? { smallSample: true as const } : {}),
      text,
    };
  });
}

function threatRows(chess: Chess | undefined, threats?: readonly ThreatSet[]) {
  if (!chess || !threats) return undefined;
  return threats.flatMap((set) => {
    if (set.status !== "ok") return [];
    let board: Chess;
    try {
      board = set.by === chess.turn() ? chess : new Chess(applyNullMoveFen(chess.fen()));
    } catch {
      return []; // No SAN for the side not to move when the null move is illegal.
    }
    const san = new Map(board.moves({ verbose: true }).map((move) => [move.lan, move.san]));
    return set.threats.flatMap(({ uci, kind, targets }) => {
      const move = san.get(uci);
      const mover = board.get(uci.slice(0, 2) as Square);
      const piece = mover ? `${mover.type === "p" ? "" : mover.type.toUpperCase()}${uci.slice(0, 2)}` : undefined;
      return move ? [{ kind, by: set.by, san: move, piece, targets }] : [];
    });
  });
}

const PIECE_ORDER = "kqrbnp";

/** Every piece by side, so the model never has to decode the FEN itself. */
function boardList(chess: Chess | undefined) {
  if (!chess) return undefined;
  const sides: Record<"w" | "b", { type: string; name: string }[]> = { w: [], b: [] };
  for (const row of chess.board()) {
    for (const square of row) {
      if (square) sides[square.color].push({ type: square.type, name: `${square.type === "p" ? "" : square.type.toUpperCase()}${square.square}` });
    }
  }
  const list = (pieces: { type: string; name: string }[]) => pieces
    .sort((a, b) => PIECE_ORDER.indexOf(a.type) - PIECE_ORDER.indexOf(b.type))
    .map(({ name }) => name).join(" ");
  return { toMove: chess.turn() === "w" ? "white" : "black", white: list(sides.w), black: list(sides.b) };
}

/**
 * Maia's probability as a ready-to-cite phrase in words (idea from the Tinsel
 * candidate), so the model never turns the number into a share of games.
 */
const MAIA_WORDS = [
  { min: 0.5, "pt-br": "muito provável", en: "very likely" },
  { min: 0.25, "pt-br": "provável", en: "likely" },
  { min: 0.1, "pt-br": "plausível", en: "plausible" },
  { min: 0.05, "pt-br": "possível", en: "possible" },
  { min: 0, "pt-br": "pouco comum", en: "uncommon" },
] as const;

function maiaText(san: string, prob: number, locale: SiteLocale) {
  const words = (MAIA_WORDS.find(({ min }) => prob >= min) ?? MAIA_WORDS[MAIA_WORDS.length - 1])[locale];
  return locale === "pt-br"
    ? `Para jogadores deste nível, o modelo Pinokio estima ${san} como ${words}`
    : `For players at this level, the Pinokio model rates ${san} as ${words}`;
}

export function buildPositionPack(input: PackInput) {
  const { fen, level = DEFAULT_ASK_MASTER_LEVEL, locale = "en", opening, facts, threats, lichess, xd, xdGames, engineLines } = input;
  let chess: Chess | undefined;
  try {
    chess = new Chess(fen);
  } catch {
    // Keep the submitted position and history even when board data is unavailable.
  }

  // Trap refutations follow the three search lines, so engine[0] stays the
  // position's evaluation and the audit's line check can verify them.
  const lines = engineLines?.slice(0, 3) ?? [];
  const maia = input.maia && {
    elo: input.maia.elo,
    ...(input.maia.floorNote ? { floorNote: input.maia.floorNote } : {}),
    moves: input.maia.moves.slice(0, 3).map(({ san, prob, trapLine }) => {
      const text = maiaText(san, prob, locale);
      if (!trapLine) return { san, text };
      if (!lines.includes(trapLine)) lines.push(trapLine);
      return { san, text, trap: true as const };
    }),
  };
  const pack = {
    fen,
    board: boardList(chess),
    level,
    moves: [...input.sanLine],
    startFen: input.startFen === DEFAULT_POSITION ? undefined : input.startFen,
    earlierMovesOmitted: undefined as number | undefined,
    opening: opening ?? undefined,
    ...(input.character ? { character: input.character } : {}),
    facts: facts?.valid ? boardFacts(facts, lastMoveChanges(chess, input)) : undefined,
    threats: threatRows(chess, threats),
    maia,
    engine: chess && lines.length
      ? lines.map((line) => ({
        san: line.pvSan,
        eval: formatScore(line, chess.turn()).replace("M", "#"),
      }))
      : undefined,
    lichess: explorerRows(chess, lichess, locale),
    xd: explorerRows(chess, xd, locale),
    xdGames: xdGames?.slice(0, 8).map((game) => ({
      id: game.id,
      white: game.whiteName,
      black: game.blackName,
      whiteRating: game.whiteRating,
      blackRating: game.blackRating,
      year: game.year,
      result: game.winner === "white" ? "1-0" : game.winner === "black" ? "0-1" : game.winner === "draw" ? "1/2-1/2" : null,
      event: game.event,
    })),
  };

  const encoder = new TextEncoder();
  function overBudget() {
    return encoder.encode(JSON.stringify(pack).replaceAll("<", "\\u003c")).byteLength > POSITION_PACK_BYTES;
  }

  while (pack.xdGames?.length && overBudget()) pack.xdGames.pop();
  while (Math.max(pack.lichess?.length ?? 0, pack.xd?.length ?? 0) > 6 && overBudget()) {
    const rows = (pack.lichess?.length ?? 0) >= (pack.xd?.length ?? 0) ? pack.lichess : pack.xd;
    rows?.pop();
  }
  for (const detail of [pack.facts?.weakSquares, pack.facts?.skewers, pack.facts?.pawns, pack.threats]) {
    while (detail?.length && overBudget()) detail.pop();
  }
  if (pack.character && overBudget()) delete pack.character;
  if (pack.maia && overBudget()) {
    pack.maia = undefined;
    // Without the trap marks, an appended refutation would read as a fourth engine line.
    pack.engine = pack.engine?.slice(0, Math.min(3, engineLines?.length ?? 0));
  }
  // Protect the useful position data even for unusually long imported games.
  while (pack.moves.length && overBudget()) {
    pack.moves.splice(0, Math.ceil(pack.moves.length / 4));
    pack.earlierMovesOmitted = input.sanLine.length - pack.moves.length;
  }
  if (overBudget()) {
    const minimal: Partial<typeof pack> & Pick<typeof pack, "fen" | "moves" | "level"> = { fen, level, moves: [] };
    return minimal;
  }
  return pack;
}
