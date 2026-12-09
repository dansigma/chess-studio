"use client";

import { useRef, type KeyboardEvent, type ReactNode, type Ref } from "react";
import { Minus, Plus, Search, X } from "lucide-react";

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="rounded border border-studio-border-strong px-1 py-0.5 font-sans text-[10px] font-medium leading-none text-studio-faint">
      {children}
    </kbd>
  );
}

export function Badge({
  tone = "neutral",
  className = "",
  title,
  "aria-label": ariaLabel,
  children,
}: {
  tone?: "neutral" | "accent";
  className?: string;
  title?: string;
  "aria-label"?: string;
  children: ReactNode;
}) {
  return (
    <span
      title={title}
      aria-label={ariaLabel}
      className={`inline-flex h-[18px] shrink-0 items-center rounded-[5px] px-1.5 text-caption font-semibold ${
        tone === "accent"
          ? "bg-studio-accent-soft text-studio-accent-text"
          : "bg-studio-hover-strong text-studio-muted"
      } ${className}`}
    >
      {children}
    </span>
  );
}

export function Chip({
  active,
  icon,
  onClick,
  children,
}: {
  active?: boolean;
  icon?: ReactNode;
  onClick?: () => void;
  children: ReactNode;
}) {
  return (
    // SIG-1745 (was SIG-1377): the pill itself is 24px tall now (WCAG 2.2
    // target size at 390px), not a 22px box with an invisible ::before —
    // tap-target audits measure the element box. The ::before still
    // grows the pointer area by 2px per side without moving neighbours.
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`relative inline-flex min-h-6 items-center gap-1.5 rounded-full border px-2 text-caption before:absolute before:-inset-0.5 before:content-[''] ${
        active
          ? "border-transparent bg-studio-accent-soft text-studio-accent-text"
          : "border-studio-border bg-studio-hover-subtle text-studio-muted hover:bg-studio-hover-strong hover:text-studio-fg"
      }`}
    >
      {icon}
      {children}
    </button>
  );
}

export function Stepper({
  label,
  decrementLabel,
  incrementLabel,
  hideLabel = false,
  value,
  canDecrement,
  canIncrement,
  onDecrement,
  onIncrement,
}: {
  label: string;
  /** SIG-1192: localized button names; the old `Decrease ${label}` mixed
   * English with the translated label ("Decrease profundidade"). */
  decrementLabel: string;
  incrementLabel: string;
  /** SIG-1195: the label already sits beside the stepper (engine popover). */
  hideLabel?: boolean;
  value: ReactNode;
  canDecrement: boolean;
  canIncrement: boolean;
  onDecrement: () => void;
  onIncrement: () => void;
}) {
  const buttonClass =
    "flex h-full w-6 items-center justify-center text-studio-muted hover:bg-studio-hover-strong hover:text-studio-fg disabled:cursor-default disabled:opacity-30 disabled:hover:bg-transparent";
  return (
    <div className="inline-flex h-6 items-center overflow-hidden rounded-md border border-studio-border-strong text-dense">
      <button
        type="button"
        className={buttonClass}
        disabled={!canDecrement}
        onClick={onDecrement}
        aria-label={decrementLabel}
      >
        <Minus size={12} />
      </button>
      <span className="flex h-full items-center gap-1.5 border-x border-studio-border px-2 tabular-nums text-studio-fg">
        {hideLabel ? null : <span className="text-caption text-studio-faint">{label}</span>}
        {value}
      </span>
      <button
        type="button"
        className={buttonClass}
        disabled={!canIncrement}
        onClick={onIncrement}
        aria-label={incrementLabel}
      >
        <Plus size={12} />
      </button>
    </div>
  );
}

export function SearchInput({
  value,
  onChange,
  placeholder,
  className = "",
  id,
  autoFocus,
  inputRef,
  onKeyDown,
  label,
  clearLabel,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  className?: string;
  id?: string;
  autoFocus?: boolean;
  inputRef?: Ref<HTMLInputElement>;
  onKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void;
  /** Accessible name of the field (defaults to the placeholder). */
  label?: string;
  clearLabel: string;
}) {
  return (
    <label
      className={`flex h-[30px] items-center gap-1.5 rounded-md border border-transparent bg-studio-selected px-2 text-studio-faint focus-within:border-studio-accent ${className}`}
    >
      <Search size={14} className="shrink-0" />
      <input
        id={id}
        ref={inputRef}
        autoFocus={autoFocus}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
        aria-label={label}
        placeholder={placeholder}
        className="min-w-0 flex-1 self-stretch bg-transparent text-dense text-studio-fg outline-none placeholder:text-studio-faint"
      />
      {value ? (
        // SIG-1377: 24px hit target; the 10px glyph and the 30px field height
        // are unchanged (the label's fixed height absorbs the extra 6px).
        <button
          type="button"
          aria-label={clearLabel}
          onClick={() => onChange("")}
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-studio-hover-strong text-studio-muted hover:text-studio-fg"
        >
          <X size={10} />
        </button>
      ) : null}
    </label>
  );
}

export function SectionHeader({
  trailing,
  children,
}: {
  trailing?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between px-2 pb-1 pt-3 text-caption uppercase tracking-wider text-studio-faint">
      <span>{children}</span>
      {trailing !== undefined ? <span className="tabular-nums">{trailing}</span> : null}
    </div>
  );
}

export function Tooltip({
  label,
  shortcut,
  side = "right",
  disabled = false,
  className = "",
  children,
}: {
  label: string;
  shortcut?: string;
  side?: "right" | "bottom";
  /** Keep the wrapper (no layout shift) but render no tooltip bubble. */
  disabled?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span className={`group/tip relative inline-flex ${className}`}>
      {children}
      {disabled ? null : <span
        role="tooltip"
        className={`pointer-events-none absolute z-[1100] hidden items-center gap-2 whitespace-nowrap rounded-md border border-studio-border-strong bg-studio-elevated px-2 py-1 text-dense text-studio-fg shadow-lg group-hover/tip:flex group-focus-within/tip:flex ${
          side === "right"
            ? "left-full top-1/2 ml-1 -translate-y-1/2"
            : "left-1/2 top-full mt-1 -translate-x-1/2"
        }`}
      >
        {label}
        {shortcut ? <Kbd>{shortcut}</Kbd> : null}
      </span>}
    </span>
  );
}

export type SegmentedOption<T extends string> = {
  value: T;
  label: ReactNode;
  title?: string;
};

/** Radio-group segmented control: roving tabindex, arrow keys move and select. */
export function Segmented<T extends string>({
  labelId,
  ariaLabel,
  describedBy,
  disabled = false,
  compact = false,
  value,
  options,
  onChange,
}: {
  labelId?: string;
  ariaLabel?: string;
  describedBy?: string;
  disabled?: boolean;
  compact?: boolean;
  value: T | null;
  options: readonly SegmentedOption<T>[];
  onChange: (value: T) => void;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const step =
      event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    if (step === 0) {
      return;
    }
    event.preventDefault();
    const next = (index + step + options.length) % options.length;
    onChange(options[next].value);
    refs.current[next]?.focus();
  };
  return (
    <div
      role="radiogroup"
      aria-labelledby={labelId}
      aria-label={ariaLabel}
      aria-describedby={describedBy}
      className={
        compact
          ? "inline-flex max-w-full flex-wrap gap-0.5 rounded-md bg-studio-bg p-0.5"
          : "flex w-full gap-0.5 rounded-md bg-studio-bg p-0.5"
      }
    >
      {options.map((option, index) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            ref={(node) => {
              refs.current[index] = node;
            }}
            type="button"
            role="radio"
            aria-checked={selected}
            title={option.title}
            disabled={disabled}
            tabIndex={selected || (value === null && index === 0) ? 0 : -1}
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => onKeyDown(event, index)}
            className={`h-6 rounded disabled:text-studio-disabled ${
              compact ? "whitespace-nowrap px-2 text-caption font-medium" : "flex-1 px-1.5 text-dense"
            } ${selected ? "bg-studio-accent-soft text-studio-accent-text" : "text-studio-muted hover:bg-studio-hover-strong"}`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
