// Preserve the open Library player and color in workspace links.
import { create } from "zustand";
import { DEFAULT_OVERVIEW_FILTERS, type OverviewFilters } from "@/src/lib/my-games/overview-filters";
import type { PlayerColorFilter, PlayerHit } from "@/src/lib/player-types";

type LinkedPlayerState = {
  player: PlayerHit | null;
  filters: OverviewFilters;
  prepare: boolean;
  openPlayer: (player: PlayerHit, color?: PlayerColorFilter, prepare?: boolean) => void;
  closePlayer: () => void;
  setFilters: (filters: OverviewFilters) => void;
};

export const useDossierStore = create<LinkedPlayerState>((set) => ({
  player: null,
  prepare: false,
  filters: DEFAULT_OVERVIEW_FILTERS,
  openPlayer: (player, color = "all", prepare = false) => set({ player, prepare, filters: { ...DEFAULT_OVERVIEW_FILTERS, color } }),
  closePlayer: () => set({ player: null, prepare: false, filters: DEFAULT_OVERVIEW_FILTERS }),
  setFilters: (filters) => set({ filters }),
}));
