"use client";

import { useEffect, useRef, useState, type PointerEvent, type KeyboardEvent } from "react";
import { tStudioChrome } from "@/src/i18n/studio-chrome-strings";
import { useStudioStore } from "@/src/store/studio-store";
import {
  DEFAULT_SIDEBAR_WIDTH,
  MAX_SIDEBAR_WIDTH,
  MIN_SIDEBAR_WIDTH,
  clampSidebarWidth,
} from "../sidebar-width";

export interface ResizeHandleProps {
  /** Legacy Studio ref: the (left) sidebar element being sized. */
  sidebarRef?: React.RefObject<HTMLElement | null>;
  /** Generic ref: the panel element being sized (preferred for new call sites). */
  panelRef?: React.RefObject<HTMLElement | null>;
  /** Legacy Studio value: the current sidebar width. */
  sidebarWidth?: number;
  /** Generic current width; wins over `sidebarWidth` when both are given. */
  value?: number;
  onResize: (width: number) => void;
  onResizeEnd?: () => void;
  /** Custom clamp limits. Omit all three limits to keep the Studio sidebar clamp. */
  min?: number;
  max?: number;
  defaultWidth?: number;
  /**
   * Which side of the divider the sized panel sits on. `"left"` (the Studio
   * sidebar) widens when dragged right; `"right"` (the course study panel)
   * widens when dragged left. Defaults to `"left"`.
   */
  side?: "left" | "right";
  /** Double-click / Enter hook; defaults to resizing to `defaultWidth`. */
  onReset?: () => void;
  /** Overrides the Studio "Resize sidebar" label (e.g. the course panel label). */
  ariaLabel?: string;
  /** Plain arrow-key step in px (Shift doubles it). Defaults to the Studio 8px. */
  keyboardStep?: number;
}

export function ResizeHandle({
  sidebarRef,
  panelRef,
  sidebarWidth,
  value,
  onResize,
  onResizeEnd,
  min,
  max,
  defaultWidth,
  side = "left",
  onReset,
  ariaLabel,
  keyboardStep,
}: ResizeHandleProps) {
  const [isDragging, setIsDragging] = useState(false);
  const locale = useStudioStore((state) => state.settings.locale);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startWidth: number;
    anchorLeft: number | null;
    anchorRight: number | null;
  } | null>(null);

  const minWidth = min ?? MIN_SIDEBAR_WIDTH;
  const resolvedDefaultWidth = defaultWidth ?? DEFAULT_SIDEBAR_WIDTH;
  const usesCustomClamp = min !== undefined || max !== undefined || defaultWidth !== undefined;
  const currentWidth = value ?? sidebarWidth ?? resolvedDefaultWidth;

  const clampWidth = (width: number): number => {
    if (!usesCustomClamp) {
      const windowWidth = typeof window !== "undefined" ? window.innerWidth : undefined;
      return clampSidebarWidth(width, windowWidth);
    }
    const upper = max ?? MAX_SIDEBAR_WIDTH;
    if (!Number.isFinite(width)) {
      return Math.max(minWidth, Math.min(Math.round(resolvedDefaultWidth), upper));
    }
    return Math.max(minWidth, Math.min(Math.round(width), upper));
  };

  const cleanupDrag = () => {
    if (dragRef.current) {
      dragRef.current = null;
      setIsDragging(false);
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
      onResizeEnd?.();
    }
  };

  useEffect(() => {
    return () => {
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
    };
  }, []);

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();

    const targetRef = panelRef ?? sidebarRef;
    let anchorLeft: number | null = null;
    let anchorRight: number | null = null;
    if (targetRef?.current) {
      const rect = targetRef.current.getBoundingClientRect();
      if (side === "right") {
        anchorRight = rect.right;
      } else {
        anchorLeft = rect.left;
      }
    } else if (side === "right") {
      anchorRight = event.clientX + currentWidth;
    } else {
      anchorLeft = event.clientX - currentWidth;
    }

    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startWidth: currentWidth,
      anchorLeft,
      anchorRight,
    };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Ignore pointer capture errors (e.g. synthetic events without a pointer)
    }
    setIsDragging(true);
    document.body.style.userSelect = "none";
    document.body.style.cursor = "col-resize";
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) {
      return;
    }
    let requestedWidth: number;
    if (drag.anchorRight !== null) {
      requestedWidth = drag.anchorRight - event.clientX;
    } else if (drag.anchorLeft !== null) {
      requestedWidth = event.clientX - drag.anchorLeft;
    } else if (side === "right") {
      requestedWidth = drag.startWidth - (event.clientX - drag.startX);
    } else {
      requestedWidth = drag.startWidth + (event.clientX - drag.startX);
    }
    onResize(clampWidth(requestedWidth));
  };

  const handlePointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (dragRef.current && dragRef.current.pointerId === event.pointerId) {
      try {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
      } catch {
        // Ignore pointer capture errors during release
      }
      cleanupDrag();
    }
  };

  const resetWidth = () => {
    if (onReset) {
      onReset();
      return;
    }
    onResize(clampWidth(resolvedDefaultWidth));
  };

  const handleDoubleClick = () => {
    resetWidth();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const baseStep = keyboardStep ?? 8;
    const step = event.shiftKey ? baseStep * 2 : baseStep;

    if (event.key === "ArrowLeft") {
      event.preventDefault();
      onResize(clampWidth(currentWidth + (side === "right" ? step : -step)));
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      onResize(clampWidth(currentWidth + (side === "right" ? -step : step)));
    } else if (event.key === "Home") {
      event.preventDefault();
      onResize(clampWidth(minWidth));
    } else if (event.key === "End") {
      event.preventDefault();
      onResize(clampWidth(max ?? MAX_SIDEBAR_WIDTH));
    } else if (event.key === "Enter") {
      event.preventDefault();
      resetWidth();
    }
  };

  const maxVal =
    max !== undefined
      ? Math.max(minWidth, max)
      : typeof window !== "undefined"
        ? Math.max(MIN_SIDEBAR_WIDTH, Math.min(MAX_SIDEBAR_WIDTH, Math.floor(window.innerWidth * 0.4)))
        : MAX_SIDEBAR_WIDTH;

  return (
    <div
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-valuenow={currentWidth}
      aria-valuemin={minWidth}
      aria-valuemax={maxVal}
      aria-label={ariaLabel ?? tStudioChrome(locale, "chrome.layout.resizeSidebar")}
      className="group relative flex w-1.5 shrink-0 cursor-col-resize select-none items-center justify-center outline-none focus-visible:outline-none"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={cleanupDrag}
      onLostPointerCapture={cleanupDrag}
      onDoubleClick={handleDoubleClick}
      onKeyDown={handleKeyDown}
    >
      <div
        className={`h-full w-0.5 cursor-col-resize rounded-full transition-colors ${
          isDragging
            ? "bg-studio-accent"
            : "bg-transparent group-hover:bg-studio-border group-focus-visible:bg-studio-accent"
        }`}
      />
    </div>
  );
}
