"use client";

import { useState } from "react";
import type { CourseAdminMessage } from "@/src/i18n/course-admin-strings";
import { appendChapterPgn, emptyCourse, type ChapterPgnUpdate, type CourseDraft } from "./admin-draft";
import type { ChapterPgnWarning } from "./chapter-pgn";
import { duplicateLines, moveLinesToChapter, sortLines, type LineSort } from "./bulk-lines";
import { duplicateChapter, duplicateVariation, moveListItem, moveListItemTo } from "./draft";
import { purgeTrash, restoreTrashItem, trashChapter, trashLines } from "./trash";
import type { QualityChange } from "./quality";
import type { CourseChapter, CourseVariation } from "./types";

/**
 * Owns the editable course draft and its chapter/line mutations. Errors are
 * reported through the caller's `setError` so the admin form keeps a single
 * error slot alongside the session state.
 */
export function useAdminDraft(setError: (message: CourseAdminMessage | null) => void, initialCourse?: CourseDraft) {
  const [draft, setDraft] = useState<CourseDraft>(() => initialCourse ?? emptyCourse());
  // SIG-1366: lines whose imported PGN skipped moves, surfaced above the chapters.
  const [importWarnings, setImportWarnings] = useState<ChapterPgnWarning[]>([]);

  function updateChapter(chapterId: string, patch: Partial<CourseChapter>) {
    setDraft({
      ...draft,
      chapters: draft.chapters.map((chapter) => (chapter.id === chapterId ? { ...chapter, ...patch } : chapter)),
    });
  }

  function updateVariation(chapterId: string, variationId: string, patch: Partial<CourseVariation>) {
    setDraft({
      ...draft,
      chapters: draft.chapters.map((chapter) =>
        chapter.id === chapterId
          ? {
              ...chapter,
              variations: chapter.variations.map((variation) =>
                variation.id === variationId ? { ...variation, ...patch } : variation,
              ),
            }
          : chapter,
      ),
    });
  }

  function applyQualityChanges(source: Pick<CourseDraft, "id" | "chapters" | "color">, changes: readonly QualityChange[]) {
    const byChapter = new Map<string, Map<string, string>>();
    for (const change of changes) {
      if (change.nextPgn === undefined) continue;
      const lines = byChapter.get(change.chapterId) ?? new Map<string, string>();
      lines.set(change.lineId, change.nextPgn);
      byChapter.set(change.chapterId, lines);
    }
    setDraft((current) => {
      if (current.id !== source.id || current.chapters !== source.chapters || current.color !== source.color || !byChapter.size) {
        return current;
      }
      return {
        ...current,
        chapters: current.chapters.map((chapter) => {
          const lines = byChapter.get(chapter.id);
          if (!lines) return chapter;
          return {
            ...chapter,
            variations: chapter.variations.map((line) => {
              const pgn = lines.get(line.id);
              return pgn === undefined ? line : { ...line, pgn };
            }),
          };
        }),
      };
    });
  }

  function moveChapter(index: number, direction: -1 | 1) {
    setDraft((current) => ({ ...current, chapters: moveListItem(current.chapters, index, direction) }));
  }

  function moveChapterTo(from: number, to: number) {
    setDraft((current) => ({ ...current, chapters: moveListItemTo(current.chapters, from, to) }));
  }

  function moveVariation(chapterId: string, index: number, direction: -1 | 1) {
    setDraft((current) => ({
      ...current,
      chapters: current.chapters.map((chapter) =>
        chapter.id === chapterId
          ? { ...chapter, variations: moveListItem(chapter.variations, index, direction) }
          : chapter,
      ),
    }));
  }

  function moveVariationTo(chapterId: string, from: number, to: number) {
    setDraft((current) => ({
      ...current,
      chapters: current.chapters.map((chapter) =>
        chapter.id === chapterId
          ? { ...chapter, variations: moveListItemTo(chapter.variations, from, to) }
          : chapter,
      ),
    }));
  }

  function duplicateChapterInDraft(chapterId: string) {
    setDraft((current) => ({ ...current, chapters: duplicateChapter(current.chapters, chapterId) }));
  }

  function duplicateVariationInChapter(chapterId: string, variationId: string) {
    setDraft((current) => ({
      ...current,
      chapters: current.chapters.map((chapter) =>
        chapter.id === chapterId ? duplicateVariation(chapter, variationId) : chapter,
      ),
    }));
  }

  /** SIG-1652: one action moves the chosen lines to another chapter, or to a new one. */
  function moveLines(fromChapterId: string, lineIds: readonly string[], target: { chapterId: string } | { newChapterTitle: string }) {
    setDraft((current) => ({
      ...current,
      chapters: moveLinesToChapter(
        current.chapters,
        fromChapterId,
        lineIds,
        "chapterId" in target ? target : { ...target, newChapterId: crypto.randomUUID() },
      ),
    }));
  }

  function duplicateLinesInChapter(chapterId: string, lineIds: readonly string[]) {
    setDraft((current) => ({
      ...current,
      chapters: current.chapters.map((chapter) =>
        chapter.id === chapterId ? duplicateLines(chapter, lineIds) : chapter,
      ),
    }));
  }

  function sortChapterLines(chapterId: string, by: LineSort) {
    setDraft((current) => ({
      ...current,
      chapters: current.chapters.map((chapter) =>
        chapter.id === chapterId ? { ...chapter, variations: sortLines(chapter.variations, by) } : chapter,
      ),
    }));
  }

  function deleteLines(chapterId: string, lineIds: readonly string[]) {
    setDraft((current) => {
      const next = trashLines(current.chapters, current.trash ?? [], chapterId, lineIds, new Date());
      return { ...current, ...next };
    });
  }

  function deleteChapter(chapterId: string) {
    setDraft((current) => {
      const next = trashChapter(current.chapters, current.trash ?? [], chapterId, new Date());
      return { ...current, ...next };
    });
  }

  function restoreFromTrash(id: string) {
    setDraft((current) => {
      const next = restoreTrashItem(current.chapters, current.trash ?? [], id);
      return { ...current, ...next };
    });
  }

  function purgeDraftTrash() {
    setDraft((current) => ({ ...current, trash: purgeTrash(current.trash ?? [], new Date()) }));
  }

  function clearImportWarnings() {
    setImportWarnings([]);
  }

  function addChapterPgn(chapterId: string, update: ChapterPgnUpdate) {
    setDraft((current) => ({
      ...current,
      chapters: appendChapterPgn(current.chapters, chapterId, update),
    }));
    setImportWarnings(update.warnings);
    setError(null);
  }

  return {
    draft,
    setDraft,
    updateChapter,
    updateVariation,
    applyQualityChanges,
    moveChapter,
    moveChapterTo,
    moveVariation,
    moveVariationTo,
    duplicateChapter: duplicateChapterInDraft,
    duplicateVariation: duplicateVariationInChapter,
    moveLines,
    duplicateLines: duplicateLinesInChapter,
    sortChapterLines,
    deleteLines,
    deleteChapter,
    restoreFromTrash,
    purgeDraftTrash,
    importWarnings,
    clearImportWarnings,
    addChapterPgn,
  };
}
