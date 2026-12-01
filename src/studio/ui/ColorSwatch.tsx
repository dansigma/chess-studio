import type { ReactNode } from "react";

export type SwatchTone = "white" | "draw" | "black";

const TONE_CLASS: Record<SwatchTone, string> = {
  white: "bg-studio-win",
  draw: "bg-studio-draw",
  black: "bg-studio-result-black",
};

const SIZE_CLASS = {
  sm: "h-2 w-2 rounded-[2px]",
  md: "h-3.5 w-3.5 rounded-[3px]",
} as const;

export function ColorSwatch({
  tone,
  size = "sm",
  className = "",
}: {
  tone: SwatchTone;
  size?: keyof typeof SIZE_CLASS;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={`inline-block shrink-0 ring-1 ring-studio-border-strong ${SIZE_CLASS[size]} ${TONE_CLASS[tone]} ${className}`.trim()}
    />
  );
}

export function ColorLabel({
  tone,
  label,
  size = "sm",
  className = "",
}: {
  tone: SwatchTone;
  label: ReactNode;
  size?: keyof typeof SIZE_CLASS;
  className?: string;
}) {
  return (
    <span className={`inline-flex items-center gap-1 ${className}`.trim()}>
      <ColorSwatch tone={tone} size={size} />
      {label}
    </span>
  );
}

export { ColorLabel as LegendSwatch };
