// SIG-1346: preserve the player and colour from older Library player links.
import { create } from "zustand";
import { DEFAULT_OVERVIEW_FILTERS, type OverviewFilters } from "@/src/lib/my-games/overview-filters";
import type { PlayerColorFilter, PlayerHit } from "@/src/lib/player-types";

type LinkedPlayerState = {
  player: PlayerHit | null;
  filters: OverviewFilters;
  openPlayer: (player: PlayerHit, color?: PlayerColorFilter) => void;
  closePlayer: () => void;
  setFilters: (filters: OverviewFilters) => void;
};

export const useDossierStore = create<LinkedPlayerState>((set) => ({
  player: null,
  filters: DEFAULT_OVERVIEW_FILTERS,
  openPlayer: (player, color = "all") => set({ player, filters: { ...DEFAULT_OVERVIEW_FILTERS, color } }),
  closePlayer: () => set({ player: null, filters: DEFAULT_OVERVIEW_FILTERS }),
  setFilters: (filters) => set({ filters }),
}));
