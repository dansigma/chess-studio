// SIG-1673 (epic SIG-1666, step 7/7): builds the "Exportar relatório" JSON
// payload of the AI chapter generator. One self-contained document with the
// chapter context, every generated root-to-leaf line (SAN moves with stable
// pack node ids, comments and roles), the trap list, the thresholds that were
// actually used, and the run metrics — everything the offline comparison in
// `scripts/course-chapter/leningrad-compare.mjs` needs. Pure and testable.

import type { CourseColor, CourseLanguage, CourseLevel } from "@/src/courses/types";
import { buildPackIdMap, type ChapterBudgetPreset } from "./chapter-lines";
import { formatMoveLabel } from "./chapter-pack";
import type { ChapterValidationReport } from "./comments-checker";
import type { ChapterRunMetrics } from "./run-metrics";
import type { ChapterProfile, ChapterTree, ChapterTreeNode } from "./types";

export const CHAPTER_REPORT_EXPORT_KIND = "ai-chapter-report-export";
export const CHAPTER_REPORT_EXPORT_VERSION = 1 as const;

/** Export role of a move: trunk main line, an opponent deviation, a trap blunder, or a refutation step. */
export type ChapterReportExportRole = "main" | "deviation" | "trap" | "refutation";

export type ChapterReportExportMove = {
  /** Stable pack node id ("root" or UCI path) — the id comments are keyed by. */
  nodeId: string;
  treeNodeId: string;
  san: string | null;
  uci: string | null;
  /** Move with number, e.g. "5.Bg5" / "5...Ne4"; null at the root. */
  label: string | null;
  role: ChapterReportExportRole;
  by: "our" | "opponent" | null;
  fen: string;
  /** `bookKey(fen)` hex — the transposition identity of this position. */
  key: string;
  games: number;
  share: number;
  comment: string | null;
};

export type ChapterReportExportLine = {
  id: string;
  isMain: boolean;
  isTrap: boolean;
  movesCount: number;
  moves: ChapterReportExportMove[];
};

export type ChapterReportExportTrap = {
  nodeId: string;
  treeNodeId: string;
  /** Trap move with number, e.g. "7.Ne5?" is composed by labels like "7.Ne5". */
  label: string;
  san: string;
  uci: string;
  /** Maia probability of this move at the audience's Elo, 0..1. */
  maiaProb: number;
  /** Same probability as an integer percentage, rounded like the chapter pack does. */
  maiaProbPct: number;
  /** Expected-score loss of the opponent, 0..1. */
  expectedScoreLoss: number;
  lossPct: number;
  evalSource: "wdl" | "cp_fallback";
  popular: boolean;
  refutationMove: { san: string; uci: string; label: string };
  games: number;
  share: number;
  relevance: number;
};

export type ChapterReportExportThresholds = {
  /** Minimum share of the parent position's games for an opponent move to enter the tree. */
  minOpponentShare: number;
  /** Positions with fewer Base XD games than this are out of theory. */
  minGames: number;
  /** Games a move needs for its database result to count as its practical score. */
  minPracticalGames: number;
  /** Minimum Maia probability for an opponent move to qualify as a trap (0..1). */
  minMaiaProb: number;
  /** Minimum expected-score loss for a trap (0..1). */
  minExpectedScoreLoss: number;
  trapMaxPerChapter: number;
  trapMaxPerPosition: number;
  maxRefutationPlies: number;
  /** Centipawn concession of the chapter profile for our own moves. */
  concessionCp: number;
  budget: {
    preset: string | null;
    maxDepth: number;
    maxNodes: number;
    maxLines: number | null;
  };
  packMaxBytes: number | null;
};

export type ChapterReportExport = {
  kind: typeof CHAPTER_REPORT_EXPORT_KIND;
  version: typeof CHAPTER_REPORT_EXPORT_VERSION;
  exportedAt: string;
  chapter: { title: string };
  context: {
    rootLine: string;
    rootMoves: string[];
    startFen: string;
    side: CourseColor;
    level: CourseLevel;
    eloLabel: string;
    maiaElo: number;
    profile: ChapterProfile;
    language: CourseLanguage;
    courseId: string | null;
    courseTitle: string | null;
    chapterTitle: string;
  };
  thresholds: ChapterReportExportThresholds;
  stats: ChapterTree["stats"] & { rootGames: number; lines: number };
  traps: ChapterReportExportTrap[];
  lines: ChapterReportExportLine[];
  validation: { passed: number; regenerated: number; flagged: number; stillFailing: number; total: number } | null;
  metrics: ChapterRunMetrics | null;
};

export type BuildChapterReportExportInput = {
  tree: ChapterTree;
  comments: Readonly<Record<string, string>>;
  courseId?: string | null;
  courseTitle?: string | null;
  language: CourseLanguage;
  chapterTitle?: string;
  budgetPreset?: ChapterBudgetPreset | null;
  packMaxBytes?: number | null;
  metrics?: ChapterRunMetrics | null;
  validationReport?: ChapterValidationReport | null;
  exportedAt?: string;
};

/** Most-played main opponent reply of `parent` (the trunk continuation); mirrors chapter-pack roles. */
function primaryOpponentChild(parent: ChapterTreeNode): ChapterTreeNode | null {
  let primary: ChapterTreeNode | null = null;
  for (const child of parent.children) {
    if (child.role !== "main" || child.move?.by !== "opponent") continue;
    if (!primary || child.games > primary.games) primary = child;
  }
  return primary;
}

function exportRole(parent: ChapterTreeNode | null, node: ChapterTreeNode): ChapterReportExportRole {
  if (node.role === "trap") return "trap";
  if (node.role === "refutation") return "refutation";
  if (parent && node.move?.by === "opponent") {
    return primaryOpponentChild(parent) === node ? "main" : "deviation";
  }
  return "main";
}

export function buildChapterReportExport(input: BuildChapterReportExportInput): ChapterReportExport {
  const { tree, comments } = input;
  const packIds = buildPackIdMap(tree.root);
  const chapterTitle = (input.chapterTitle?.trim() || tree.rootLine.trim() || "Chapter").slice(0, 120);

  const lines: ChapterReportExportLine[] = [];
  const path: ChapterReportExportMove[] = [];

  function toMove(parent: ChapterTreeNode | null, node: ChapterTreeNode): ChapterReportExportMove {
    const nodeId = packIds.get(node.id) ?? node.id;
    return {
      nodeId,
      treeNodeId: node.id,
      san: node.move?.san ?? null,
      uci: node.move?.uci ?? null,
      label: parent && node.move ? formatMoveLabel(parent.fen, node.move.san).label : null,
      role: exportRole(parent, node),
      by: node.move?.by ?? null,
      fen: node.fen,
      key: node.key,
      games: node.games,
      share: node.share,
      comment: comments[nodeId]?.trim() ? comments[nodeId] : null,
    };
  }

  function walk(node: ChapterTreeNode, parent: ChapterTreeNode | null) {
    path.push(toMove(parent, node));
    if (node.children.length === 0) {
      const moves = [...path];
      lines.push({
        id: moves[moves.length - 1]?.nodeId ?? "root",
        isMain: moves.every((m) => m.role === "main"),
        isTrap: moves.some((m) => m.role === "trap"),
        movesCount: moves.filter((m) => m.san !== null).length,
        moves,
      });
    } else {
      for (const child of node.children) walk(child, node);
    }
    path.pop();
  }
  walk(tree.root, null);

  const traps: ChapterReportExportTrap[] = [];
  function collectTraps(node: ChapterTreeNode, parent: ChapterTreeNode | null) {
    if (node.role === "trap" && node.trap && node.move && parent) {
      traps.push({
        nodeId: packIds.get(node.id) ?? node.id,
        treeNodeId: node.id,
        label: formatMoveLabel(parent.fen, node.move.san).label,
        san: node.move.san,
        uci: node.move.uci,
        maiaProb: node.trap.maiaProb,
        maiaProbPct: Math.round(node.trap.maiaProb * 100),
        expectedScoreLoss: node.trap.expectedScoreLoss,
        lossPct: Math.round(node.trap.expectedScoreLoss * 100),
        evalSource: node.trap.evalSource,
        popular: node.trap.popular,
        refutationMove: {
          san: node.trap.refutationMove.san,
          uci: node.trap.refutationMove.uci,
          label: formatMoveLabel(node.fen, node.trap.refutationMove.san).label,
        },
        games: node.games,
        share: node.share,
        relevance: node.trap.relevance,
      });
    }
    for (const child of node.children) collectTraps(child, node);
  }
  collectTraps(tree.root, null);

  const report = input.validationReport;
  return {
    kind: CHAPTER_REPORT_EXPORT_KIND,
    version: CHAPTER_REPORT_EXPORT_VERSION,
    exportedAt: input.exportedAt ?? new Date().toISOString(),
    chapter: { title: chapterTitle },
    context: {
      rootLine: tree.rootLine,
      rootMoves: [...tree.rootMoves],
      startFen: tree.startFen,
      side: tree.side,
      level: tree.level,
      eloLabel: tree.eloLabel,
      maiaElo: tree.maiaElo,
      profile: tree.profile,
      language: input.language,
      courseId: input.courseId ?? null,
      courseTitle: input.courseTitle ?? null,
      chapterTitle,
    },
    thresholds: {
      minOpponentShare: tree.minOpponentShare,
      minGames: tree.minGames,
      minPracticalGames: tree.minPracticalGames,
      minMaiaProb: tree.traps.minMaiaProb,
      minExpectedScoreLoss: tree.traps.minExpectedScoreLoss,
      trapMaxPerChapter: tree.traps.maxPerChapter,
      trapMaxPerPosition: tree.traps.maxPerPosition,
      maxRefutationPlies: tree.traps.maxRefutationPlies,
      concessionCp: tree.concessionCp,
      budget: {
        preset: input.budgetPreset?.id ?? null,
        maxDepth: tree.budget.maxDepth,
        maxNodes: tree.budget.maxNodes,
        maxLines: input.budgetPreset?.maxLines ?? null,
      },
      packMaxBytes: input.packMaxBytes ?? null,
    },
    stats: { ...tree.stats, rootGames: tree.root.games, lines: lines.length },
    traps,
    lines,
    validation: report
      ? {
          passed: report.passed,
          regenerated: report.regenerated,
          flagged: report.flagged,
          stillFailing: report.flagged,
          total: report.total,
        }
      : null,
    metrics: input.metrics ?? null,
  };
}
