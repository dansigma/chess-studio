// SIG-1236: hands a puzzle to the Studio. Pure builders (PGN, title, Lichess
// link) plus one small function that writes the sessionStorage handoff the
// Studio shell already consumes for course lines (`writeCourseStudyImport` →
// `/studio` → `openListedGame({ openInNewBoard: true })`), so the puzzle always
// lands on a NEW board and never replaces an existing one.
import { Chess } from "chess.js";
import { shareBoardUrl, writeCourseStudyImport } from "@/src/chess/share-board";
import type { SiteLocale } from "@/src/i18n/locale";
import { tPuzzle } from "@/src/i18n/puzzle-strings";
import type { PuzzleMode } from "./types";

/** The slice of a compiled puzzle the handoff needs. */
export type StudioPuzzle = {
  id: string;
  fen: string;
  sans: string[];
  // SIG-1759: the compiled intro, when the source puzzle carried one. A
  // `CompiledPuzzle` satisfies this structurally (lastMove is the compiled
  // object); a raw `Puzzle` (UCI string) works too.
  initialFen?: string | null;
  lastMove?: string | { uci: string } | null;
};

export type PuzzleStudioImport = {
  title: string;
  pgn: string;
  atFen: string;
  kind: "puzzle";
  // SIG-1247: the side to move at the puzzle position, i.e. the side the user plays.
  orientation: "white" | "black";
};

// Lichess puzzle ids are 5 alphanumeric characters (e.g. "00sHx"). The local
// starter catalog ("queen-corridor"…) and mistake exercises ("mx-h-…") use
// longer, hyphenated ids, so they never match and get no link.
const LICHESS_PUZZLE_ID = /^[A-Za-z0-9]{5}$/;

/**
 * Link to the puzzle on Lichess, or null when the id is not a Lichess puzzle id.
 * `public.puzzles` stores the Lichess PuzzleId as `id` but not the GameUrl; the
 * training page for that id links to the source game, so no extra column is
 * needed.
 */
export function lichessPuzzleUrl(id: string): string | null {
  return LICHESS_PUZZLE_ID.test(id) ? `https://lichess.org/training/${id}` : null;
}

function positionIdentity(fen: string): string {
  return fen.split(" ").slice(0, 4).join(" ");
}

/**
 * SIG-1759: the opponent move that precedes the solver position, when the
 * puzzle carries a valid intro. Validated exactly like `compilePuzzle`
 * (legal UCI from `initialFen` landing on `fen`, clocks ignored); anything
 * else — missing, half a pair, illegal, off-target — yields no intro and
 * the PGN starts at `fen` as before.
 */
function validIntro(puzzle: StudioPuzzle): { san: string; fen: string } | null {
  const uci = typeof puzzle.lastMove === "string" ? puzzle.lastMove : puzzle.lastMove?.uci;
  if (!puzzle.initialFen || !uci) {
    return null;
  }
  try {
    const chess = new Chess(puzzle.initialFen);
    const startFen = chess.fen();
    const move = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    if (!move || positionIdentity(chess.fen()) !== positionIdentity(new Chess(puzzle.fen).fen())) {
      return null;
    }
    return { san: move.san, fen: startFen };
  } catch {
    return null;
  }
}

/**
 * PGN for the position the solver had to solve: `[SetUp "1"]`/`[FEN]` headers
 * from the stored FEN (the solver-to-move position) followed by the full
 * solution line. Null when the line is not legal from the FEN.
 *
 * SIG-1759: when the puzzle carries a valid intro pair, the PGN instead
 * starts at `initialFen` and includes the opponent move as the first ply;
 * the Studio import still opens at the solver position (`atFen`).
 */
export function buildPuzzlePgn(puzzle: StudioPuzzle, title: string): string | null {
  try {
    const intro = validIntro(puzzle);
    const chess = new Chess(intro ? intro.fen : puzzle.fen);
    const startFen = chess.fen();
    const line = intro ? [intro.san, ...puzzle.sans] : puzzle.sans;
    const text: string[] = [];
    for (const [index, san] of line.entries()) {
      const [, turn, , , , fullmove] = chess.fen().split(" ");
      const move = chess.move(san);
      if (turn === "w") {
        text.push(`${fullmove}. ${move.san}`);
      } else {
        text.push(index === 0 ? `${fullmove}... ${move.san}` : move.san);
      }
    }
    // SIG-1247: a Lichess puzzle id gets its training URL as Site (the header
    // then shows "Lichess" with a link); other puzzles carry no Site, so the
    // header shows no source label rather than a wrong one.
    const lichessUrl = lichessPuzzleUrl(puzzle.id);
    const headers = [
      ["Event", title],
      ...(lichessUrl ? [["Site", lichessUrl]] : []),
      ["Result", "*"],
      ["SetUp", "1"],
      ["FEN", startFen],
    ];
    return `${headers.map(([key, value]) => `[${key} "${value.replace(/(["\\])/g, "\\$1")}"]`).join("\n")}\n\n${text.join(" ")} *`;
  } catch {
    return null;
  }
}

/**
 * Studio import payload for a puzzle. Mistake exercises keep only the position
 * and the engine's solution line (no source game id, PGN or ply — see
 * `MistakeExercise`), so they open as the same position-plus-line board.
 */
export function buildPuzzleStudioImport(
  puzzle: StudioPuzzle,
  mode: PuzzleMode,
  locale: SiteLocale,
): PuzzleStudioImport | null {
  const title =
    mode === "mistakes"
      ? tPuzzle(locale, "puzzle.studio.mistakeTitle")
      : tPuzzle(locale, "puzzle.studio.boardTitle", { id: puzzle.id });
  const pgn = buildPuzzlePgn(puzzle, title);
  if (!pgn) {
    return null;
  }
  const start = new Chess(puzzle.fen);
  return {
    title,
    pgn,
    atFen: start.fen(),
    kind: "puzzle",
    orientation: start.turn() === "b" ? "black" : "white",
  };
}

/**
 * Write the handoff and navigate. Falls back to the shared-position URL (the
 * bare FEN, no line) when storage is unavailable.
 */
export function openPuzzleInStudio(
  puzzle: StudioPuzzle,
  mode: PuzzleMode,
  locale: SiteLocale,
  push: (href: string) => void,
  origin: string,
): void {
  const payload = buildPuzzleStudioImport(puzzle, mode, locale);
  if (payload && writeCourseStudyImport(payload)) {
    push("/studio");
    return;
  }
  push(shareBoardUrl(origin, puzzle.fen));
}
