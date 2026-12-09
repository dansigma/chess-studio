"use client";

import { useEffect } from "react";
import { tStudioChrome } from "@/src/i18n/studio-chrome-strings";
import { useStudioStore } from "@/src/store/studio-store";
import { undoCloseBoardAndPanel } from "./dock-api";

/**
 * SIG-1384: how long the destructive-cut undo stays offered. `Delete` and
 * `Ctrl+Delete` cut moves immediately, so the toast is the way back — it never
 * blocks the board the way a confirmation dialog would.
 */
export const CUT_UNDO_MS = 5000;

/**
 * SIG-1751: the close-board undo shares the cut undo's window. Closing a
 * board with moves or comments offers this toast instead of a blocking
 * confirmation; the close persists right away (SIG-1199) and undoing reopens
 * the board (see `undoCloseBoard` in the boards slice).
 */
export const CLOSE_UNDO_MS = CUT_UNDO_MS;

/**
 * SIG-1384: non-blocking "Desfazer" toast for the last cut. It dismisses itself
 * after {@link CUT_UNDO_MS}, on Escape, or as soon as any newer tree edit lands
 * (the store drops the snapshot), so the button can never undo later work.
 *
 * SIG-1751: the same toast now also offers undoing the last board close that
 * had moves or comments (stacked below the cut toast when both are pending).
 * Undoing restores the board session and its dock panel via
 * `undoCloseBoardAndPanel`; expiry or Escape finalizes the close.
 */
export function CutUndoToast() {
  const pending = useStudioStore((state) => state.pendingCutUndo);
  const undoCut = useStudioStore((state) => state.undoCut);
  const dismissCutUndo = useStudioStore((state) => state.dismissCutUndo);
  const pendingClose = useStudioStore((state) => state.pendingCloseUndo);
  const dismissCloseUndo = useStudioStore((state) => state.dismissCloseUndo);
  const locale = useStudioStore((state) => state.settings.locale);

  useEffect(() => {
    if (!pending) {
      return;
    }
    const handle = setTimeout(dismissCutUndo, CUT_UNDO_MS);
    return () => clearTimeout(handle);
  }, [pending, dismissCutUndo]);

  useEffect(() => {
    if (!pendingClose) {
      return;
    }
    const handle = setTimeout(dismissCloseUndo, CLOSE_UNDO_MS);
    return () => clearTimeout(handle);
  }, [pendingClose, dismissCloseUndo]);

  useEffect(() => {
    if (!pending && !pendingClose) {
      return;
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        dismissCutUndo();
        dismissCloseUndo();
      }
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [pending, pendingClose, dismissCutUndo, dismissCloseUndo]);

  if (!pending && !pendingClose) {
    return null;
  }

  const toastClassName =
    "pointer-events-auto flex items-center gap-2 rounded-full border border-studio-border-strong bg-studio-elevated px-3 py-1.5 text-dense text-studio-muted shadow-2xl";

  return (
    <div className="pointer-events-none fixed bottom-12 left-1/2 z-[1050] flex -translate-x-1/2 flex-col items-center gap-2">
      {pending ? (
        <span role="status" aria-live="polite" aria-atomic="true" className={toastClassName}>
          <span className="truncate">{tStudioChrome(locale, "chrome.toast.cut")}</span>
          <button
            type="button"
            onClick={undoCut}
            className="rounded-full px-1.5 py-0.5 font-semibold text-studio-accent-text hover:bg-studio-hover-strong focus-visible:outline-2 focus-visible:outline-studio-accent"
          >
            {tStudioChrome(locale, "chrome.toast.undo")}
          </button>
        </span>
      ) : null}
      {pendingClose ? (
        <span role="status" aria-live="polite" aria-atomic="true" className={toastClassName}>
          <span className="truncate">{tStudioChrome(locale, "chrome.toast.boardClosed")}</span>
          <button
            type="button"
            onClick={() => undoCloseBoardAndPanel()}
            className="rounded-full px-1.5 py-0.5 font-semibold text-studio-accent-text hover:bg-studio-hover-strong focus-visible:outline-2 focus-visible:outline-studio-accent"
          >
            {tStudioChrome(locale, "chrome.toast.undo")}
          </button>
        </span>
      ) : null}
    </div>
  );
}
