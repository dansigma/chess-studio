"use client";

import { useState } from "react";
import { Chess } from "chess.js";
import { tCourseAdmin } from "@/src/i18n/course-admin-strings";
import { usePreferencesStore } from "@/src/store/preferences-store";
import { Button } from "@/src/studio/ui/Button";
import { Dialog } from "@/src/studio/ui/Dialog";
import type { ChessDiagramAttrs } from "./ChessDiagramNode";
import { isValidDiagramFen, MAX_DIAGRAM_CAPTION, safeLinkHref, type DiagramOrientation } from "./description";
import { StudyBoard } from "./ui/StudyBoard";

const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const INPUT_CLASS =
  "mt-1 w-full rounded-lg border border-studio-border bg-studio-chrome px-3 py-2 text-body text-studio-fg";

/** Plays from→to on the position (promoting to a queen); returns the new FEN, or null when illegal. */
export function playDiagramMove(fen: string, from: string, to: string): string | null {
  try {
    const board = new Chess(fen);
    board.move({ from, to, promotion: "q" });
    return board.fen();
  } catch {
    return null;
  }
}

/** Insert diagram: FEN or moves played on the board, orientation, optional caption and a live board. */
export function DiagramDialog({
  onInsert,
  onClose,
}: {
  onInsert: (attrs: ChessDiagramAttrs) => void;
  onClose: () => void;
}) {
  const locale = usePreferencesStore((state) => state.locale);
  const [fen, setFen] = useState(START_FEN);
  const [orientation, setOrientation] = useState<DiagramOrientation>("white");
  const [caption, setCaption] = useState("");
  // Positions before each board move, so "Undo move" can step back; typing a FEN starts over.
  const [history, setHistory] = useState<string[]>([]);
  const cleanFen = fen.trim().replace(/\s+/g, " ");
  const valid = isValidDiagramFen(cleanFen);
  const showError = cleanFen.length > 0 && !valid;

  function handleMove(from: string, to: string): boolean {
    const next = valid ? playDiagramMove(cleanFen, from, to) : null;
    if (!next) {
      return false;
    }
    setHistory((previous) => [...previous, cleanFen]);
    setFen(next);
    return true;
  }

  function undo() {
    const previous = history.at(-1);
    if (previous !== undefined) {
      setHistory((stack) => stack.slice(0, -1));
      setFen(previous);
    }
  }

  function resetToStart() {
    setHistory([]);
    setFen(START_FEN);
  }

  function submit() {
    if (valid) {
      onInsert({ fen: cleanFen, orientation, caption: caption.trim() });
    }
  }

  return (
    <Dialog
      title={tCourseAdmin(locale, "course.admin.diagram.title")}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {tCourseAdmin(locale, "course.admin.diagram.cancel")}
          </Button>
          <Button variant="primary" disabled={!valid} onClick={submit}>
            {tCourseAdmin(locale, "course.admin.diagram.insert")}
          </Button>
        </>
      }
    >
      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <label className="block text-caption text-studio-muted">
          {tCourseAdmin(locale, "course.admin.diagram.fen")}
          <input
            value={fen}
            onChange={(event) => {
              setFen(event.target.value);
              setHistory([]);
            }}
            spellCheck={false}
            autoComplete="off"
            aria-invalid={showError ? true : undefined}
            aria-describedby={showError ? "description-diagram-fen-error" : undefined}
            className={`${INPUT_CLASS} font-mono`}
          />
        </label>
        {showError ? (
          <p id="description-diagram-fen-error" role="alert" className="text-caption text-studio-danger">
            {tCourseAdmin(locale, "course.admin.diagram.fenInvalid")}
          </p>
        ) : null}
        <fieldset>
          <legend className="text-caption text-studio-muted">
            {tCourseAdmin(locale, "course.admin.diagram.orientation")}
          </legend>
          <div className="mt-1 flex gap-1">
            {(["white", "black"] as const).map((side) => (
              <button
                key={side}
                type="button"
                aria-pressed={orientation === side}
                onClick={() => setOrientation(side)}
                className={`h-8 rounded-lg px-3 text-body text-studio-fg hover:bg-studio-hover-strong ${
                  orientation === side ? "bg-studio-hover-strong" : "bg-studio-chrome"
                }`}
              >
                {tCourseAdmin(locale, side === "white" ? "course.admin.diagram.white" : "course.admin.diagram.black")}
              </button>
            ))}
          </div>
        </fieldset>
        <label className="block text-caption text-studio-muted">
          {tCourseAdmin(locale, "course.admin.diagram.caption")}
          <input
            value={caption}
            maxLength={MAX_DIAGRAM_CAPTION}
            onChange={(event) => setCaption(event.target.value)}
            className={INPUT_CLASS}
          />
        </label>
        {valid ? (
          <div className="space-y-2">
            <div
              role="group"
              aria-label={tCourseAdmin(locale, "course.admin.diagram.preview")}
              aria-describedby="description-diagram-board-hint"
              className="mx-auto aspect-square w-72 max-w-full"
            >
              <StudyBoard
                id="description-diagram-preview"
                fen={cleanFen}
                orientation={orientation}
                interactive
                onMove={handleMove}
              />
            </div>
            <p id="description-diagram-board-hint" className="text-center text-caption text-studio-faint">
              {tCourseAdmin(locale, "course.admin.diagram.boardHint")}
            </p>
            <div className="flex justify-center gap-2">
              <Button variant="ghost" size="sm" disabled={history.length === 0} onClick={undo}>
                {tCourseAdmin(locale, "course.admin.diagram.undo")}
              </Button>
              <Button variant="ghost" size="sm" disabled={cleanFen === START_FEN} onClick={resetToStart}>
                {tCourseAdmin(locale, "course.admin.diagram.startPosition")}
              </Button>
            </div>
          </div>
        ) : null}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

/** Link: an https address applied to the selection (or inserted as the link text when nothing is selected). */
export function LinkDialog({
  initialHref,
  onApply,
  onRemove,
  onClose,
}: {
  initialHref: string;
  onApply: (href: string) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const locale = usePreferencesStore((state) => state.locale);
  const [href, setHref] = useState(initialHref || "https://");
  const clean = safeLinkHref(href);
  const showError = href.trim().length > "https://".length && !clean;

  function submit() {
    if (clean) {
      onApply(clean);
    }
  }

  return (
    <Dialog
      title={tCourseAdmin(locale, "course.admin.link.title")}
      onClose={onClose}
      footer={
        <>
          {initialHref ? (
            <Button variant="ghost" onClick={onRemove}>
              {tCourseAdmin(locale, "course.admin.link.remove")}
            </Button>
          ) : null}
          <Button variant="primary" disabled={!clean} onClick={submit}>
            {tCourseAdmin(locale, "course.admin.link.apply")}
          </Button>
        </>
      }
    >
      <form
        className="space-y-2"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <label className="block text-caption text-studio-muted">
          {tCourseAdmin(locale, "course.admin.link.url")}
          <input
            value={href}
            onChange={(event) => setHref(event.target.value)}
            spellCheck={false}
            autoComplete="off"
            inputMode="url"
            aria-invalid={showError ? true : undefined}
            aria-describedby={showError ? "description-link-error" : undefined}
            className={INPUT_CLASS}
          />
        </label>
        {showError ? (
          <p id="description-link-error" role="alert" className="text-caption text-studio-danger">
            {tCourseAdmin(locale, "course.admin.link.urlInvalid")}
          </p>
        ) : null}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
