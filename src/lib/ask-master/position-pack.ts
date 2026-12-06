import { Chess, DEFAULT_POSITION, type Square } from "chess.js";
import { applyNullMoveFen } from "../../chess/null-move";
import { structureChanges } from "../../chess/facts/structure";
import type { PositionFacts, ThreatSet } from "../../chess/facts/types";
import { formatScore, type EngineLine } from "../../engine/stockfish-client";
import type { SiteLocale } from "../../i18n/locale";
import type { ExplorerGameRow, ExplorerResponse } from "../explorer-types";
import { DEFAULT_ASK_MASTER_LEVEL, type AskMasterLevel } from "./level";
import type { OpeningCharacter } from "./opening-character";

export const POSITION_PACK_BYTES = 15 * 1024;

type PackInput = {
  fen: string;
  sanLine: readonly string[];
  level?: AskMasterLevel;
  /** Language of the ready-to-cite popularity sentences (defaults to English). */
  language?: SiteLocale;
  startFen?: string;
  opening?: { eco: string; name: string } | null;
  character?: OpeningCharacter | null;
  facts?: PositionFacts;
  threats?: readonly ThreatSet[];
  engineLines?: readonly EngineLine[];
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

function explorerRows(chess: Chess | undefined, source?: ExplorerResponse) {
  if (!chess || !source || source.notice) return undefined;
  const san = new Map(chess.moves({ verbose: true }).map((move) => [move.lan, move.san]));
  return source.moves.filter((row) => row.games > 0 && san.has(row.uci))
    .sort((a, b) => b.games - a.games)
    .map((row) => ({
      san: san.get(row.uci)!,
      games: row.games,
      whitePct: Math.round(row.white * 100 / row.games),
      drawPct: Math.round(row.draws * 100 / row.games),
      blackPct: Math.round(row.black * 100 / row.games),
    }));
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

/** Below this many games at the position, a database share is only a rough guide. */
export const POSITION_POPULARITY_SMALL_SAMPLE_GAMES = 100;

export type PositionPackPopularityEntry = {
  /** SAN of the most-played move in this database. */
  move: string;
  games: number;
  /** Ready-to-cite sentence in the answer language; reuse as written, never rebuild the numbers. */
  text: string;
  /** True when the position's sample in this database is below `POSITION_POPULARITY_SMALL_SAMPLE_GAMES`. */
  smallSample?: true;
};

export type PositionPackPopularity = {
  lichess?: PositionPackPopularityEntry;
  xd?: PositionPackPopularityEntry;
};

function formatPopularityInteger(value: number, language: SiteLocale): string {
  const separator = language === "pt-br" ? "." : ",";
  return String(Math.round(value)).replace(/\B(?=(\d{3})+(?!\d))/g, separator);
}

/** Game-count phrasing mirroring the chapter pack (`formatGameCount`). */
function formatPopularityGames(games: number, language: SiteLocale): string {
  const unit = language === "pt-br" ? (games === 1 ? "partida" : "partidas") : (games === 1 ? "game" : "games");
  const approx = language === "pt-br" ? "cerca de" : "about";
  if (games < 100) return `${games} ${unit}`;
  if (games < 1_000) return `${approx} ${formatPopularityInteger(Math.round(games / 10) * 10, language)} ${unit}`;
  if (games < 10_000) return `${approx} ${formatPopularityInteger(Math.round(games / 100) * 100, language)} ${unit}`;
  return `${approx} ${formatPopularityInteger(Math.round(games / 1_000) * 1_000, language)} ${unit}`;
}

/** Share phrasing mirroring the chapter pack (`formatShare`): exact above the small-sample floor, nearest 5% below it. */
function formatPopularityShare(share: number, sample: number, language: SiteLocale): string {
  const pct = share * 100;
  if (pct < 0.5) return language === "pt-br" ? "menos de 1%" : "under 1%";
  if (sample < POSITION_POPULARITY_SMALL_SAMPLE_GAMES) {
    if (share >= 0.995) return "100%";
    if (pct < 2.5) return language === "pt-br" ? "menos de 5%" : "under 5%";
    const rounded = Math.min(95, Math.max(5, Math.round(pct / 5) * 5));
    return language === "pt-br" ? `cerca de ${rounded}%` : `about ${rounded}%`;
  }
  return `${Math.round(pct)}%`;
}

type PopularityRow = { san: string; games: number };

function popularityEntry(
  source: "lichess" | "xd",
  response: ExplorerResponse | undefined,
  rows: PopularityRow[] | undefined,
  language: SiteLocale,
): PositionPackPopularityEntry | undefined {
  const top = rows?.[0];
  if (!response || response.notice || !top || top.games <= 0) return undefined;
  const reported = response.total ?? response.white + response.draws + response.black;
  const rowGames = rows.reduce((sum, row) => sum + row.games, 0);
  const sample = reported > 0 && reported >= top.games ? reported : Math.max(rowGames, top.games);
  if (sample <= 0) return undefined;
  const smallSample = sample < POSITION_POPULARITY_SMALL_SAMPLE_GAMES;
  const shareText = formatPopularityShare(top.games / sample, sample, language);
  const gamesText = formatPopularityGames(top.games, language);
  const text = language === "pt-br"
    ? `${top.san} é o lance mais jogado ${source === "lichess" ? "na base do Lichess" : "na base do Xadrez Digital"}: ${shareText} das partidas da base (${gamesText})${smallSample ? " — amostra pequena, trate a porcentagem como uma referência aproximada" : ""}.`
    : `${top.san} is the most played move ${source === "lichess" ? "in the Lichess database" : "in the Xadrez Digital database"}: ${shareText} of the database games (${gamesText})${smallSample ? " — small sample, so treat the share as a rough guide" : ""}.`;
  return {
    move: top.san,
    games: top.games,
    text,
    ...(smallSample ? { smallSample: true as const } : {}),
  };
}

/** Ready-to-cite most-played-move sentences for Lichess and XD, so the model never builds numbers itself. */
function buildPopularity(
  language: SiteLocale,
  lichess: ExplorerResponse | undefined,
  xd: ExplorerResponse | undefined,
  lichessRows: PopularityRow[] | undefined,
  xdRows: PopularityRow[] | undefined,
): PositionPackPopularity | undefined {
  const lichessEntry = popularityEntry("lichess", lichess, lichessRows, language);
  const xdEntry = popularityEntry("xd", xd, xdRows, language);
  if (!lichessEntry && !xdEntry) return undefined;
  return {
    ...(lichessEntry ? { lichess: lichessEntry } : {}),
    ...(xdEntry ? { xd: xdEntry } : {}),
  };
}

export function buildPositionPack(input: PackInput) {
  const { fen, level = DEFAULT_ASK_MASTER_LEVEL, opening, facts, threats, lichess, xd, xdGames, engineLines } = input;
  let chess: Chess | undefined;
  try {
    chess = new Chess(fen);
  } catch {
    // Keep the submitted position and history even when board data is unavailable.
  }

  const lichessRows = explorerRows(chess, lichess);
  const xdRows = explorerRows(chess, xd);
  const popularity = buildPopularity(input.language ?? "en", lichess, xd, lichessRows, xdRows);

  const pack = {
    fen,
    board: boardList(chess),
    level,
    moves: [...input.sanLine],
    startFen: input.startFen === DEFAULT_POSITION ? undefined : input.startFen,
    earlierMovesOmitted: undefined as number | undefined,
    opening: opening ?? undefined,
    ...(input.character ? { character: input.character } : {}),
    ...(popularity ? { popularity } : {}),
    facts: facts?.valid ? boardFacts(facts, lastMoveChanges(chess, input)) : undefined,
    threats: threatRows(chess, threats),
    engine: chess && engineLines?.length
      ? engineLines.slice(0, 3).map((line) => ({
        san: line.pvSan,
        eval: formatScore(line, chess.turn()).replace("M", "#"),
      }))
      : undefined,
    lichess: lichessRows,
    xd: xdRows,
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
  if (pack.popularity && overBudget()) delete pack.popularity;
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
