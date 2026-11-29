// SIG-1338: Library player dossier state. Deliberately separate from
// `library-store` (and not persisted): the dossier survives switching Library
// modes, and the open player is mirrored in the URL by `use-workspace-view-url`
// (SIG-1346). The other filters stay out of the address bar and localStorage.
import { DOSSIER_GAME_LIMITS } from "@/src/lib/players/dossier-download";
import {
  loadJoinedAccounts,
  MAX_JOINED_ACCOUNTS,
  saveJoinedAccounts,
} from "@/src/lib/players/joined-players";
import { create } from "zustand";
import { DEFAULT_OVERVIEW_FILTERS, type OverviewFilters } from "@/src/lib/my-games/overview-filters";
import type { PlayerColorFilter, PlayerGame, PlayerHit, PlayerSource } from "@/src/lib/player-types";

export type DossierState = {
  /** The primary player whose dossier is open; null shows the empty hint. */
  player: PlayerHit | null;
  /** Additional accounts joined to `player` (up to `MAX_JOINED_ACCOUNTS - 1`). */
  joinedAccounts: PlayerHit[];
  /** Narrow all dossier sections to one source, or `"all"`. */
  sourceFilter: PlayerSource | "all";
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
  addJoinedAccount: (account: PlayerHit) => void;
  removeJoinedAccount: (accountId: string) => void;
  setSourceFilter: (source: PlayerSource | "all") => void;
  setFilters: (filters: OverviewFilters) => void;
  selectOpening: (key: string, line: string[]) => void;
  clearOpening: () => void;
  setPreviewGame: (game: PlayerGame | null) => void;
};

export const useDossierStore = create<DossierState>((set) => ({
  player: null,
  joinedAccounts: [],
  sourceFilter: "all",
  filters: DEFAULT_OVERVIEW_FILTERS,
  gameLimit: DOSSIER_GAME_LIMITS[0],
  selectedLine: null,
  selectedOpening: null,
  previewGame: null,
  // A W/B chip on a search result opens the dossier already filtered by side.
  openPlayer: (player, color = "all") => {
    const { primary, joined } = loadJoinedAccounts(player);
    set({
      player: primary,
      joinedAccounts: joined,
      sourceFilter: "all",
      filters: { ...DEFAULT_OVERVIEW_FILTERS, color },
      gameLimit: DOSSIER_GAME_LIMITS[0],
      selectedLine: null,
      selectedOpening: null,
      previewGame: null,
    });
  },
  closePlayer: () =>
    set({
      player: null,
      joinedAccounts: [],
      sourceFilter: "all",
      filters: DEFAULT_OVERVIEW_FILTERS,
      gameLimit: DOSSIER_GAME_LIMITS[0],
      selectedLine: null,
      selectedOpening: null,
      previewGame: null,
    }),
  addJoinedAccount: (account) =>
    set((state) => {
      if (!state.player) {
        return {};
      }
      if (account.id === state.player.id || state.joinedAccounts.some((item) => item.id === account.id)) {
        return {};
      }
      if (1 + state.joinedAccounts.length >= MAX_JOINED_ACCOUNTS) {
        return {};
      }
      const joinedAccounts = [...state.joinedAccounts, account];
      saveJoinedAccounts(state.player, joinedAccounts);
      return { joinedAccounts };
    }),
  removeJoinedAccount: (accountId) =>
    set((state) => {
      if (!state.player || accountId === state.player.id) {
        return {};
      }
      const joinedAccounts = state.joinedAccounts.filter((item) => item.id !== accountId);
      if (joinedAccounts.length === state.joinedAccounts.length) {
        return {};
      }
      saveJoinedAccounts(state.player, joinedAccounts);
      const keepSource =
        state.sourceFilter === "all" ||
        state.player.source === state.sourceFilter ||
        joinedAccounts.some((item) => item.source === state.sourceFilter);
      return {
        joinedAccounts,
        sourceFilter: keepSource ? state.sourceFilter : "all",
      };
    }),
  setSourceFilter: (sourceFilter) => set({ sourceFilter }),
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
