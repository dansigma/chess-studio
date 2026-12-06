"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import { IconButton } from "./Button";
import { Kbd } from "./Controls";
import { tStudioChrome } from "@/src/i18n/studio-chrome-strings";
import { useStudioStore } from "@/src/store/studio-store";
import { useDialogFocus } from "./use-dialog-focus";

export function Dialog({
  title,
  onClose,
  footer,
  hint,
  width = "w-[28rem]",
  fullScreenOnMobile = false,
  closeButtonClassName,
  getReturnFocus,
  children,
}: {
  title: ReactNode;
  onClose: () => void;
  footer?: ReactNode;
  hint?: ReactNode;
  width?: string;
  fullScreenOnMobile?: boolean;
  closeButtonClassName?: string;
  getReturnFocus?: () => HTMLElement | null;
  children: ReactNode;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const locale = useStudioStore((state) => state.settings.locale);
  const onCloseRef = useRef(onClose);
  useDialogFocus(dialogRef, true, getReturnFocus);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape") {
        return;
      }
      // Nested dialogs (SIG-1679: image import inside the position dialogs) each
      // listen on window; stopPropagation does not stop listeners on the same
      // target, so only the topmost (last in the DOM) dialog reacts.
      const dialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
      if (dialogs.length > 0 && dialogs[dialogs.length - 1] !== dialogRef.current) {
        return;
      }
      // An open autocomplete list (or similar popover) defers Escape to
      // itself: it closes the list first, and the dialog only on a second press.
      if (document.querySelector("[data-escape-defer]")) {
        return;
      }
      event.stopPropagation();
      event.stopImmediatePropagation();
      onCloseRef.current();
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  return (
    <div
      className={`fixed inset-0 z-[1100] flex items-center justify-center bg-studio-scrim ${fullScreenOnMobile ? "md:p-4" : "p-4"}`}
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={`${width} flex max-w-full flex-col animate-[studio-dialog-in_160ms_ease-out] ${fullScreenOnMobile ? "h-dvh md:h-auto md:max-h-[calc(100dvh-2rem)] md:rounded-xl md:border" : "max-h-[calc(100dvh-2rem)] rounded-xl border"} border-studio-border-strong bg-studio-elevated shadow-2xl`}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between gap-3 px-4 pb-1 pt-3.5">
          <h2 id={titleId} className="text-title font-semibold text-studio-fg">{title}</h2>
          <IconButton label={tStudioChrome(locale, "chrome.dialog.close")} shortcut="Esc" className={closeButtonClassName} onClick={onClose}>
            <X size={14} />
          </IconButton>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 pt-1 text-body text-studio-muted">{children}</div>
        {footer || hint ? (
          <div className="flex shrink-0 items-center gap-2 border-t border-studio-border px-4 py-3">
            <span className="mr-auto text-caption text-studio-faint">
              {hint ?? (
                <>
                  <Kbd>Esc</Kbd> {tStudioChrome(locale, "chrome.dialog.toClose")}
                </>
              )}
            </span>
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );
}
