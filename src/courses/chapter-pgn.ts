import { mergeMarks, parseMarksFromComment } from "@/src/chess/marks";
import { exportPgn, importPgn } from "@/src/chess/pgn";
import { splitPgnGames } from "@/src/chess/pgn-games";
import { fenKey, flattenMainLine, moveNumberForPath, plyColor, type GameTree, type TreeNode } from "@/src/chess/tree";
import { isAcceptedAlternativeAt } from "./accepted-alternative";
import { lineStudentColor } from "./student-side";
import { linePgnWarnings, type LinePgnWarning } from "./line-check";
import type { CourseColor, CourseVariation } from "./types";

const GENERIC = new Set(["", "?", "white", "black", "unknown"]);

function meaningful(value: string | undefined): string | null {
  const text = value?.trim() ?? "";
  if (GENERIC.has(text.toLowerCase())) {
    return null;
  }
  return text;
}

/**
 * SIG-1719: line titles from PGN headers. `Chapter` stays first (our own
 * course export writes the line title there, see export-pgn.ts), then the
 * Lichess study export's `ChapterName` — the per-game chapter name, which is
 * this app's line. The study-level `StudyName` (also spelled `Study` by some
 * tools) names the whole file, so it is only a fallback, after the players
 * and before `Event`.
 */
export function variationTitleFromHeaders(headers: Record<string, string>, index: number): string {
  const named =
    meaningful(headers.Chapter) ??
    meaningful(headers.ChapterName) ??
    meaningful(headers.Variation) ??
    meaningful(headers.Line) ??
    meaningful(headers.Opening);
  if (named) {
    return named.slice(0, 120);
  }
  const white = meaningful(headers.White);
  const black = meaningful(headers.Black);
  if (white && black) {
    return `${white} vs ${black}`.slice(0, 120);
  }
  if (black) {
    return black.slice(0, 120);
  }
  if (white) {
    return white.slice(0, 120);
  }
  const study = meaningful(headers.StudyName) ?? meaningful(headers.Study);
  if (study) {
    return study.slice(0, 120);
  }
  const event = meaningful(headers.Event);
  if (event) {
    return event.slice(0, 120);
  }
  return `Line ${index + 1}`;
}

export type ChapterPgnOptions = {
  color: CourseColor;
  split: boolean;
  titleFormat: "moves" | "headers" | "comment";
  mainLast: boolean;
  allowDuplicates: boolean;
};

export type ChapterPgnWarning = { lineId: string; title: string; warning: LinePgnWarning };

type PreviewLine = Pick<CourseVariation, "id" | "title"> & { moves: number; toPgn: () => string };

type LineStep = { node: TreeNode; alternatives: TreeNode[]; diverges: boolean };

/** Ceiling on lines one import can generate, so a combinatorial tree cannot freeze the editor. */
export const MAX_IMPORT_LINES = 500;

function* trainingPaths(
  children: TreeNode[],
  fen: string,
  student: CourseColor,
  path: LineStep[] = [],
): Generator<LineStep[]> {
  if (children.length === 0) {
    yield [...path];
    return;
  }
  const studentTurn = isAcceptedAlternativeAt(fen, 1, student);
  const alternatives = studentTurn ? children.slice(1) : [];
  const choices = studentTurn ? children.slice(0, 1) : children;
  for (const [index, node] of choices.entries()) {
    path.push({ node, alternatives, diverges: index > 0 });
    yield* trainingPaths(node.children, node.fen, student, path);
    path.pop();
  }
}

function mainLineNode(node: TreeNode, children: TreeNode[], promoted: boolean): TreeNode {
  // Only a promoted sideline move needs its introduction moved; a move that
  // already sits on the main line keeps its comment before the move.
  if (!promoted || !node.commentBefore) return { ...node, children };
  // PGN readers attach a comment before a mid-line move to the preceding move.
  // Keep the promoted sideline's introduction on the move it describes.
  const before = parseMarksFromComment(node.commentBefore);
  return {
    ...node,
    children,
    commentBefore: undefined,
    comment: [before.text, node.comment].filter(Boolean).join(" ") || undefined,
    marks: mergeMarks(before.marks, node.marks),
  };
}

function titleFromMoves(tree: GameTree, moves: TreeNode[], branches: number[]): string {
  const start = branches[0] ?? 0;
  const indices = [start, start + 1, start + 2].filter((index) => index < moves.length);
  const notation = (index: number, numbered: boolean) => {
    const white = plyColor(tree.startFen, index + 1) === "w";
    const prefix = white || numbered ? `${moveNumberForPath(tree.startFen, index + 1)}${white ? "." : "..."}` : "";
    return `${prefix}${moves[index].san}`;
  };
  return [
    ...indices.map((index) => notation(index, index === start)),
    ...branches.filter((index) => index > start + 2).map((index) => notation(index, true)),
  ].join(" ");
}

function lineKey(tree: GameTree, moves: TreeNode[]): string {
  return `${fenKey(tree.startFen)}|${moves.map((move) => move.uci).join(" ")}`;
}

export function variationsFromChapterPgn(
  text: string,
  options: ChapterPgnOptions,
  existing: CourseVariation[] = [],
) {
  const seen = new Set<string>();
  if (!options.allowDuplicates) {
    for (const line of existing) {
      const { tree } = importPgn(line.pgn);
      seen.add(lineKey(tree, flattenMainLine(tree)));
    }
  }

  const lines: PreviewLine[] = [];
  const warnings: ChapterPgnWarning[] = [];
  const headersByGame: Record<string, string>[] = [];
  let duplicates = 0;
  let truncated = false;

  for (const pgn of splitPgnGames(text)) {
    // Past the ceiling, stop parsing too: a file with thousands of games
    // should not be imported in full only to be cut.
    if (truncated) break;
    const { tree, headers, warnings: problems } = importPgn(pgn);
    if (!tree.children.length) continue;
    headersByGame.push(headers);
    const warning = linePgnWarnings(problems)[0];
    const main = flattenMainLine(tree);
    const paths = options.split ? trainingPaths(tree.children, tree.startFen, lineStudentColor(options.color, tree)) : [undefined];
    const gameLines: PreviewLine[] = [];
    let mainLine: PreviewLine | undefined;

    for (const path of paths) {
      if (lines.length + gameLines.length + Number(!!mainLine) >= MAX_IMPORT_LINES) {
        truncated = true;
        break;
      }
      const moves = path?.map((step) => step.node) ?? main;
      if (!options.allowDuplicates) {
        const key = lineKey(tree, moves);
        if (seen.has(key)) {
          duplicates += 1;
          continue;
        }
        seen.add(key);
      }

      const branches = path?.flatMap((step, index) => step.diverges ? [index] : []) ?? [];
      const headerTitle = variationTitleFromHeaders(headers, lines.length + gameLines.length + Number(!!mainLine));
      let title = headerTitle;
      if (options.titleFormat === "moves") {
        title = titleFromMoves(tree, moves, branches);
      } else if (options.titleFormat === "comment") {
        title = tree.startComment?.trim()
          || moves.flatMap((move) => [move.commentBefore, move.comment]).find((comment) => comment?.trim())?.trim()
          || headerTitle;
      }

      const line = {
        id: crypto.randomUUID(),
        title: title.slice(0, 120),
        toPgn: path
          ? () => exportPgn({
              ...tree,
              children: path.reduceRight<TreeNode[]>((children, step, index) => [
                mainLineNode(step.node, children, step.diverges && index > 0),
                ...step.alternatives,
              ], []),
            }, { ...headers, Result: "*" }).trim()
          : () => pgn,
        moves: moves.length,
      };
      if (options.mainLast && branches.length === 0) {
        mainLine = line;
      } else {
        gameLines.push(line);
      }
      if (warning) warnings.push({ lineId: line.id, title: line.title, warning });
    }
    lines.push(...gameLines);
    if (mainLine) lines.push(mainLine);
  }

  const headerValues = (key: string) => headersByGame.flatMap((headers) => meaningful(headers[key]) ?? []);
  // SIG-1719: the suggested chapter title comes from the most specific
  // header every game shares. `ChapterName` shared by all games (a single
  // exported Lichess chapter) beats the study-level `StudyName`/`Study`,
  // which is what an exported whole study shares when its chapters differ;
  // `Chapter`/`Event` keep their existing places for our own exports. When
  // the study values differ only after a " / " separator (e.g. Study
  // "Alapin Cap.1 / Estudo 1: …" on every game), their shared first segment
  // names the chapter.
  const suggested = sharedHeader(headerValues("Chapter"), headersByGame.length)
    || sharedHeader(headerValues("ChapterName"), headersByGame.length)
    || sharedHeader(headerValues("StudyName"), headersByGame.length)
    || sharedHeader(headerValues("Study"), headersByGame.length)
    || sharedHeaderPrefix(headerValues("StudyName"), headersByGame.length)
    || sharedHeaderPrefix(headerValues("Study"), headersByGame.length)
    || sharedHeader(headerValues("Event"), headersByGame.length);
  return { lines, warnings, duplicates, suggested, truncated };
}

/**
 * A header names the chapter only when every game carries the same value: a
 * `Chapter` header on a single game names that line, not the whole file.
 */
function sharedHeader(values: string[], gameCount: number): string {
  const first = values[0];
  if (!first || values.length !== gameCount || !values.every((value) => value === first)) {
    return "";
  }
  return first.slice(0, 120);
}

/**
 * SIG-1719: the shared first segment of " / "-separated header values, for
 * study tags like "Alapin Cap.1 / Estudo 1: …" that repeat the chapter name
 * before the per-line suffix. "" unless every game carries the header,
 * every value has a separator with a non-empty first segment, and all
 * first segments are equal.
 */
function sharedHeaderPrefix(values: string[], gameCount: number): string {
  if (!values.length || values.length !== gameCount) {
    return "";
  }
  const segments = values.map((value) => {
    const separator = value.indexOf(" / ");
    return separator > 0 ? value.slice(0, separator).trim() : "";
  });
  const first = segments[0];
  if (!first || segments.some((segment) => segment !== first)) {
    return "";
  }
  return first.slice(0, 120);
}
