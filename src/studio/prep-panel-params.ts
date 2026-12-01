import type { OverviewFilters } from "@/src/lib/my-games/overview-filters";
import type { PlayerHit } from "@/src/lib/player-types";
import type { PrepSide } from "@/src/lib/prep/repertoire-coverage";
import { parsePlayerPanelParams } from "./player-panel-params";

export type PrepPanelParams = {
  accounts: readonly PlayerHit[];
  opponentColor: PrepSide;
  displayName: string;
  filters: OverviewFilters;
  gameLimit: number;
};

export function parsePrepPanelParams(raw: unknown): PrepPanelParams | null {
  if (!raw || typeof raw !== "object") return null;
  const { accounts, opponentColor, displayName, filters, gameLimit } = raw as Partial<PrepPanelParams>;
  if (!Array.isArray(accounts) || (opponentColor !== "white" && opponentColor !== "black") ||
      typeof displayName !== "string" || typeof gameLimit !== "number" || !Number.isSafeInteger(gameLimit) ||
      gameLimit <= 0 || !filters || typeof filters.timeClass !== "string") return null;
  const { preset, timeClass } = filters;
  if (preset !== "all" && preset !== "m1" && preset !== "m3" && preset !== "m6" && preset !== "m12") return null;
  const validAccounts = accounts.flatMap(account => {
    const { player } = parsePlayerPanelParams({ player: account });
    return player ? [player] : [];
  });
  return validAccounts.length ? {
    accounts: validAccounts, opponentColor, displayName, gameLimit, filters: { preset, timeClass, color: opponentColor },
  } : null;
}
