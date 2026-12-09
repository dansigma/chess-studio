"use client";

import { useRef, type CSSProperties, type ReactNode } from "react";
import { Check, ChevronRight } from "lucide-react";
import { focusMenuItem, useMenuKeyDown } from "./use-menu-keyboard";

export function MenuSurface({
  className = "",
  style,
  children,
  onClose,
  label,
  id,
  // Defaults to "menu"; form popovers sharing this surface pass "dialog" so
  // form controls are not announced as descendants of a menu (SIG-1750).
  role = "menu",
}: {
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
  onClose?: () => void;
  label?: string;
  id?: string;
  role?: "menu" | "dialog";
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  // SIG-1750: menu keyboard navigation (arrows/Home/End/Escape hijack) only
  // applies to actual menus; a dialog surface must leave keys to its controls.
  const handleKeyDown = useMenuKeyDown(rootRef, onClose, role === "menu");
  return (
    <div
      ref={rootRef}
      id={id}
      role={role}
      aria-label={label}
      style={style}
      onKeyDown={role === "menu" ? handleKeyDown : undefined}
      className={`min-w-64 rounded-[9px] border border-studio-border-strong bg-studio-elevated p-1 shadow-2xl ${className}`}
    >
      {children}
    </div>
  );
}

export { focusMenuItem };

export function MenuDivider() {
  return <div role="separator" className="mx-1.5 my-1 h-px bg-studio-border" />;
}

export function MenuItem({
  label,
  shortcut,
  checked,
  radio,
  disabled,
  disabledReason,
  submenu,
  expanded,
  highlighted,
  danger,
  leading,
  onClick,
  onMouseEnter,
}: {
  label: ReactNode;
  shortcut?: string;
  checked?: boolean;
  /** Renders as role="menuitemradio" (one-of-many group) instead of menuitemcheckbox. */
  radio?: boolean;
  disabled?: boolean;
  disabledReason?: string;
  submenu?: boolean;
  /** SIG-1753: aria-expanded for a submenu/item that toggles an inline list. */
  expanded?: boolean;
  highlighted?: boolean;
  danger?: boolean;
  leading?: ReactNode;
  onClick?: () => void;
  onMouseEnter?: () => void;
}) {
  const trailing = submenu ? (
    <ChevronRight size={14} className="text-studio-faint" />
  ) : disabled && disabledReason ? (
    <span className="text-caption italic">{disabledReason}</span>
  ) : shortcut ? (
    <span className="text-caption tabular-nums text-studio-faint">{shortcut}</span>
  ) : null;

  return (
    <button
      type="button"
      role={checked === undefined ? "menuitem" : radio ? "menuitemradio" : "menuitemcheckbox"}
      aria-checked={checked}
      aria-expanded={expanded}
      aria-haspopup={submenu || undefined}
      disabled={disabled}
      onClick={onClick}
      onMouseEnter={onMouseEnter}
      className={`grid h-7 w-full grid-cols-[18px_1fr_auto] items-center gap-1.5 rounded-md pl-1.5 pr-2 text-left text-body disabled:cursor-default disabled:text-studio-disabled disabled:hover:bg-transparent ${
        danger ? "text-studio-danger" : "text-studio-fg"
      } ${highlighted ? "bg-studio-hover-strong" : "hover:bg-studio-hover-strong"}`}
    >
      <span className="flex items-center text-studio-accent-text">
        {checked ? <Check size={14} /> : null}
      </span>
      <span className="flex min-w-0 items-center gap-2 truncate">
        {leading}
        {label}
      </span>
      <span className="flex items-center pl-6">{trailing}</span>
    </button>
  );
}
