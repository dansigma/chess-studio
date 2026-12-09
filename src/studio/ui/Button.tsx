import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "review";
type ButtonSize = "sm" | "md";
type IconButtonSize = ButtonSize | "lg";

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    "bg-studio-accent-solid text-studio-accent-fg hover:bg-studio-accent-hover disabled:bg-studio-hover-strong disabled:text-studio-disabled disabled:hover:bg-studio-hover-strong",
  secondary:
    "bg-studio-hover-strong text-studio-fg hover:bg-studio-selected disabled:text-studio-disabled disabled:hover:bg-studio-hover-strong",
  ghost:
    "text-studio-muted hover:bg-studio-hover hover:text-studio-fg disabled:text-studio-disabled disabled:hover:bg-transparent",
  // SIG-1697: due spaced-repetition reviews (amber = pending review in Courses).
  review:
    "border border-studio-warning-fg/30 bg-studio-warning-bg text-studio-warning-fg hover:bg-studio-hover-strong disabled:border-studio-border disabled:bg-studio-hover-strong disabled:text-studio-disabled disabled:hover:bg-studio-hover-strong",
  danger:
    "border border-studio-danger/40 bg-studio-danger/15 text-studio-danger hover:bg-studio-danger/25 disabled:border-studio-border disabled:bg-studio-hover-strong disabled:text-studio-disabled disabled:hover:bg-studio-hover-strong",
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: "h-7 gap-1.5 px-2.5 text-dense",
  md: "h-8 gap-1.5 px-3.5 text-body",
};

const ICON_SIZE_CLASSES: Record<IconButtonSize, string> = {
  sm: "size-6",
  md: "size-7",
  lg: "size-8",
};

/**
 * SIG-1697: the exact classes `Button` renders, exported so a `<Link>` CTA can
 * look identical to the Studio button without hand-styling (the Courses CTAs
 * used `bg-studio-accent`, whose white text is only 3.68:1 in dark mode).
 */
export function buttonClasses({
  variant = "secondary",
  size = "md",
  block,
  className = "",
}: {
  variant?: ButtonVariant;
  size?: ButtonSize;
  block?: boolean;
  className?: string;
} = {}): string {
  return `inline-flex items-center justify-center rounded-lg font-medium disabled:cursor-default ${VARIANT_CLASSES[variant]} ${SIZE_CLASSES[size]} ${block ? "w-full" : ""} ${className}`;
}

export function Button({
  variant = "secondary",
  size = "md",
  block,
  className = "",
  type = "button",
  ref,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  block?: boolean;
  ref?: Ref<HTMLButtonElement>;
  children: ReactNode;
}) {
  return (
    <button
      ref={ref}
      type={type}
      className={buttonClasses({ variant, size, block, className })}
      {...props}
    >
      {children}
    </button>
  );
}

export function IconButton({
  label,
  shortcut,
  active,
  size = "md",
  className = "",
  type = "button",
  ref,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string;
  ref?: Ref<HTMLButtonElement>;
  shortcut?: string;
  active?: boolean;
  size?: IconButtonSize;
  children: ReactNode;
}) {
  return (
    <button
      ref={ref}
      type={type}
      title={shortcut ? `${label} (${shortcut})` : label}
      aria-label={label}
      aria-pressed={active}
      className={`flex shrink-0 items-center justify-center rounded-md text-studio-fg hover:bg-studio-hover-strong disabled:cursor-default disabled:text-studio-disabled disabled:hover:bg-transparent ${
        ICON_SIZE_CLASSES[size]
      } ${active ? "bg-studio-hover-strong" : ""} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}
