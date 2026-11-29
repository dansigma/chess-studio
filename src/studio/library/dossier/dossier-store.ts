// SIG-1338: Library player dossier state. Deliberately separate from
// `library-store` (and not persisted): the dossier survives switching Library
// modes, and the open player is mirrored in the URL by `use-workspace-view-url`
// (SIG-1346). The other filters stay out of the address bar and localStorage.
import { DOSSIER_GAME_LIMITS } from "@/src/lib/players/dossier-download";
import { create } from "zustand";
import { DEFAULT_OVERVIEW_FILTERS, type OverviewFilters } from "@/src/lib/my-games/overview-filters";
import type { PlayerColorFilter, PlayerGame, PlayerHit } from "@/src/lib/player-types";

export type DossierState = {
  /** The player whose dossier is open; null shows the empty hint. */
  player: PlayerHit | null;
  filters: OverviewFilters;
  gameLimit: number;
  loadMore: () => void;
  /** SAN line of the selected opening (filled by the openings issue). */
  selectedLine: string[] | null;
  /** `openingGroupKey` of the selected opening (filled by the openings issue). */
  selectedOpening: string | null;
  /** Game opened from outside DossierGames (e.g. head-to-head list) in the shared preview. */
  previewGame: PlayerGame | null;
  openPlayer: (player: PlayerHit, color?: PlayerColorFilter) => void;
  closePlayer: () => void;
  setFilters: (filters: OverviewFilters) => void;
  selectOpening: (key: string, line: string[]) => void;
  clearOpening: () => void;
  setPreviewGame: (game: PlayerGame | null) => void;
};

export const useDossierStore = create<DossierState>((set) => ({
  player: null,
  filters: DEFAULT_OVERVIEW_FILTERS,
  gameLimit: DOSSIER_GAME_LIMITS[0],
  selectedLine: null,
  selectedOpening: null,
  previewGame: null,
  // A W/B chip on a search result opens the dossier already filtered by side.
  openPlayer: (player, color = "all") =>
    set({
      player,
      filters: { ...DEFAULT_OVERVIEW_FILTERS, color },
      gameLimit: DOSSIER_GAME_LIMITS[0],
      selectedLine: null,
      selectedOpening: null,
      previewGame: null,
    }),
  closePlayer: () =>
    set({
      player: null,
      filters: DEFAULT_OVERVIEW_FILTERS,
      gameLimit: DOSSIER_GAME_LIMITS[0],
      selectedLine: null,
      selectedOpening: null,
      previewGame: null,
    }),
  setFilters: (filters) => set((state) => ({
    filters,
    gameLimit: filters.color !== state.filters.color || filters.timeClass !== state.filters.timeClass
      ? DOSSIER_GAME_LIMITS[0]
      : state.gameLimit,
  })),
  loadMore: () => set((state) => ({
    gameLimit: DOSSIER_GAME_LIMITS.find((limit) => limit > state.gameLimit) ?? state.gameLimit,
  })),
  selectOpening: (key, line) => set({ selectedOpening: key, selectedLine: line }),
  clearOpening: () => set({ selectedOpening: null, selectedLine: null }),
  setPreviewGame: (previewGame) => set({ previewGame }),
}));
