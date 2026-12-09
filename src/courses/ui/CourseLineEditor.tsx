"use client";

import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { importPgn, exportPgn, openablePgn } from "@/src/chess/pgn";
import { NAG_GLYPHS } from "@/src/chess/nags";
import { continuationsAt, getFenAt, getNodeAt, goEnd, pathsEqual, type Path } from "@/src/chess/tree";
import { tCourseAdmin } from "@/src/i18n/course-admin-strings";
import type { SiteLocale } from "@/src/i18n/locale";
import { emptyBoard } from "@/src/store/slices/board-helpers";
import { editBoard, pruneBoardHistories } from "@/src/store/slices/board-history";
import { useStudioStore } from "@/src/store/studio-store";
import { useHydrateLocalSettingsOnce } from "@/src/store/hooks";
import { BoardPanel } from "@/src/studio/BoardPanel";
import { ExplorerPanel } from "@/src/studio/ExplorerPanel";
import { NotationPanel } from "@/src/studio/NotationPanel";
import { VariationChoiceDialog } from "@/src/studio/VariationChoiceDialog";
import { Button } from "@/src/studio/ui/Button";
import { lineStudentColor } from "../student-side";
import { findPositionInCourse, isAcceptedAlternative, type CourseLineStudioEdit } from "../line-editor";
import type { CourseChapter, CourseColor, CourseVariation } from "../types";

type Props = {
  line: CourseVariation;
  chapters: readonly CourseChapter[];
  color: CourseColor;
  locale: SiteLocale;
  onPgn: (pgn: string) => void;
  onOpenStudio?: (edit: CourseLineStudioEdit) => void;
};

export function CourseLineEditor({ line, chapters, color, locale, onPgn, onOpenStudio }: Props) {
  useHydrateLocalSettingsOnce();
  const boardId = `course-line-${useId()}`;
  const board = useStudioStore((state) => state.boards.find((item) => item.id === boardId));
  const active = useStudioStore((state) => state.activeBoardId === boardId);
  const input = useRef({ pgn: line.pgn, title: line.title, color, onPgn });
  const syncedPgn = useRef(line.pgn);
  const applyingPgn = useRef(false);
  const [searchPath, setSearchPath] = useState<Path | null>(null);
  const [showExplorer, setShowExplorer] = useState(false);

  useLayoutEffect(() => {
    input.current = { pgn: line.pgn, title: line.title, color, onPgn };
  }, [line.pgn, line.title, color, onPgn]);

  useLayoutEffect(() => {
    const { pgn, title, color } = input.current;
    const { tree, headers } = importPgn(pgn);
    const previous = useStudioStore.getState().active().id;
    const session = {
      ...emptyBoard(title, boardId),
      tree,
      headers,
      path: goEnd(tree, []),
      orientation: lineStudentColor(color, tree),
      preview: true,
    };
    syncedPgn.current = pgn;
    useStudioStore.setState((state) => ({
      boards: [...state.boards, session],
      notationEditor: null,
    }));
    useStudioStore.getState().setActiveBoard(boardId);
    const unsubscribe = useStudioStore.subscribe((state, prior) => {
      if (applyingPgn.current) return;
      const current = state.boards.find((item) => item.id === boardId);
      const old = prior.boards.find((item) => item.id === boardId);
      if (!current || !old || (current.tree === old.tree && current.headers === old.headers)) return;
      const next = exportPgn(current.tree, current.headers);
      if (next === syncedPgn.current) return;
      syncedPgn.current = next;
      input.current.onPgn(next);
    });
    return () => {
      unsubscribe();
      const state = useStudioStore.getState();
      if (state.activeBoardId === boardId) {
        const fallback = state.boards.find((item) => item.id === previous) ??
          state.boards.find((item) => item.id !== boardId);
        if (fallback) state.setActiveBoard(fallback.id);
      }
      useStudioStore.setState((current) => {
        const boards = current.boards.filter((item) => item.id !== boardId);
        return { boards, boardHistories: pruneBoardHistories({ ...current, boards }), notationEditor: null };
      });
    };
  }, [boardId]);

  useLayoutEffect(() => {
    if (syncedPgn.current === line.pgn) return;
    const { tree, headers } = importPgn(line.pgn);
    syncedPgn.current = line.pgn;
    applyingPgn.current = true;
    useStudioStore.setState((state) => ({
      boards: state.boards.map((item) =>
        item.id === boardId ? { ...item, tree, headers, path: goEnd(tree, []) } : item,
      ),
    }));
    applyingPgn.current = false;
  }, [boardId, line.pgn]);

  const parsed = useMemo(() => line.pgn.trim() ? openablePgn(line.pgn) : undefined, [line.pgn]);
  if (parsed === null || parsed?.warnings.length) {
    return <p role="status">{tCourseAdmin(locale, "course.admin.editor.invalid")}</p>;
  }
  if (!board || !active) return null;

  const label = (name: Parameters<typeof tCourseAdmin>[1]) => tCourseAdmin(locale, name);
  const selected = getNodeAt(board.tree, board.path);
  const fen = getFenAt(board.tree, board.path);
  const matches = searchPath && pathsEqual(searchPath, board.path)
    ? findPositionInCourse(chapters, line.id, fen)
    : null;
  const parentPath = board.path.slice(0, -1);
  const siblings = continuationsAt(board.tree, parentPath);
  const alternatives = siblings.slice(1).filter((_, index) =>
    isAcceptedAlternative(board.tree, [...parentPath, index + 1], color),
  );
  const finalPosition = board.path.length > 0 && pathsEqual(board.path, goEnd(board.tree, []));

  return (
    <section aria-label={label("course.admin.line.board.label")} className="mt-3 space-y-3">
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="space-y-2">
          <div className="mx-auto aspect-square w-full max-w-[32rem]">
            <BoardPanel boardId={boardId} mobile />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" onClick={() => useStudioStore.getState().clearBoardMarks()}>
              {label("course.admin.line.board.clear")}
            </Button>
            <span className="text-caption text-studio-muted">{label("course.admin.editor.marks")}</span>
          </div>
          {finalPosition && (
            <div className="text-caption text-studio-muted">
              <p className="font-semibold">{label("course.admin.line.board.plan")}</p>
              <p>{label("course.admin.line.board.planHint")}</p>
            </div>
          )}
        </div>
        <div className="min-w-0 space-y-3">
          <div className="h-72 overflow-hidden rounded-lg border border-studio-border">
            <NotationPanel />
          </div>
          {selected && (
            <div className="space-y-2" key={selected.id}>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => useStudioStore.getState().setNotationEditor("commentBefore")}>
                  {label("course.admin.editor.before")}
                </Button>
                <Button size="sm" onClick={() => useStudioStore.getState().setNotationEditor("comment")}>
                  {label("course.admin.editor.after")}
                </Button>
              </div>
              <fieldset>
                <legend className="text-caption text-studio-muted">{label("course.admin.editor.nag")}</legend>
                <div className="flex flex-wrap gap-1">
                  {NAG_GLYPHS.filter(({ group, nag }) => group !== "other" || nag === 7).map(({ nag, glyph }) => (
                    <Button key={nag} size="sm" variant={selected.nags?.includes(nag) ? "primary" : "ghost"}
                      aria-pressed={selected.nags?.includes(nag) ?? false}
                      onClick={() => useStudioStore.getState().toggleMoveNag(nag)}>
                      {glyph}
                    </Button>
                  ))}
                </div>
              </fieldset>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={selected.keyMove ?? false} onChange={(event) => {
                  const value = event.target.checked ? true : undefined;
                  useStudioStore.setState((state) => editBoard(state, (current) => {
                    const tree = structuredClone(current.tree);
                    getNodeAt(tree, current.path)!.keyMove = value;
                    return { ...current, tree, dirty: true };
                  }));
                }} />
                {label("course.admin.editor.key")}
              </label>
              {alternatives.length > 0 && (
                <div className="flex flex-wrap items-center gap-1">
                  <span className="text-caption">{label("course.admin.editor.alternatives")}</span>
                  {alternatives.map((node, index) => (
                    <Button key={node.id} size="sm" variant="ghost" aria-pressed={node.id === selected.id}
                      onClick={() => useStudioStore.getState().goPath([...parentPath, index + 1])}>
                      {node.san}
                    </Button>
                  ))}
                </div>
              )}
            </div>
          )}
          <p className="text-caption text-studio-muted">{label("course.admin.editor.alternativeHint")}</p>
          <Button size="sm" aria-expanded={showExplorer} onClick={() => setShowExplorer(!showExplorer)}>
            {label("course.admin.editor.explorer")}
          </Button>
          {showExplorer && (
            <div className="h-64 overflow-hidden rounded-lg border border-studio-border">
              <ExplorerPanel standalone source="lichess" />
            </div>
          )}
          <div>
            <Button size="sm" onClick={() => setSearchPath(board.path)}>
              {label("course.admin.editor.find")}
            </Button>
            {matches && (
              <div aria-live="polite" className="mt-1 text-caption text-studio-muted">
                {matches.length ? (
                  <ul className="list-disc pl-5">
                    {matches.map(({ chapter, line }) => <li key={line.id}>{chapter.title} · {line.title}</li>)}
                  </ul>
                ) : label("course.admin.editor.noMatches")}
              </div>
            )}
          </div>
        </div>
      </div>
      {onOpenStudio && (
        <Button size="sm" onClick={() => {
          const current = useStudioStore.getState().active();
          onOpenStudio({
            lineId: line.id,
            title: line.title.trim() || label("course.admin.line.board.label"),
            sourcePgn: syncedPgn.current,
            exportedPgn: exportPgn(current.tree, current.headers),
            fen: getFenAt(current.tree, current.path),
          });
        }}>
          {label("course.admin.editor.studio.open")}
        </Button>
      )}
      <VariationChoiceDialog />
    </section>
  );
}
