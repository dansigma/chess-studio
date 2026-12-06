"use client";

import { useMemo } from "react";
import type { CourseColor } from "@/src/courses/types";
import { StudyBoard } from "@/src/courses/ui/StudyBoard";
import { tCourseAdmin } from "@/src/i18n/course-admin-strings";
import { formatInteger } from "@/src/i18n/format";
import type { SiteLocale } from "@/src/i18n/locale";
import {
  buildPackIdMap,
  findTreeNodeByPackId,
  type GeneratedChapterLine,
} from "@/src/lib/courses/ai-chapter/chapter-lines";
import { formatMoveLabel } from "@/src/lib/courses/ai-chapter/chapter-pack";
import type { ChapterValidationReport } from "@/src/lib/courses/ai-chapter/comments-checker";
import type { ChapterTree, ChapterTreeNode } from "@/src/lib/courses/ai-chapter/types";
import { Button } from "@/src/studio/ui/Button";

type FlatTreeRow = {
  packId: string;
  node: ChapterTreeNode;
  depth: number;
  label: string;
};

function flattenForDisplay(tree: ChapterTree, packIds: ReadonlyMap<string, string>, rootLabel: string): FlatTreeRow[] {
  const rows: FlatTreeRow[] = [];
  function walk(node: ChapterTreeNode, parentFen: string | null, depth: number) {
    const packId = packIds.get(node.id) ?? "root";
    const label =
      node.move && parentFen
        ? formatMoveLabel(parentFen, node.move.san).label
        : rootLabel;
    rows.push({ packId, node, depth, label });
    for (const child of node.children) {
      walk(child, node.fen, depth + 1);
    }
  }
  walk(tree.root, null, 0);
  return rows;
}

export function AiChapterPreview({
  tree,
  comments,
  validationReport,
  selectedPackId,
  onSelectPackId,
  onChangeComment,
  onDeleteComment,
  onDeleteBranch,
  chapterTitle,
  onChangeChapterTitle,
  lines,
  lineCap,
  orientation,
  locale,
  readOnly = false,
}: {
  tree: ChapterTree;
  comments: Readonly<Record<string, string>>;
  validationReport: ChapterValidationReport | null;
  selectedPackId: string;
  onSelectPackId: (packId: string) => void;
  onChangeComment: (packId: string, comment: string) => void;
  onDeleteComment: (packId: string) => void;
  onDeleteBranch: (packId: string) => void;
  /** True while the pipeline runs: comments and branches can't be edited. */
  readOnly?: boolean;
  chapterTitle: string;
  onChangeChapterTitle: (title: string) => void;
  lines: readonly GeneratedChapterLine[];
  lineCap: number;
  orientation: CourseColor;
  locale: SiteLocale;
}) {
  const packIds = useMemo(() => buildPackIdMap(tree.root), [tree.root]);
  const rows = useMemo(
    () => flattenForDisplay(tree, packIds, tCourseAdmin(locale, "course.admin.ai.rootNode")),
    [tree, packIds, locale],
  );
  const selectedNode = useMemo(
    () => findTreeNodeByPackId(tree, selectedPackId) ?? tree.root,
    [tree, selectedPackId],
  );
  const activePackId = packIds.get(selectedNode.id) ?? "root";
  const selectedComment = comments[activePackId] ?? "";
  const selectedValidation = validationReport?.nodes[activePackId] ?? null;

  return (
    <section className="space-y-4 rounded-xl border border-studio-border bg-studio-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-title font-semibold text-studio-fg">
          {tCourseAdmin(locale, "course.admin.ai.previewSection")}
        </h2>
        {validationReport && (
          <p className="text-caption text-studio-muted">
            {tCourseAdmin(locale, "course.admin.ai.validationSummary", {
              passed: formatInteger(locale, validationReport.passed),
              regenerated: formatInteger(locale, validationReport.regenerated),
              flagged: formatInteger(locale, validationReport.flagged),
            })}
          </p>
        )}
      </div>

      <label className="block text-caption text-studio-muted">
        {tCourseAdmin(locale, "course.admin.ai.chapterTitle")}
        <input
          type="text"
          value={chapterTitle}
          maxLength={120}
          onChange={(event) => onChangeChapterTitle(event.target.value)}
          placeholder={tCourseAdmin(locale, "course.admin.ai.chapterTitlePlaceholder")}
          className="mt-1 w-full rounded-lg border border-studio-border bg-studio-chrome px-3 py-2 text-body text-studio-fg"
        />
      </label>

      <div className="grid gap-4 lg:grid-cols-[20rem_minmax(0,1fr)]">
        <div className="space-y-3">
          <div className="aspect-square w-full max-w-[20rem]">
            <StudyBoard
              id="ai-chapter-preview-board"
              fen={selectedNode.fen}
              orientation={orientation}
            />
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="ai-chapter-node-comment" className="text-caption font-medium text-studio-muted">
                {tCourseAdmin(locale, "course.admin.ai.commentLabel")}
              </label>
              <div className="flex gap-1.5">
                {selectedComment.trim().length > 0 && (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={readOnly}
                    onClick={() => onDeleteComment(activePackId)}
                  >
                    {tCourseAdmin(locale, "course.admin.ai.deleteComment")}
                  </Button>
                )}
                {activePackId !== "root" && (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={readOnly}
                    onClick={() => onDeleteBranch(activePackId)}
                  >
                    {tCourseAdmin(locale, "course.admin.ai.deleteBranch")}
                  </Button>
                )}
              </div>
            </div>
            <textarea
              id="ai-chapter-node-comment"
              rows={5}
              value={selectedComment}
              readOnly={readOnly}
              onChange={(event) => onChangeComment(activePackId, event.target.value)}
              placeholder={tCourseAdmin(locale, "course.admin.ai.commentPlaceholder")}
              className="w-full rounded-lg border border-studio-border bg-studio-chrome px-3 py-2 text-body text-studio-fg"
            />
            {selectedValidation?.needsReview && selectedValidation.errors.length > 0 && (
              <div role="alert" className="rounded-lg border border-studio-warning-border bg-studio-warning-bg p-2.5 text-caption text-studio-warning-fg">
                <p className="font-semibold">{tCourseAdmin(locale, "course.admin.ai.validationErrors")}</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-4">
                  {selectedValidation.errors.map((err, i) => (
                    <li key={i}>{err}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>

        <div className="min-w-0 space-y-4">
          <div className="space-y-2">
            <h3 className="text-body font-semibold text-studio-fg">
              {tCourseAdmin(locale, "course.admin.ai.treeHeading")}
            </h3>
            <ul className="max-h-96 space-y-1 overflow-auto rounded-lg border border-studio-border bg-studio-chrome p-2">
              {rows.map((row) => {
                const isSelected = row.packId === activePackId;
                const isTrap = row.node.role === "trap";
                const isFlagged = Boolean(validationReport?.nodes[row.packId]?.needsReview);
                const commentPreview = comments[row.packId]?.trim();
                return (
                  <li key={row.packId} style={{ paddingLeft: `${Math.min(row.depth, 10) * 14}px` }}>
                    <button
                      type="button"
                      onClick={() => onSelectPackId(row.packId)}
                      aria-current={isSelected ? "true" : undefined}
                      className={`flex w-full items-start gap-2 rounded px-2 py-1.5 text-left text-caption transition-colors ${
                        isSelected
                          ? "bg-studio-hover-strong text-studio-fg"
                          : isFlagged
                            ? "bg-studio-warning-bg/50 text-studio-fg hover:bg-studio-hover"
                            : "text-studio-fg hover:bg-studio-hover"
                      }`}
                    >
                      <span className="shrink-0 font-mono font-semibold">{row.label}</span>
                      {isTrap && (
                        <span className="shrink-0 rounded bg-studio-accent/20 px-1.5 py-0.5 text-[11px] font-semibold text-studio-accent-text">
                          {tCourseAdmin(locale, "course.admin.ai.badge.trap")}
                        </span>
                      )}
                      {isFlagged && (
                        <span className="shrink-0 rounded bg-studio-warning-bg px-1.5 py-0.5 text-[11px] font-semibold text-studio-warning-fg">
                          {tCourseAdmin(locale, "course.admin.ai.badge.flagged")}
                        </span>
                      )}
                      {commentPreview && (
                        <span className="min-w-0 truncate text-studio-muted">{commentPreview}</span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-body font-semibold text-studio-fg">
                {tCourseAdmin(locale, "course.admin.ai.linesHeading")}
              </h3>
              <span className="text-caption text-studio-muted">
                {tCourseAdmin(locale, lines.length === 1 ? "course.admin.ai.linesCount.one" : "course.admin.ai.linesCount.other", {
                  count: formatInteger(locale, lines.length),
                  cap: formatInteger(locale, lineCap),
                })}
              </span>
            </div>
            <ul className="max-h-56 space-y-1 overflow-auto rounded-lg border border-studio-border bg-studio-chrome p-2 text-caption">
              {lines.map((line, index) => (
                <li
                  key={line.id}
                  className="flex items-center justify-between gap-2 rounded px-2 py-1 text-studio-fg"
                >
                  <span className="min-w-0 truncate">
                    <span className="mr-1.5 text-studio-faint">{index + 1}.</span>
                    <span className="font-medium">{line.title}</span>
                  </span>
                  {line.isTrap && (
                    <span className="shrink-0 rounded bg-studio-accent/20 px-1.5 py-0.5 text-[11px] font-semibold text-studio-accent-text">
                      {tCourseAdmin(locale, "course.admin.ai.badge.trap")}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
}
