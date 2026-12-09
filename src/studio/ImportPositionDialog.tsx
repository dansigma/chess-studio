"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import {
  recognizePositionImage,
  UnreadablePositionImage,
  warmUpImageScan,
  type ImagePosition,
} from "@/src/chess/image-to-fen";
import type { SiteLocale } from "@/src/i18n/locale";
import { tPanels } from "@/src/i18n/studio-panel-strings";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";

type State =
  | { kind: "idle" | "reading" }
  | { kind: "review"; position: ImagePosition; thumbnail: string }
  | { kind: "error"; reason: "noBoard" | "unreadable" | "failed"; file: File };

const editable = 'input, textarea, [contenteditable]:not([contenteditable="false"])';

/** First image on the clipboard: some browsers expose a pasted screenshot only
 *  through `items`, not `files`. */
function clipboardImage(data: DataTransfer | null): File | undefined {
  if (!data) return undefined;
  const file = Array.from(data.files ?? []).find((candidate) => candidate.type.startsWith("image/"));
  if (file) return file;
  for (const item of Array.from(data.items ?? [])) {
    if (item.kind === "file" && item.type.startsWith("image/")) {
      const fromItem = item.getAsFile();
      if (fromItem) return fromItem;
    }
  }
  return undefined;
}

export default function ImportPositionDialog({
  locale,
  onApply,
  onClose,
  boardRef,
}: {
  locale: SiteLocale;
  onApply: (position: ImagePosition) => void;
  onClose: () => void;
  boardRef?: RefObject<HTMLElement | null>;
}) {
  const [state, setState] = useState<State>({ kind: "idle" });
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const active = useRef(false);
  const applied = useRef(false);
  const reading = useRef(false);
  const thumbnail = useRef<string | null>(null);

  useEffect(() => {
    active.current = true;
    void warmUpImageScan();
    return () => {
      active.current = false;
      if (thumbnail.current) URL.revokeObjectURL(thumbnail.current);
    };
  }, []);

  const getReturnFocus = useCallback(() => applied.current ? boardRef?.current ?? null : null, [boardRef]);

  const apply = useCallback((position: ImagePosition) => {
    applied.current = true;
    onApply(position);
  }, [onApply]);

  const read = useCallback(async (file: File | undefined) => {
    if (!file || reading.current) return;
    reading.current = true;
    if (thumbnail.current) {
      URL.revokeObjectURL(thumbnail.current);
      thumbnail.current = null;
    }
    setState({ kind: "reading" });

    let position: ImagePosition | null;
    try {
      position = await recognizePositionImage(file);
    } catch (error) {
      if (error instanceof UnreadablePositionImage) {
        if (active.current) setState({ kind: "error", reason: "unreadable", file });
      } else {
        console.error("Could not read a position image", error);
        if (active.current) setState({ kind: "error", reason: "failed", file });
      }
      return;
    } finally {
      reading.current = false;
    }

    if (!active.current) return;
    if (!position) {
      setState({ kind: "error", reason: "noBoard", file });
    } else if (position.reliable) {
      apply(position);
    } else {
      const url = URL.createObjectURL(file);
      thumbnail.current = url;
      setState({ kind: "review", position, thumbnail: url });
    }
  }, [apply]);

  useEffect(() => {
    function onPaste(event: ClipboardEvent) {
      const dialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
      if (surface.current?.closest('[role="dialog"]') !== dialogs[dialogs.length - 1]) return;
      if (document.activeElement?.closest(editable) ||
          (event.target instanceof window.Element && event.target.closest(editable))) return;
      const image = clipboardImage(event.clipboardData);
      if (!image) return;
      event.preventDefault();
      void read(image);
    }

    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [read]);

  const choose = tPanels(locale, state.kind === "idle" ? "panels.setup.importImageChoose" : "panels.setup.importImageAnother");
  const errorKey = state.kind === "error" && ({
    noBoard: "panels.setup.importImageNoBoard",
    unreadable: "panels.setup.importImageUnreadable",
    failed: "panels.setup.importImageFailed",
  } as const)[state.reason];

  return createPortal(
    <Dialog
      title={tPanels(locale, "panels.setup.importImageTitle")}
      onClose={onClose}
      width="w-[30rem]"
      fullScreenOnMobile
      closeButtonClassName="max-md:size-11"
      getReturnFocus={getReturnFocus}
      footer={state.kind === "review" ? (
        <Button className="min-h-11" variant="primary" onClick={() => apply(state.position)}>
          {tPanels(locale, "panels.setup.importImageApplyAnyway")}
        </Button>
      ) : state.kind === "reading" ? (
        <Button className="min-h-11" onClick={onClose}>
          {tPanels(locale, "panels.board.cancel")}
        </Button>
      ) : null}
    >
      <div
        ref={surface}
        className="space-y-3"
        onDragOver={(event) => {
          event.preventDefault();
          if (!dragging) setDragging(true);
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
        }}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          const dropped = event.dataTransfer.files[0];
          if (!dropped) return;
          // Same filter as paste: a PDF or text file is not an image to decode.
          if (!dropped.type.startsWith("image/")) {
            setState({ kind: "error", reason: "unreadable", file: dropped });
            return;
          }
          void read(dropped);
        }}
      >
        <input
          ref={input}
          hidden
          type="file"
          accept="image/*"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            void read(file);
          }}
        />
        {state.kind === "reading" ? (
          <p role="status">{tPanels(locale, "panels.setup.importImageReading")}</p>
        ) : (
          <>
            {errorKey && <p role="alert">{tPanels(locale, errorKey)}</p>}
            {state.kind === "review" && (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element -- Local blob URL, never sent to the image optimizer. */}
                <img src={state.thumbnail} alt="" className="mx-auto max-h-40 max-w-full rounded object-contain" />
                <p>{tPanels(locale, "panels.setup.importImageConfidence", { percent: Math.round(state.position.confidence * 100) })}</p>
                <p>{tPanels(locale, "panels.setup.importImageReview")}</p>
                {state.position.orientation === "black" && <p>{tPanels(locale, "panels.setup.importImageBlackView")}</p>}
              </>
            )}
            <div
              role="button"
              tabIndex={0}
              aria-label={choose}
              className={`cursor-pointer rounded-lg border border-dashed p-4 text-center hover:bg-studio-hover ${dragging ? "border-studio-accent bg-studio-hover" : "border-studio-border-strong"}`}
              onClick={() => input.current?.click()}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  input.current?.click();
                }
              }}
            >
              <p>{tPanels(locale, "panels.setup.importImageHint")}</p>
              <span className="mt-3 inline-flex min-h-11 items-center rounded-lg bg-studio-hover-strong px-4 font-medium text-studio-fg">
                {choose}
              </span>
            </div>
            {state.kind === "error" && state.reason === "failed" && (
              <Button className="min-h-11" onClick={() => void read(state.file)}>
                {tPanels(locale, "panels.setup.importImageRetry")}
              </Button>
            )}
          </>
        )}
      </div>
    </Dialog>,
    document.body,
  );
}
