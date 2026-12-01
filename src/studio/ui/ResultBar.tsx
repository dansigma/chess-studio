// SIG-1192: 12% squeezed labels like "14%" into slivers; below 18% the
// segment stays unlabeled (the aria-label still carries every share).
const MIN_LABEL_PERCENT = 18;

export function ResultBar({
  white,
  draws,
  black,
  perspective = "color",
  label,
  minLabelPercent = MIN_LABEL_PERCENT,
}: {
  white: number;
  draws: number;
  black: number;
  /**
   * "color" (default): White / Draw / Black, as in the explorer.
   * "player" (SIG-1304): wins / draws / losses for the player — `white` is
   * wins, `black` is losses. SIG-1308: same monochrome palette as the
   * explorer (light / grey / dark), not green / red. No in-bar labels (the
   * caller shows the counts).
   */
  perspective?: "color" | "player" | "player-colored";
  label?: string;
  /** Smallest segment that shows its %; wide bars (the Maia block) can label thinner segments. */
  minLabelPercent?: number;
}) {
  const total = Math.max(1, white + draws + black);
  const player = perspective !== "color";
  const segments = perspective === "player-colored"
    ? [
        { key: "win", value: white, className: "bg-green-700 text-white" },
        { key: "draws", value: draws, className: "bg-neutral-500 text-white" },
        { key: "loss", value: black, className: "bg-red-700 text-white" },
      ]
    : player
    ? [
        { key: "win", value: white, className: "bg-studio-win text-studio-loss" },
        { key: "draws", value: draws, className: "bg-studio-draw text-studio-loss" },
        { key: "loss", value: black, className: "bg-studio-result-black text-studio-win" },
      ]
    : [
    { key: "white", value: white, className: "bg-studio-win text-studio-loss" },
    { key: "draws", value: draws, className: "bg-studio-draw text-studio-loss" },
    { key: "black", value: black, className: "bg-studio-result-black text-studio-win" },
  ];
  return (
    <span
      className="flex h-[18px] overflow-hidden rounded-[5px] text-[10px] font-semibold leading-[18px] tabular-nums outline outline-1 outline-studio-border-strong"
      data-perspective={perspective}
      role={player ? "img" : undefined}
      aria-label={label ?? `White ${Math.round((white / total) * 100)}%, draw ${Math.round((draws / total) * 100)}%, Black ${Math.round((black / total) * 100)}%`}
    >
      {segments.map((segment) => {
        const percent = (segment.value / total) * 100;
        if (percent === 0) {
          return null;
        }
        return (
          <span
            key={segment.key}
            className={`overflow-hidden whitespace-nowrap text-center ${segment.className}`}
            data-segment={segment.key}
            style={{ width: `${percent}%` }}
          >
            {perspective !== "player" && percent >= minLabelPercent ? `${Math.round(percent)}%` : ""}
          </span>
        );
      })}
    </span>
  );
}
