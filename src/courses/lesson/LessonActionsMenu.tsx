"use client";

import { useState, type ReactNode } from "react";
import { MoreHorizontal } from "lucide-react";
import { IconButton } from "@/src/studio/ui/Button";
import { MenuItem, MenuSurface } from "@/src/studio/ui/Menu";

export type LessonMenuAction = {
  /** Stable id, also rendered as `data-lesson-action` for tests. */
  id: string;
  label: string;
  icon?: ReactNode;
  onSelect: () => void;
};

/**
 * SIG-1699: the lesson header's single "⋯" menu. Holds every secondary
 * action (repertoire, play from here, Studio, whole line, shortcuts) so the
 * header stays one line and the board gets the height.
 */
export function LessonActionsMenu({
  label,
  actions,
}: {
  label: string;
  actions: readonly LessonMenuAction[];
}) {
  const [open, setOpen] = useState(false);
  if (actions.length === 0) {
    return null;
  }
  const close = () => setOpen(false);
  return (
    <div
      className="relative shrink-0"
      data-lesson-menu=""
      onKeyDown={(event) => {
        // The lesson listens on `window` (Home/End/arrows/F/?): keys typed in
        // the open menu belong to the menu only.
        if (open) event.stopPropagation();
      }}
    >
      <IconButton
        label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        className={open ? "bg-studio-hover-strong" : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        <MoreHorizontal size={16} aria-hidden="true" />
      </IconButton>
      {open ? (
        <>
          <button
            type="button"
            tabIndex={-1}
            aria-hidden="true"
            className="fixed inset-0 z-30 cursor-default"
            onClick={close}
          />
          <MenuSurface
            label={label}
            onClose={close}
            className="absolute right-0 top-[calc(100%+5px)] z-40 w-max max-w-[calc(100vw-1.5rem)]"
          >
            {actions.map((action) => (
              <span key={action.id} data-lesson-action={action.id} className="contents">
                <MenuItem
                  leading={action.icon}
                  label={action.label}
                  onClick={() => {
                    close();
                    action.onSelect();
                  }}
                />
              </span>
            ))}
          </MenuSurface>
        </>
      ) : null}
    </div>
  );
}
