"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { ChevronDown, ChevronUp, Copy, GripVertical, Trash2 } from "lucide-react";
import { formatInteger } from "@/src/i18n/format";
import { tCourseAdmin } from "@/src/i18n/course-admin-strings";
import type { SiteLocale } from "@/src/i18n/locale";
import { usePreferencesStore } from "@/src/store/preferences-store";
import { IconButton, Button } from "@/src/studio/ui/Button";
import { ChapterPgnImport } from "./ChapterPgnImport";
import type { LineSort } from "./bulk-lines";
import type { ChapterPgnUpdate } from "./admin-draft";
import { MAX_CHAPTER_DESCRIPTION_LENGTH } from "./draft";
import { linePgnCheck, linePgnWarningText, type LinePgnWarning } from "./line-check";
import type { CourseChapter, CourseColor, CourseVariation } from "./types";
import type { CourseLineStudioEdit } from "./line-editor";
import { CourseLineEditor } from "./ui/CourseLineEditor";
import { ExercisePositionDialog } from "./ui/ExercisePositionDialog";
import { MediaLinkField } from "./ui/MediaLinkField";
import type { LocatedError } from "./validate-draft";

const CHAPTER_DRAG_TYPE = "application/x-chess-studio-chapter";
const LINE_DRAG_TYPE = "application/x-chess-studio-line";
const PGN_CHECK_DEBOUNCE_MS = 300;

function linesLabel(locale: SiteLocale, count: number): string {
  return count === 1
    ? tCourseAdmin(locale, "course.admin.chapter.lines.one")
    : tCourseAdmin(locale, "course.admin.chapter.lines.other", { count: formatInteger(locale, count) });
}

function movesLabel(locale: SiteLocale, count: number): string {
  return count === 1
    ? tCourseAdmin(locale, "course.admin.line.moves.one")
    : tCourseAdmin(locale, "course.admin.line.moves.other", { count: formatInteger(locale, count) });
}

function startDrag(dataTransfer: DataTransfer, type: string, index: number): void {
  dataTransfer.setData(type, String(index));
  dataTransfer.effectAllowed = "move";
}

function hasDragType(dataTransfer: DataTransfer, type: string): boolean {
  return Array.from(dataTransfer.types).includes(type);
}

function dragIndex(dataTransfer: DataTransfer, type: string): number | null {
  const raw = dataTransfer.getData(type);
  if (!raw) {
    return null;
  }
  const index = Number.parseInt(raw, 10);
  return Number.isInteger(index) ? index : null;
}

/** SIG-1366: ↑/↓ on the focused handle reorders one step, reusing the same move callback as the buttons. */
function reorderWithArrow(
  event: KeyboardEvent<HTMLButtonElement>,
  index: number,
  onMove: (index: number, direction: -1 | 1) => void,
): void {
  if (event.key !== "ArrowUp" && event.key !== "ArrowDown") {
    return;
  }
  event.preventDefault();
  onMove(index, event.key === "ArrowUp" ? -1 : 1);
}

/** SIG-1652: bulk actions on the chosen lines of one chapter. */
export type ChapterBulk = {
  /** The other chapters a line can move to. */
  targets: readonly { id: string; title: string }[];
  onMoveLines: (ids: string[], target: { chapterId: string } | { newChapterTitle: string }) => void;
  onDuplicateLines: (ids: string[]) => void;
  onDeleteLines: (ids: string[]) => void;
  onSort: (by: LineSort) => void;
  onExport: () => void;
};

const NEW_CHAPTER = "__new__";

function BulkToolbar({
  bulk,
  locale,
  lines,
  selected,
  onSelectAll,
  onDone,
}: {
  bulk: ChapterBulk;
  locale: SiteLocale;
  lines: readonly CourseVariation[];
  selected: string[];
  onSelectAll: (checked: boolean) => void;
  onDone: () => void;
}) {
  const [target, setTarget] = useState("");
  const count = selected.length;
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-studio-border bg-studio-chrome px-3 py-2 text-caption text-studio-fg">
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={count > 0 && count === lines.length}
          onChange={(event) => onSelectAll(event.target.checked)}
        />
        {tCourseAdmin(locale, "course.admin.bulk.selectAll")}
      </label>
      {count > 0 ? (
        <>
          <span role="status" className="text-studio-muted">
            {tCourseAdmin(locale, "course.admin.bulk.selected", { count: formatInteger(locale, count) })}
          </span>
          <select
            aria-label={tCourseAdmin(locale, "course.admin.bulk.moveTo")}
            value={target}
            onChange={(event) => setTarget(event.target.value)}
            className="rounded-lg border border-studio-border bg-studio-bg px-2 py-1"
          >
            <option value="">{tCourseAdmin(locale, "course.admin.bulk.moveTo")}</option>
            {bulk.targets.map((item) => (
              <option key={item.id} value={item.id}>
                {item.title.trim() || tCourseAdmin(locale, "course.admin.chapter.titlePlaceholder")}
              </option>
            ))}
            <option value={NEW_CHAPTER}>{tCourseAdmin(locale, "course.admin.bulk.moveNew")}</option>
          </select>
          <Button
            size="sm"
            disabled={!target}
            onClick={() => {
              bulk.onMoveLines(
                selected,
                target === NEW_CHAPTER
                  ? { newChapterTitle: tCourseAdmin(locale, "course.admin.bulk.newChapterTitle") }
                  : { chapterId: target },
              );
              setTarget("");
              onDone();
            }}
          >
            {tCourseAdmin(locale, "course.admin.bulk.moveButton")}
          </Button>
          <Button size="sm" onClick={() => { bulk.onDuplicateLines(selected); onDone(); }}>
            <Copy size={14} />
            {tCourseAdmin(locale, "course.admin.bulk.duplicate")}
          </Button>
          <Button size="sm" onClick={() => { bulk.onDeleteLines(selected); onDone(); }}>
            <Trash2 size={14} />
            {tCourseAdmin(locale, "course.admin.bulk.delete")}
          </Button>
        </>
      ) : null}
      <select
        aria-label={tCourseAdmin(locale, "course.admin.bulk.sort")}
        value=""
        onChange={(event) => event.target.value && bulk.onSort(event.target.value as LineSort)}
        className="ml-auto rounded-lg border border-studio-border bg-studio-bg px-2 py-1"
      >
        <option value="">{tCourseAdmin(locale, "course.admin.bulk.sort")}</option>
        <option value="name">{tCourseAdmin(locale, "course.admin.bulk.sort.name")}</option>
        <option value="length">{tCourseAdmin(locale, "course.admin.bulk.sort.length")}</option>
        <option value="firstMove">{tCourseAdmin(locale, "course.admin.bulk.sort.firstMove")}</option>
      </select>
      <Button size="sm" variant="ghost" onClick={bulk.onExport}>
        {tCourseAdmin(locale, "course.admin.bulk.exportChapter")}
      </Button>
    </div>
  );
}

function LineWarning({ locale, warning }: { locale: SiteLocale; warning?: LinePgnWarning }) {
  if (!warning) {
    return null;
  }
  return (
    <p role="alert" className="mt-1 text-caption text-studio-warning-fg">
      {linePgnWarningText(locale, warning)}
    </p>
  );
}

export function ChapterDraft({
  chapter,
  chapters,
  editingLine,
  onEditLine,
  onOpenStudio,
  index,
  total,
  error,
  onTitle,
  onDescription,
  onKind,
  onAddExercise,
  onVideo,
  onMove,
  onReorder,
  onDuplicate,
  onRemove,
  color,
  onImport,
  onAddLine,
  onVariationTitle,
  onVariationPgn,
  onVariationMetadata,
  onMoveVariation,
  onReorderVariation,
  onDuplicateVariation,
  onRemoveVariation,
  bulk,
}: {
  chapter: CourseChapter;
  bulk?: ChapterBulk;
  chapters: readonly CourseChapter[];
  editingLine: string | null;
  onEditLine: (id: string | null) => void;
  onOpenStudio?: (edit: CourseLineStudioEdit) => void;
  index: number;
  total: number;
  /** SIG-1365: the save-time error, shown on this chapter's video field when it points there. */
  error: LocatedError | null;
  onTitle: (title: string) => void;
  onDescription: (description: string) => void;
  /** SIG-1647: mark the chapter as a Test chapter (exercises), or back to a normal one. */
  onKind: (kind: CourseChapter["kind"]) => void;
  /** SIG-1647: a new exercise line from a set-up position (FEN). */
  onAddExercise: (fen: string) => void;
  onVideo: (videoUrl: string) => void;
  onMove: (direction: -1 | 1) => void;
  /** SIG-1366: drag-and-drop reorder, from source index to target index. */
  onReorder: (from: number, to: number) => void;
  onDuplicate: () => void;
  onRemove: () => void;
  color: CourseColor;
  onImport: (update: ChapterPgnUpdate) => void;
  onAddLine: () => void;
  onVariationTitle: (variationId: string, title: string) => void;
  onVariationPgn: (variationId: string, pgn: string) => void;
  onVariationMetadata: (variationId: string, patch: VariationMetadata) => void;
  onMoveVariation: (index: number, direction: -1 | 1) => void;
  onReorderVariation: (from: number, to: number) => void;
  onDuplicateVariation: (variationId: string) => void;
  onRemoveVariation: (variationId: string) => void;
}) {
  const locale = usePreferencesStore((state) => state.locale);
  const [collapsed, setCollapsed] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [settingUp, setSettingUp] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  // Lines that left the chapter (moved, deleted) drop out of the selection.
  const selected = chapter.variations.filter((line) => picked.has(line.id)).map((line) => line.id);
  const description = chapter.description ?? "";
  const title = chapter.title.trim();
  const alignTop = collapsed ? "" : "mt-5";
  return (
    <section
      className={`rounded-xl border bg-studio-bg p-4 ${dragOver ? "border-studio-accent" : "border-studio-border"}`}
      onDragOver={(event) => {
        if (!hasDragType(event.dataTransfer, CHAPTER_DRAG_TYPE)) {
          return;
        }
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(event) => {
        const from = dragIndex(event.dataTransfer, CHAPTER_DRAG_TYPE);
        setDragOver(false);
        if (from === null) {
          return;
        }
        event.preventDefault();
        onReorder(from, index);
      }}
    >
      <div className="flex flex-wrap items-start gap-2">
        <div className={`flex shrink-0 gap-0.5 ${alignTop}`}>
          <IconButton
            label={tCourseAdmin(locale, "course.admin.chapter.reorder")}
            shortcut="↑/↓"
            aria-keyshortcuts="ArrowUp ArrowDown"
            size="sm"
            draggable
            className="cursor-grab active:cursor-grabbing"
            onDragStart={(event) => startDrag(event.dataTransfer, CHAPTER_DRAG_TYPE, index)}
            onKeyDown={(event) => reorderWithArrow(event, index, (_, direction) => onMove(direction))}
          >
            <GripVertical size={14} />
          </IconButton>
          <IconButton
            label={tCourseAdmin(
              locale,
              collapsed ? "course.admin.chapter.expand" : "course.admin.chapter.collapse",
            )}
            size="sm"
            aria-expanded={!collapsed}
            onClick={() => setCollapsed((current) => !current)}
          >
            <ChevronDown size={14} className={collapsed ? "-rotate-90" : ""} />
          </IconButton>
        </div>
        <div className="min-w-0 flex-1">
          {collapsed ? (
            <div className="pt-1">
              <p
                className={`truncate text-body font-semibold ${
                  title ? "text-studio-fg" : "text-studio-faint"
                }`}
              >
                {title || tCourseAdmin(locale, "course.admin.chapter.titlePlaceholder")}
              </p>
              <p className="text-caption text-studio-muted">{linesLabel(locale, chapter.variations.length)}</p>
            </div>
          ) : (
            <label className="block text-caption text-studio-muted">
              {tCourseAdmin(locale, "course.admin.chapter.heading", { n: index + 1 })}
              <input
                value={chapter.title}
                onChange={(event) => onTitle(event.target.value)}
                placeholder={tCourseAdmin(locale, "course.admin.chapter.titlePlaceholder")}
                className="mt-1 w-full rounded-lg border border-studio-border bg-studio-chrome px-3 py-2 text-body text-studio-fg"
              />
            </label>
          )}
        </div>
        <div className={`flex shrink-0 flex-wrap items-center justify-end gap-1 ${collapsed ? "pt-1" : alignTop}`}>
          <IconButton
            label={tCourseAdmin(locale, "course.admin.chapter.moveUp")}
            size="sm"
            disabled={index === 0}
            onClick={() => onMove(-1)}
          >
            <ChevronUp size={14} />
          </IconButton>
          <IconButton
            label={tCourseAdmin(locale, "course.admin.chapter.moveDown")}
            size="sm"
            disabled={index === total - 1}
            onClick={() => onMove(1)}
          >
            <ChevronDown size={14} />
          </IconButton>
          <Button
            variant="ghost"
            size="sm"
            aria-label={tCourseAdmin(locale, "course.admin.chapter.duplicate")}
            onClick={onDuplicate}
          >
            <Copy size={14} />
            {tCourseAdmin(locale, "course.admin.duplicate")}
          </Button>
          <IconButton label={tCourseAdmin(locale, "course.admin.chapter.remove")} size="sm" onClick={onRemove}>
            <Trash2 size={14} />
          </IconButton>
        </div>
      </div>
      {collapsed ? null : (
        <>
          <div className="mt-3">
            <MediaLinkField
              kind="video"
              field={`chapterVideo:${chapter.id}`}
              label={tCourseAdmin(locale, "course.admin.field.chapterVideo")}
              value={chapter.videoUrl ?? ""}
              error={error}
              onChange={onVideo}
              onRemove={() => onVideo("")}
              placeholder={tCourseAdmin(locale, "course.admin.field.videoPlaceholder")}
            />
          </div>
          <div className="mt-3">
            <label className="flex items-center gap-2 text-body text-studio-fg">
              <input
                type="checkbox"
                checked={chapter.kind === "test"}
                onChange={(event) => onKind(event.target.checked ? "test" : undefined)}
              />
              {tCourseAdmin(locale, "course.admin.chapter.test")}
            </label>
            <p className="mt-1 text-caption text-studio-muted">
              {tCourseAdmin(locale, "course.admin.chapter.testHelp")}
            </p>
          </div>
          <div className="mt-3">
            <label className="block text-caption text-studio-muted">
              {tCourseAdmin(locale, "course.admin.chapter.description")}
              <textarea
                value={description}
                onChange={(event) => onDescription(event.target.value)}
                maxLength={MAX_CHAPTER_DESCRIPTION_LENGTH}
                rows={3}
                aria-describedby={`chapter-description-count-${chapter.id}`}
                className="mt-1 w-full rounded-lg border border-studio-border bg-studio-chrome px-3 py-2 text-body text-studio-fg"
              />
            </label>
            <p
              id={`chapter-description-count-${chapter.id}`}
              className="mt-1 text-right text-caption text-studio-faint"
            >
              {tCourseAdmin(locale, "course.admin.chapter.descriptionCounter", {
                count: formatInteger(locale, description.length),
                max: formatInteger(locale, MAX_CHAPTER_DESCRIPTION_LENGTH),
              })}
            </p>
          </div>
          {bulk && chapter.variations.length > 0 ? (
            <BulkToolbar
              bulk={bulk}
              locale={locale}
              lines={chapter.variations}
              selected={selected}
              onSelectAll={(checked) => setPicked(new Set(checked ? chapter.variations.map((line) => line.id) : []))}
              onDone={() => setPicked(new Set())}
            />
          ) : null}
          <div className="mt-3 space-y-3">
            {chapter.variations.map((variation, variationIndex) => (
              <LineDraft
                key={variation.id}
                variation={variation}
                chapters={chapters}
                color={color}
                selectable={bulk !== undefined}
                selected={picked.has(variation.id)}
                onSelect={(checked) =>
                  setPicked((current) => {
                    const next = new Set(current);
                    if (checked) next.add(variation.id);
                    else next.delete(variation.id);
                    return next;
                  })
                }
                editing={editingLine === variation.id}
                onOpenStudio={onOpenStudio}
                onEdit={() => onEditLine(editingLine === variation.id ? null : variation.id)}
                index={variationIndex}
                total={chapter.variations.length}
                locale={locale}
                onTitle={(lineTitle) => onVariationTitle(variation.id, lineTitle)}
                onPgn={(pgn) => onVariationPgn(variation.id, pgn)}
                onMetadata={(patch) => onVariationMetadata(variation.id, patch)}
                error={error}
                onMove={(lineIndex, direction) => onMoveVariation(lineIndex, direction)}
                onReorder={(from, to) => onReorderVariation(from, to)}
                onDuplicate={() => onDuplicateVariation(variation.id)}
                onRemove={() => onRemoveVariation(variation.id)}
              />
            ))}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button variant="ghost" onClick={onAddLine}>
              {tCourseAdmin(locale, "course.admin.line.add")}
            </Button>
            <Button variant="ghost" onClick={() => setSettingUp(true)}>
              {tCourseAdmin(locale, "course.admin.line.addExercise")}
            </Button>
            <ChapterPgnImport chapter={chapter} color={color} locale={locale} onImport={onImport} />
          </div>
          {settingUp ? (
            <ExercisePositionDialog
              locale={locale}
              onClose={() => setSettingUp(false)}
              onApply={(fen) => {
                setSettingUp(false);
                onAddExercise(fen);
              }}
            />
          ) : null}
        </>
      )}
    </section>
  );
}

type VariationMetadata = Pick<CourseVariation, "kind" | "priority" | "quickstart" | "videoUrl">;

function LineDraft({
  variation,
  chapters,
  color,
  editing,
  onEdit,
  onOpenStudio,
  index,
  total,
  locale,
  onTitle,
  onPgn,
  onMetadata,
  error,
  onMove,
  onReorder,
  onDuplicate,
  onRemove,
  selectable,
  selected,
  onSelect,
}: {
  variation: CourseVariation;
  chapters: readonly CourseChapter[];
  color: CourseColor;
  selectable: boolean;
  selected: boolean;
  onSelect: (checked: boolean) => void;
  editing: boolean;
  onEdit: () => void;
  onOpenStudio?: (edit: CourseLineStudioEdit) => void;
  index: number;
  total: number;
  locale: SiteLocale;
  onTitle: (title: string) => void;
  onPgn: (pgn: string) => void;
  onMetadata: (patch: VariationMetadata) => void;
  error: LocatedError | null;
  onMove: (index: number, direction: -1 | 1) => void;
  onReorder: (from: number, to: number) => void;
  onDuplicate: () => void;
  onRemove: () => void;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [check, setCheck] = useState(() => linePgnCheck(variation.pgn));
  const [dragOver, setDragOver] = useState(false);
  const checkedPgn = useRef(variation.pgn);

  // Editing the PGN refreshes the count and warnings after a short pause, so
  // typing stays responsive; blurring checks immediately.
  useEffect(() => {
    if (checkedPgn.current === variation.pgn) {
      return;
    }
    const timer = setTimeout(() => {
      checkedPgn.current = variation.pgn;
      setCheck(linePgnCheck(variation.pgn));
    }, PGN_CHECK_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [variation.pgn]);

  function recheck() {
    checkedPgn.current = variation.pgn;
    setCheck(linePgnCheck(variation.pgn));
  }

  const title = variation.title.trim();
  const firstWarning = check.warnings[0];
  return (
    <div
      className={`rounded-lg border bg-studio-chrome p-3 ${
        dragOver ? "border-studio-accent" : "border-transparent"
      }`}
      onDragOver={(event) => {
        if (!hasDragType(event.dataTransfer, LINE_DRAG_TYPE)) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = "move";
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(event) => {
        const from = dragIndex(event.dataTransfer, LINE_DRAG_TYPE);
        setDragOver(false);
        if (from === null) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        onReorder(from, index);
      }}
    >
      <div className="flex flex-wrap items-start gap-2">
        {selectable ? (
          <input
            type="checkbox"
            className="mt-3"
            aria-label={tCourseAdmin(locale, "course.admin.bulk.selectLine")}
            checked={selected}
            onChange={(event) => onSelect(event.target.checked)}
          />
        ) : null}
        <div className="flex shrink-0 gap-0.5">
          <IconButton
            label={tCourseAdmin(locale, "course.admin.line.reorder")}
            shortcut="↑/↓"
            aria-keyshortcuts="ArrowUp ArrowDown"
            size="sm"
            draggable
            className="cursor-grab active:cursor-grabbing"
            onDragStart={(event) => startDrag(event.dataTransfer, LINE_DRAG_TYPE, index)}
            onKeyDown={(event) => reorderWithArrow(event, index, onMove)}
          >
            <GripVertical size={14} />
          </IconButton>
          <IconButton
            label={tCourseAdmin(locale, collapsed ? "course.admin.line.expand" : "course.admin.line.collapse")}
            size="sm"
            aria-expanded={!collapsed}
            onClick={() => setCollapsed((current) => !current)}
          >
            <ChevronDown size={14} className={collapsed ? "-rotate-90" : ""} />
          </IconButton>
        </div>
        <div className="min-w-0 flex-1">
          {collapsed ? (
            <div className="pt-1">
              <p className={`truncate text-body ${title ? "text-studio-fg" : "text-studio-faint"}`}>
                {title || tCourseAdmin(locale, "course.admin.line.namePlaceholder")}
              </p>
              <p className="text-caption text-studio-muted">{movesLabel(locale, check.moves)}</p>
              <LineWarning locale={locale} warning={firstWarning} />
            </div>
          ) : (
            <input
              value={variation.title}
              onChange={(event) => onTitle(event.target.value)}
              placeholder={tCourseAdmin(locale, "course.admin.line.namePlaceholder")}
              className="w-full rounded-lg border border-studio-border bg-studio-bg px-3 py-2 text-body text-studio-fg"
            />
          )}
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
          <IconButton
            label={tCourseAdmin(locale, "course.admin.line.moveUp")}
            size="sm"
            disabled={index === 0}
            onClick={() => onMove(index, -1)}
          >
            <ChevronUp size={14} />
          </IconButton>
          <IconButton
            label={tCourseAdmin(locale, "course.admin.line.moveDown")}
            size="sm"
            disabled={index === total - 1}
            onClick={() => onMove(index, 1)}
          >
            <ChevronDown size={14} />
          </IconButton>
          <Button
            variant="ghost"
            size="sm"
            aria-label={tCourseAdmin(locale, "course.admin.line.duplicate")}
            onClick={onDuplicate}
          >
            <Copy size={14} />
            {tCourseAdmin(locale, "course.admin.duplicate")}
          </Button>
          <IconButton label={tCourseAdmin(locale, "course.admin.line.remove")} size="sm" onClick={onRemove}>
            <Trash2 size={14} />
          </IconButton>
        </div>
      </div>
      {collapsed ? null : (
        <>
          <div className="mt-2 flex flex-wrap items-center gap-3 text-caption text-studio-fg">
            <label className="flex items-center gap-2">
              {tCourseAdmin(locale, "course.admin.line.kind")}
              <select
                value={variation.kind ?? "trainable"}
                onChange={(event) => onMetadata(
                  event.target.value === "informational"
                    ? { kind: "informational", priority: false, quickstart: false }
                    : { kind: "trainable" },
                )}
                className="rounded-lg border border-studio-border bg-studio-bg px-2 py-1"
              >
                <option value="trainable">{tCourseAdmin(locale, "course.admin.line.trainable")}</option>
                <option value="informational">{tCourseAdmin(locale, "course.admin.line.informational")}</option>
              </select>
            </label>
            {(["priority", "quickstart"] as const).map((flag) => (
              <label key={flag} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={variation[flag] ?? false}
                  disabled={variation.kind === "informational"}
                  onChange={(event) => onMetadata({ [flag]: event.target.checked })}
                />
                {tCourseAdmin(locale, `course.admin.line.${flag}`)}
              </label>
            ))}
          </div>
          <div className="mt-3">
            <MediaLinkField
              kind="video"
              field={`lineVideo:${variation.id}`}
              label={tCourseAdmin(locale, "course.admin.field.lineVideo")}
              value={variation.videoUrl ?? ""}
              error={error}
              onChange={(videoUrl) => onMetadata({ videoUrl })}
              onRemove={() => onMetadata({ videoUrl: "" })}
              placeholder={tCourseAdmin(locale, "course.admin.field.videoPlaceholder")}
            />
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button size="sm" aria-expanded={editing && !advanced} onClick={() => {
              setAdvanced(false);
              if (!editing || !advanced) onEdit();
            }}>
              {tCourseAdmin(locale, "course.admin.editor.open")}
            </Button>
            <Button size="sm" aria-expanded={advanced} onClick={() => setAdvanced(!advanced)}>
              {tCourseAdmin(locale, "course.admin.editor.advanced")}
            </Button>
          </div>
          {advanced ? <textarea
            aria-label={tCourseAdmin(locale, "course.admin.editor.advanced")}
            value={variation.pgn}
            onChange={(event) => onPgn(event.target.value)}
            onBlur={recheck}
            rows={5}
            placeholder="{Opening comment} 1. e4 e5 {Why this move.}"
            className="mt-2 w-full rounded-lg border border-studio-border bg-studio-bg px-3 py-2 font-mono text-dense text-studio-fg"
          /> : editing ? (
            <CourseLineEditor line={variation} chapters={chapters} color={color} locale={locale} onPgn={onPgn} onOpenStudio={onOpenStudio} />
          ) : null}
          <p className="mt-1 text-caption text-studio-muted">{movesLabel(locale, check.moves)}</p>
          <LineWarning locale={locale} warning={firstWarning} />
        </>
      )}
    </div>
  );
}
