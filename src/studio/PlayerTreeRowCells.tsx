"use client";

import { formatGameCount } from "@/src/i18n/format";
import type { SiteLocale } from "@/src/i18n/locale";
import { tPanels } from "@/src/i18n/studio-panel-strings";
import { ResultBar } from "./ui/ResultBar";

/** Same columns as the Base Xadrez Digital explorer rows. */
export const PLAYER_TREE_ROW_GRID = "grid grid-cols-[64px_minmax(0,1fr)_minmax(170px,220px)] items-center gap-3 px-3";

/**
 * A player-tree move row drawn like the explorer: the row's share as a faint
 * fill, the game count and share as text, and the result bar with its
 * percentages inside (wins · draws · losses from the player's side).
 */
export function PlayerTreeRowCells({ move, games, positionGames, white, draws, black, locale }: {
  move: string;
  games: number;
  positionGames: number;
  white: number;
  draws: number;
  black: number;
  locale: SiteLocale;
}) {
  const share = positionGames > 0 ? (100 * games) / positionGames : 0;
  return (
    <>
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 left-0"
        style={{ width: `${share}%`, background: "color-mix(in srgb, var(--studio-accent) 8%, transparent)" }}
      />
      <span className="relative font-semibold">{move}</span>
      <span className="relative flex min-w-0 items-center gap-2">
        <span className="w-11 shrink-0 text-right text-dense tabular-nums text-studio-fg">
          {formatGameCount(locale, games)}
        </span>
        <span className="w-9 shrink-0 text-right text-caption tabular-nums text-studio-faint">
          {share >= 1 ? `${Math.round(share)}%` : "<1%"}
        </span>
      </span>
      <span className="relative">
        <ResultBar
          white={white}
          draws={draws}
          black={black}
          label={tPanels(locale, "players.moveResults", { win: white, draw: draws, loss: black })}
        />
      </span>
    </>
  );
}
