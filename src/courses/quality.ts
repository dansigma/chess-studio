import { marksAreEmpty, stripMarkTokens, type BoardMarks, type MarkColor } from "@/src/chess/marks";
import { sideFromFen } from "@/src/chess/move-notation";
import { exportPgn, openablePgn, type ImportedGame } from "@/src/chess/pgn";
import { pgnGameChunks } from "@/src/chess/pgn-clean";
import { fenKey, flattenMainLine, type GameTree, type TreeNode } from "@/src/chess/tree";
import { resolveLineOpening } from "@/src/lib/line-opening";
import { courseSummaryText } from "./description";
import { hasThirdPartySite } from "./pgn-headers";
import { colorToSide, hasCustomStart, lineStudentColor } from "./student-side";
import type { CourseChapter, CourseColor, CourseVariation } from "./types";
import { isTrainable } from "./variation-types";

export type QualityAction =
  | { kind: "keys"; rule: "common" | "order"; overwrite: boolean }
  | { kind: "nags" }
  | { kind: "arrows" }
  | { kind: "recolor"; color: MarkColor }
  | { kind: "eco"; openings: Parameters<typeof resolveLineOpening>[1] };

export type QualityLine = {
  chapterId: string;
  lineId: string;
  label: string;
  pgn: string;
};

export type QualityChange = QualityLine & {
  nextPgn?: string;
  changes: number;
  details: string[];
  dubious?: string[];
  equivalentWithoutMain?: string[];
  skipped?: boolean;
};

export type ChecklistWarning = "noComments" | "noStudent" | "duplicate" | "missingEco" | "longLine" | "sidelineComments" | "duplicateLineTitle" | "thirdPartySite";

export const LONG_LINE_STUDENT_MOVES = 40;

type ParsedLine = QualityLine & { line: CourseVariation; game: ImportedGame | null };

export function parseQualityLines(chapters: readonly CourseChapter[]): ParsedLine[] {
  return chapters.flatMap((chapter, chapterIndex) => chapter.variations.map((line, lineIndex) => ({
    chapterId: chapter.id,
    lineId: line.id,
    label: [`${chapterIndex + 1}.${lineIndex + 1}`, chapter.title, line.title].filter(Boolean).join(" · "),
    pgn: line.pgn,
    line,
    game: openablePgn(line.pgn),
  })));
}

export function mainPositions(tree: GameTree) {
  let parent: TreeNode | undefined;
  return flattenMainLine(tree).map((move) => {
    const position = { parent, move, fen: parent?.fen ?? tree.startFen, siblings: parent?.children ?? tree.children };
    parent = move;
    return position;
  });
}

/** `color` is the line's student color (see `lineStudentColor`). */
export function studentTurn(fen: string, color: CourseColor) {
  return sideFromFen(fen) === colorToSide(color);
}

export function canRewriteQualityLine(line: ParsedLine): line is ParsedLine & { game: ImportedGame } {
  return !!line.game?.tree.children.length && line.game.warnings.length === 0 &&
    pgnGameChunks(line.pgn, { keepClocks: true }).length === 1;
}

export function qualityChange(line: QualityLine, result: Partial<QualityChange> = {}): QualityChange {
  const { chapterId, lineId, label, pgn } = line;
  return { chapterId, lineId, label, pgn, changes: 0, details: [], ...result };
}

export function finishQualityChange(line: ParsedLine & { game: ImportedGame }, result: QualityChange): QualityChange {
  if (!result.changes) return result;
  const nextPgn = exportPgn(line.game.tree, line.game.headers);
  if (nextPgn.trim().length > 20_000) return qualityChange(line, { skipped: true });
  return { ...result, nextPgn };
}

function* allMoves(nodes: readonly TreeNode[]): Generator<TreeNode> {
  for (const node of nodes) {
    yield node;
    yield* allMoves(node.children);
  }
}

function nodeCommentHasWords(node: TreeNode): boolean {
  const text = `${node.commentBefore ?? ""} ${node.comment ?? ""}`;
  return /[\p{L}\p{N}]/u.test(stripMarkTokens(text));
}

/**
 * SIG-1718: whether any sideline (non-main-line node) carries author words.
 * Since the sideline display fix those comments are shown as reading
 * material in Learn/Review/static text, but they are never trained — the
 * checklist warns so the author can split the sideline into its own
 * trainable line when training is intended.
 */
export function hasSidelineCommentary(tree: GameTree): boolean {
  const mainline = new Set<TreeNode>(flattenMainLine(tree));
  const stack = [...tree.children];
  while (stack.length) {
    const node = stack.pop()!;
    if (!mainline.has(node) && nodeCommentHasWords(node)) {
      return true;
    }
    stack.push(...node.children);
  }
  return false;
}

function recolorMarks(marks: BoardMarks | undefined, color: MarkColor): number {
  let count = 0;
  for (const mark of [...(marks?.arrows ?? []), ...(marks?.squares ?? [])]) {
    if (mark.color !== color) {
      mark.color = color;
      count++;
    }
  }
  return count;
}

function applyNagRules(tree: GameTree, color: CourseColor, result: QualityChange) {
  const dubious = (node: TreeNode) => node.nags?.some((nag) => nag === 2 || nag === 4 || nag === 6);
  function visit(nodes: TreeNode[], fen: string, prefix: string[]) {
    const main = nodes[0];
    if (main && studentTurn(fen, color)) {
      for (const node of nodes) {
        if (dubious(node)) (result.dubious ??= []).push([...prefix, node.san].join(" "));
      }
      // A $144 move in an existing student-side sideline is already accepted.
      // Keep the entire branch when moving a $144 main move into that slot.
      if (main.nags?.includes(144)) {
        const replacement = nodes.findIndex((node) => !node.nags?.includes(144) && !dubious(node));
        const primary = nodes[replacement];
        if (primary) {
          nodes.splice(replacement, 1);
          nodes.unshift(primary);
          result.changes++;
          result.details.push([...prefix, `${main.san} → ${primary.san}`].join(" "));
        } else {
          (result.equivalentWithoutMain ??= []).push([...prefix, main.san].join(" "));
        }
      }
    }
    for (const node of nodes) {
      if (node.children.length) visit(node.children, node.fen, [...prefix, node.san]);
    }
  }
  visit(tree.children, tree.startFen, []);
}

export function previewQuality(chapters: readonly CourseChapter[], color: CourseColor, action: QualityAction): QualityChange[] {
  const lines = parseQualityLines(chapters);
  const positionCounts = new Map<string, number>();
  if (action.kind === "keys" && action.rule === "common") {
    for (const { game } of lines) {
      if (!game?.tree.children.length) continue;
      const keys = new Set([game.tree.startFen, ...flattenMainLine(game.tree).map((move) => move.fen)].map(fenKey));
      for (const key of keys) positionCounts.set(key, (positionCounts.get(key) ?? 0) + 1);
    }
  }
  const seen = new Set<string>();

  return lines.flatMap((line) => {
    if (!line.pgn.trim()) return [];
    if (!canRewriteQualityLine(line)) return [qualityChange(line, { skipped: true })];
    const { tree, headers } = line.game;
    const result = qualityChange(line);
    const positions = mainPositions(tree);
    const lineColor = lineStudentColor(color, tree);

    switch (action.kind) {
      case "keys":
        for (const { move, fen } of positions) {
          if (!studentTurn(fen, lineColor) || !move.from || !move.to) continue;
          const key = fenKey(fen);
          const isKey = action.rule === "common" ? (positionCounts.get(key) ?? 0) >= 2 : !seen.has(key);
          seen.add(key);
          if (isKey === !!move.keyMove || (!isKey && !action.overwrite)) continue;
          move.keyMove = isKey ? true : undefined;
          result.changes++;
          result.details.push(`${isKey ? "+" : "−"}${move.san}`);
        }
        break;
      case "nags":
        // TODO(SIG-1651): apply dubious NAGs when the trainer supports per-move
        // informational status. Line-level informational status hides valid moves.
        applyNagRules(tree, lineStudentColor(color, tree), result);
        break;
      case "arrows": {
        const hasMarks = !marksAreEmpty(tree.startMarks) || [...allMoves(tree.children)].some((node) => !marksAreEmpty(node.marks));
        if (!hasMarks) break;
        for (const { move, fen, parent } of positions) {
          if (!studentTurn(fen, lineColor) || !move.from || !move.to ||
              !marksAreEmpty(parent ? parent.marks : tree.startMarks) || !marksAreEmpty(move.marks)) continue;
          const marks: BoardMarks = { squares: [], arrows: [{ color: "G", from: move.from, to: move.to }] };
          // Board annotations belong to the position where the hint is shown.
          if (parent) parent.marks = marks;
          else tree.startMarks = marks;
          result.changes++;
          result.details.push(move.san);
        }
        break;
      }
      case "recolor":
        result.changes = recolorMarks(tree.startMarks, action.color);
        for (const node of allMoves(tree.children)) result.changes += recolorMarks(node.marks, action.color);
        break;
      case "eco": {
        const opening = resolveLineOpening([tree.startFen, ...positions.map(({ move }) => move.fen)], action.openings);
        if (opening && headers.ECO !== opening.eco) {
          result.changes++;
          result.details.push(headers.ECO ? `${headers.ECO} → ${opening.eco}` : opening.eco);
          headers.ECO = opening.eco;
        }
        break;
      }
    }
    if (!result.changes && !result.dubious && !result.equivalentWithoutMain) return [];
    return [finishQualityChange(line, result)];
  });
}

export function qualityChecklist(chapters: readonly CourseChapter[], color: CourseColor) {
  const lines = parseQualityLines(chapters).filter(({ line }) => line.title.trim() || line.pgn.trim());
  const sequences = new Map<string, number>();
  const entries = lines.map((line) => {
    const game = line.game;
    const positions = game ? mainPositions(game.tree) : [];
    const sequence = positions.length && game
      ? JSON.stringify([fenKey(game.tree.startFen), ...positions.map(({ move }) => move.uci)])
      : null;
    if (sequence) sequences.set(sequence, (sequences.get(sequence) ?? 0) + 1);
    return { line, game, sequence, positions };
  });
  // SIG-1719: sibling lines sharing a title (case/whitespace-insensitive,
  // empty titles ignored) read identically in chapter lists, lesson headers
  // and <title> tags. Scoped to the chapter: the same line title in another
  // chapter stays distinct via the chapter title (see lessonPageTitle).
  const titleCounts = new Map<string, number>();
  for (const { line } of entries) {
    const normalized = normalizeQualityCompare(line.line.title);
    if (!normalized) continue;
    const key = `${line.chapterId}\u0000${normalized}`;
    titleCounts.set(key, (titleCounts.get(key) ?? 0) + 1);
  }
  return entries.flatMap(({ line, game, sequence, positions }) => {
    const warnings: ChecklistWarning[] = [];
    const studentMoves = positions.filter(({ fen, move }) => studentTurn(fen, game ? lineStudentColor(color, game.tree) : color) && move.from && move.to).length;
    if (!game?.tree.startComment?.trim() &&
        !(game && [...allMoves(game.tree.children)].some((node) => node.comment?.trim() || node.commentBefore?.trim()))) {
      warnings.push("noComments");
    }
    if (!studentMoves) warnings.push("noStudent");
    if (sequence && (sequences.get(sequence) ?? 0) > 1) warnings.push("duplicate");
    const normalizedTitle = normalizeQualityCompare(line.line.title);
    if (normalizedTitle && (titleCounts.get(`${line.chapterId}\u0000${normalizedTitle}`) ?? 0) > 1) {
      warnings.push("duplicateLineTitle");
    }
    if (!(game && hasCustomStart(game.tree.startFen)) && !/^[A-E][0-9]{2}$/.test(game?.headers.ECO?.trim() ?? "")) warnings.push("missingEco");
    if (studentMoves > LONG_LINE_STUDENT_MOVES) warnings.push("longLine");
    // SIG-1718: shown as reading, not trained (trainable lines only;
    // informational lines are reading material by definition).
    if (game && isTrainable(line.line) && hasSidelineCommentary(game.tree)) {
      warnings.push("sidelineComments");
    }
    // SIG-1717: a leading [Site "..."] naming a third party is stripped on
    // publish; warn authors while the source header is still in their PGN.
    if (hasThirdPartySite(line.pgn)) warnings.push("thirdPartySite");
    return warnings.length ? [{ chapterId: line.chapterId, lineId: line.lineId, label: line.label, warnings }] : [];
  });
}

export type BlockingChecklistWarning = Extract<ChecklistWarning, "noStudent" | "duplicate">;

export type BlockingQualityIssue = {
  chapterId: string;
  lineId: string;
  label: string;
  warnings: BlockingChecklistWarning[];
};

/**
 * SIG-1686: the checklist entries that block submit/publish — a line with no
 * student move on the main line, or one that exactly repeats another line.
 * Reuses `qualityChecklist` detection; the other warnings stay warnings.
 * Informational lines are reading material (normalizeChapters lets them have
 * no moves at all), so their `noStudent` never blocks; a duplicate does.
 */
export function blockingQualityIssues(
  chapters: readonly CourseChapter[],
  color: CourseColor,
): BlockingQualityIssue[] {
  return blockingFromChecklist(chapters, qualityChecklist(chapters, color));
}

/** The blocking subset of an already computed `qualityChecklist` result. */
export function blockingFromChecklist(
  chapters: readonly CourseChapter[],
  checklist: ReturnType<typeof qualityChecklist>,
): BlockingQualityIssue[] {
  const informationalLineIds = new Set(
    chapters.flatMap((chapter) =>
      chapter.variations.filter((line) => !isTrainable(line)).map((line) => line.id)),
  );
  return checklist.flatMap((entry) => {
    const warnings = entry.warnings.filter(
      (warning): warning is BlockingChecklistWarning =>
        warning === "duplicate" ||
        (warning === "noStudent" && !informationalLineIds.has(entry.lineId)),
    );
    return warnings.length ? [{ ...entry, warnings }] : [];
  });
}

export type CourseQualityWarning =
  | { kind: "duplicateChapterTitle"; title: string }
  | { kind: "descriptionEqualsTitle" };

/** Case/whitespace-insensitive comparison form, shared with course-metadata (SIG-1719). */
export function normalizeQualityCompare(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * SIG-1686: non-blocking course-level checklist warnings. Duplicate chapter
 * titles compare case/whitespace-insensitively (empty titles ignored, one
 * warning per duplicated title); the description compares as plain text
 * (`courseSummaryText` strips its HTML) against the title.
 */
export function courseQualityWarnings(course: {
  title: string;
  summary?: string;
  chapters: readonly CourseChapter[];
}): CourseQualityWarning[] {
  const warnings: CourseQualityWarning[] = [];
  const seenTitles = new Map<string, string>();
  const warnedTitles = new Set<string>();
  for (const chapter of course.chapters) {
    const normalized = normalizeQualityCompare(chapter.title);
    if (!normalized) continue;
    const firstTitle = seenTitles.get(normalized);
    if (firstTitle === undefined) {
      seenTitles.set(normalized, chapter.title.trim().replace(/\s+/g, " "));
    } else if (!warnedTitles.has(normalized)) {
      warnedTitles.add(normalized);
      warnings.push({ kind: "duplicateChapterTitle", title: firstTitle });
    }
  }
  const description = normalizeQualityCompare(
    courseSummaryText(course.summary ?? ""),
  );
  const title = normalizeQualityCompare(course.title);
  if (description && title && description === title) {
    warnings.push({ kind: "descriptionEqualsTitle" });
  }
  return warnings;
}
