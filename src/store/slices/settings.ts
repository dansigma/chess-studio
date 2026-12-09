import { clampMaiaElo, clampMaiaLines, isMaiaChancesMode, MAIA_DEFAULT_ELO, MAIA_DEFAULT_LINES } from "@/src/engine/maia/protocol";
import { validateFen } from "chess.js";
import { OTHER_LINES, TRAINING_DEPTHS, type Scope } from "@/src/chess/repertoire-scope";
import { DEFAULT_SITE_LOCALE, isSiteLocale } from "@/src/i18n/locale";
import { isBoardTheme } from "@/src/chess/board-themes";
import { isPieceSet } from "@/src/chess/piece-sets";
import { isMoveNotation } from "@/src/chess/move-notation";
import { isColorScheme } from "@/src/studio/color-scheme";
import { isNotationDensity } from "@/src/studio/notation-density";
import {
  DEFAULT_SIDEBAR_WIDTH,
  clampSidebarWidth,
} from "@/src/studio/sidebar-width";
import type { StateCreator } from "zustand";
import {
  clampDepth,
  clampLines,
  clampThreads,
  defaultEngineThreads,
  isEngineBuild,
  maxHardwareThreads,
} from "@/src/engine/stockfish-client";
import { PLENTYCHESS_MAX_THREADS, plentychessThreads } from "@/src/engine/plentychess";
import {
  DEFAULT_EXPLORER_FILTERS,
  XD_RATING_THRESHOLDS,
  readExplorerFilters,
} from "@/src/lib/explorer-filters";
import { DEFAULT_ASK_MASTER_LEVEL, isAskMasterLevel } from "@/src/lib/ask-master/level";
import { isTextSize } from "@/src/studio/text-size";
import type { XdIdentity } from "@/src/lib/prep/head-to-head";
import type { StudioSettings, StudioState } from "./types";
import { SETTINGS_KEY } from "../preferences-store";

// SIG-1729: the storage key lives in the light preferences store so public
// pages can read/write the persisted record without importing this slice
// (which pulls the engine clients and chess.js). Re-exported here so every
// existing `@/src/store/slices/settings` import keeps working.
export { SETTINGS_KEY };

export const DEFAULT_SETTINGS: StudioSettings = {
  trainingScope: {},
  showCoordinates: true,
  showEvalBar: true,
  showMoveNavBar: false,
  showMaterialBalance: false,
  autoQueen: false,
  boardTheme: "studio",
  pieceSet: "classic",
  moveNotation: "english",
  notationDensity: "normal",
  textSize: "default",
  showClockTimes: false,
  colorScheme: "dark",
  gamePreviewEnabled: true,
  engineDepth: 30,
  multiPv: 2,
  engineThreads: 1,
  engineBuild: "lite",
  sidebarCollapsed: false,
  sidebarWidth: DEFAULT_SIDEBAR_WIDTH,
  explorerFilters: DEFAULT_EXPLORER_FILTERS,
  xdExplorerFilters: DEFAULT_EXPLORER_FILTERS,
  askMasterLevel: DEFAULT_ASK_MASTER_LEVEL,
  moveSound: false,
  puzzleSound: true,
  engineSparkline: true,
  maiaEnabled: false,
  maiaElo: MAIA_DEFAULT_ELO,
  maiaChancesMode: "classical",
  maiaLines: MAIA_DEFAULT_LINES,
  plentychessEnabled: false,
  plentychessView: "inline",
  plentychessDepth: 30,
  plentychessLines: 2,
  plentychessThreads: 1,
  locale: DEFAULT_SITE_LOCALE,
  xdIdentity: null,
};

function clampPlentychessThreads(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.min(PLENTYCHESS_MAX_THREADS, Math.max(1, Math.round(value)));
}

function readScope(value: unknown): Scope | undefined {
  if (!value || typeof value !== "object") return undefined;
  const scope: Scope = {};
  if ("variationFen" in value && typeof value.variationFen === "string" &&
    (value.variationFen === OTHER_LINES || validateFen(`${value.variationFen} 0 1`).ok)) {
    scope.variationFen = value.variationFen;
  }
  if ("maxMove" in value) {
    const maxMove = TRAINING_DEPTHS.find((depth) => depth === value.maxMove);
    if (maxMove !== undefined) scope.maxMove = maxMove;
  }
  return Object.keys(scope).length ? scope : undefined;
}

function readTrainingScope(value: unknown): StudioSettings["trainingScope"] {
  if (!value || typeof value !== "object") return {};
  const white = readScope("white" in value ? value.white : undefined);
  const black = readScope("black" in value ? value.black : undefined);
  return { ...(white && { white }), ...(black && { black }) };
}

function readXdIdentity(value: unknown): XdIdentity | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (typeof record.id !== "string" || typeof record.name !== "string") return null;
  const id = record.id.trim();
  const name = record.name.trim();
  return id && name ? { id, name } : null;
}

export function loadLocalSettings(): StudioSettings {
  if (typeof window === "undefined") {
    return DEFAULT_SETTINGS;
  }
  try {
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    if (!raw) {
      // SIG-1709: no saved settings — the pt-BR default applies regardless of
      // the browser language.
      return { ...DEFAULT_SETTINGS };
    }
    const parsed = JSON.parse(raw) as Partial<StudioSettings>;
    const engineDepth =
      typeof parsed.engineDepth === "number"
        ? parsed.engineDepth
        : DEFAULT_SETTINGS.engineDepth;
    const multiPv =
      typeof parsed.multiPv === "number" ? parsed.multiPv : DEFAULT_SETTINGS.multiPv;
    const engineThreads =
      typeof parsed.engineThreads === "number"
        ? clampThreads(parsed.engineThreads)
        : defaultEngineThreads();
    return {
      trainingScope: readTrainingScope(parsed.trainingScope),
      showCoordinates:
        typeof parsed.showCoordinates === "boolean"
          ? parsed.showCoordinates
          : DEFAULT_SETTINGS.showCoordinates,
      showEvalBar:
        typeof parsed.showEvalBar === "boolean"
          ? parsed.showEvalBar
          : DEFAULT_SETTINGS.showEvalBar,
      showMoveNavBar:
        typeof parsed.showMoveNavBar === "boolean"
          ? parsed.showMoveNavBar
          : DEFAULT_SETTINGS.showMoveNavBar,
      boardTheme: isBoardTheme(parsed.boardTheme)
        ? parsed.boardTheme
        : DEFAULT_SETTINGS.boardTheme,
      showMaterialBalance:
        typeof parsed.showMaterialBalance === "boolean"
          ? parsed.showMaterialBalance
          : DEFAULT_SETTINGS.showMaterialBalance,
      autoQueen:
        typeof parsed.autoQueen === "boolean" ? parsed.autoQueen : DEFAULT_SETTINGS.autoQueen,
      pieceSet: isPieceSet(parsed.pieceSet) ? parsed.pieceSet : DEFAULT_SETTINGS.pieceSet,
      moveNotation: isMoveNotation(parsed.moveNotation)
        ? parsed.moveNotation
        : DEFAULT_SETTINGS.moveNotation,
      notationDensity: isNotationDensity(parsed.notationDensity)
        ? parsed.notationDensity
        : DEFAULT_SETTINGS.notationDensity,
      textSize: isTextSize(parsed.textSize) ? parsed.textSize : DEFAULT_SETTINGS.textSize,
      showClockTimes:
        typeof parsed.showClockTimes === "boolean"
          ? parsed.showClockTimes
          : DEFAULT_SETTINGS.showClockTimes,
      colorScheme: isColorScheme(parsed.colorScheme)
        ? parsed.colorScheme
        : DEFAULT_SETTINGS.colorScheme,
      gamePreviewEnabled:
        typeof parsed.gamePreviewEnabled === "boolean"
          ? parsed.gamePreviewEnabled
          : DEFAULT_SETTINGS.gamePreviewEnabled,
      engineDepth,
      multiPv,
      engineThreads,
      engineBuild: isEngineBuild(parsed.engineBuild) ? parsed.engineBuild : DEFAULT_SETTINGS.engineBuild,
      sidebarCollapsed:
        typeof parsed.sidebarCollapsed === "boolean"
          ? parsed.sidebarCollapsed
          : DEFAULT_SETTINGS.sidebarCollapsed,
      sidebarWidth:
        typeof parsed.sidebarWidth === "number"
          ? clampSidebarWidth(parsed.sidebarWidth)
          : DEFAULT_SETTINGS.sidebarWidth,
      explorerFilters: readExplorerFilters(parsed.explorerFilters),
      xdExplorerFilters: readExplorerFilters(parsed.xdExplorerFilters, XD_RATING_THRESHOLDS),
      askMasterLevel: isAskMasterLevel(parsed.askMasterLevel) ? parsed.askMasterLevel : DEFAULT_ASK_MASTER_LEVEL,
      moveSound: typeof parsed.moveSound === "boolean" ? parsed.moveSound : DEFAULT_SETTINGS.moveSound,
      puzzleSound: typeof parsed.puzzleSound === "boolean" ? parsed.puzzleSound : DEFAULT_SETTINGS.puzzleSound,
      engineSparkline:
        typeof parsed.engineSparkline === "boolean" ? parsed.engineSparkline : DEFAULT_SETTINGS.engineSparkline,
      maiaEnabled: typeof parsed.maiaEnabled === "boolean" ? parsed.maiaEnabled : DEFAULT_SETTINGS.maiaEnabled,
      maiaElo: clampMaiaElo(parsed.maiaElo),
      maiaChancesMode: isMaiaChancesMode(parsed.maiaChancesMode)
        ? parsed.maiaChancesMode
        : DEFAULT_SETTINGS.maiaChancesMode,
      maiaLines: clampMaiaLines(parsed.maiaLines),
      plentychessEnabled:
        typeof parsed.plentychessEnabled === "boolean"
          ? parsed.plentychessEnabled
          : DEFAULT_SETTINGS.plentychessEnabled,
      plentychessView: parsed.plentychessView === "tab" ? "tab" : DEFAULT_SETTINGS.plentychessView,
      plentychessDepth:
        typeof parsed.plentychessDepth === "number" && Number.isFinite(parsed.plentychessDepth)
          ? clampDepth(parsed.plentychessDepth)
          : clampDepth(engineDepth),
      plentychessLines:
        typeof parsed.plentychessLines === "number" && Number.isFinite(parsed.plentychessLines)
          ? clampLines(parsed.plentychessLines)
          : clampLines(multiPv),
      plentychessThreads:
        typeof parsed.plentychessThreads === "number" && Number.isFinite(parsed.plentychessThreads)
          ? clampPlentychessThreads(parsed.plentychessThreads)
          : clampPlentychessThreads(plentychessThreads(engineThreads, maxHardwareThreads())),
      locale: isSiteLocale(parsed.locale) ? parsed.locale : DEFAULT_SITE_LOCALE,
      xdIdentity: readXdIdentity(parsed.xdIdentity),
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export type SettingsSlice = Pick<
  StudioState,
  | "setTrainingScope"
  | "toggleCoordinates"
  | "toggleMoveSound"
  | "togglePuzzleSound"
  | "toggleEngineSparkline"
  | "setMaiaEnabled"
  | "setPlentychessEnabled"
  | "setPlentychessView"
  | "setPlentychessDepth"
  | "setPlentychessLines"
  | "setPlentychessThreads"
  | "setMaiaElo"
  | "setMaiaChancesMode"
  | "setMaiaLines"
  | "toggleEvalBar"
  | "toggleMoveNavBar"
  | "toggleMaterialBalance"
  | "toggleAutoQueen"
  | "toggleGamePreview"
  | "pinPreviewBoard"
  | "setBoardTheme"
  | "setPieceSet"
  | "setMoveNotation"
  | "setNotationDensity"
  | "setTextSize"
  | "toggleClockTimes"
  | "setLocale"
  | "toggleNotationDensity"
  | "setColorScheme"
  | "setEngineDepth"
  | "setMultiPv"
  | "setEngineThreads"
  | "setEngineBuild"
  | "toggleSidebar"
  | "setSidebarWidth"
  | "setExplorerFilters"
  | "setAskMasterLevel"
  | "setXdIdentity"
  | "hydrateLocalSettings"
  | "hydrateSettings"
>;

// SIG-944: settings state/actions used to live inline in studio-store.ts. The
// store still owns the `settings` field itself (it spreads this slice alongside
// the others); this module owns every action that mutates it.
export const createSettingsSlice: StateCreator<StudioState, [], [], SettingsSlice> = (set, get) => ({
  setTrainingScope: (color, scope) => {
    get().stopTraining();
    set((state) => ({
      settings: {
        ...state.settings,
        trainingScope: { ...state.settings.trainingScope, [color]: readScope(scope) ?? {} },
      },
    }));
  },
  toggleCoordinates: () => {
    set((state) => ({
      settings: {
        ...state.settings,
        showCoordinates: !state.settings.showCoordinates,
      },
    }));
  },
  toggleMoveSound: () => {
    set((state) => ({
      settings: {
        ...state.settings,
        moveSound: !state.settings.moveSound,
      },
    }));
  },
  togglePuzzleSound: () => {
    set((state) => ({
      settings: {
        ...state.settings,
        puzzleSound: !state.settings.puzzleSound,
      },
    }));
  },
  toggleEngineSparkline: () => {
    set((state) => ({
      settings: {
        ...state.settings,
        engineSparkline: !state.settings.engineSparkline,
      },
    }));
  },
  setMaiaEnabled: (maiaEnabled) => {
    set((state) => ({ settings: { ...state.settings, maiaEnabled } }));
  },
  setPlentychessEnabled: (plentychessEnabled) => {
    set((state) => ({ settings: { ...state.settings, plentychessEnabled } }));
  },
  setPlentychessView: (plentychessView) => {
    if (plentychessView !== "inline" && plentychessView !== "tab") return;
    set((state) => ({ settings: { ...state.settings, plentychessView } }));
  },
  setPlentychessDepth: (plentychessDepth) => {
    set((state) => ({
      settings: { ...state.settings, plentychessDepth: clampDepth(plentychessDepth) },
    }));
  },
  setPlentychessLines: (plentychessLines) => {
    set((state) => ({
      settings: { ...state.settings, plentychessLines: clampLines(plentychessLines) },
    }));
  },
  setPlentychessThreads: (plentychessThreads) => {
    set((state) => ({
      settings: {
        ...state.settings,
        plentychessThreads: clampPlentychessThreads(plentychessThreads),
      },
    }));
  },
  setMaiaElo: (elo) => {
    set((state) => ({ settings: { ...state.settings, maiaElo: clampMaiaElo(elo) } }));
  },
  setMaiaChancesMode: (maiaChancesMode) => {
    if (!isMaiaChancesMode(maiaChancesMode)) return;
    set((state) => ({ settings: { ...state.settings, maiaChancesMode } }));
  },
  setMaiaLines: (lines) => {
    set((state) => ({ settings: { ...state.settings, maiaLines: clampMaiaLines(lines) } }));
  },
  toggleMaterialBalance: () => {
    set((state) => ({
      settings: { ...state.settings, showMaterialBalance: !state.settings.showMaterialBalance },
    }));
  },
  toggleAutoQueen: () => {
    set((state) => ({
      settings: { ...state.settings, autoQueen: !state.settings.autoQueen },
    }));
  },
  toggleEvalBar: () => {
    set((state) => ({
      settings: {
        ...state.settings,
        showEvalBar: !state.settings.showEvalBar,
      },
    }));
  },
  toggleMoveNavBar: () => {
    set((state) => ({
      settings: { ...state.settings, showMoveNavBar: !state.settings.showMoveNavBar },
    }));
  },
  toggleGamePreview: () => {
    set((state) => {
      const enabled = !state.settings.gamePreviewEnabled;
      return {
        settings: { ...state.settings, gamePreviewEnabled: enabled },
        boards: enabled
          ? state.boards
          : state.boards.map((board) => (board.preview ? { ...board, preview: false } : board)),
      };
    });
  },
  pinPreviewBoard: (id) => {
    set((state) => ({
      boards: state.boards.map((board) =>
        board.id === id && board.preview ? { ...board, preview: false } : board,
      ),
    }));
  },
  setBoardTheme: (boardTheme) => {
    set((state) => ({ settings: { ...state.settings, boardTheme } }));
  },
  setPieceSet: (pieceSet) => {
    set((state) => ({ settings: { ...state.settings, pieceSet } }));
  },
  setMoveNotation: (moveNotation) => {
    set((state) => ({ settings: { ...state.settings, moveNotation } }));
  },
  setNotationDensity: (notationDensity) => {
    set((state) => ({ settings: { ...state.settings, notationDensity } }));
  },
  setTextSize: (textSize) => {
    set((state) => ({ settings: { ...state.settings, textSize } }));
  },
  toggleClockTimes: () => {
    set((state) => ({
      settings: { ...state.settings, showClockTimes: !state.settings.showClockTimes },
    }));
  },
  setLocale: (locale) => {
    set((state) => ({ settings: { ...state.settings, locale } }));
  },
  toggleNotationDensity: () => {
    set((state) => ({
      settings: {
        ...state.settings,
        notationDensity: state.settings.notationDensity === "compact" ? "normal" : "compact",
      },
    }));
  },
  setColorScheme: (colorScheme) => {
    set((state) => ({ settings: { ...state.settings, colorScheme } }));
  },
  setEngineDepth: (engineDepth) => {
    set((state) => ({
      settings: { ...state.settings, engineDepth: clampDepth(engineDepth) },
    }));
  },
  setMultiPv: (multiPv) => {
    set((state) => ({
      settings: { ...state.settings, multiPv: clampLines(multiPv) },
    }));
  },
  setEngineThreads: (engineThreads) => {
    set((state) => ({
      settings: { ...state.settings, engineThreads: clampThreads(engineThreads) },
    }));
  },
  setEngineBuild: (engineBuild) => {
    set((state) => ({ settings: { ...state.settings, engineBuild } }));
  },
  toggleSidebar: () =>
    set((state) => ({
      settings: {
        ...state.settings,
        sidebarCollapsed: !state.settings.sidebarCollapsed,
      },
    })),
  setSidebarWidth: (sidebarWidth) =>
    set((state) => ({
      settings: {
        ...state.settings,
        sidebarWidth: clampSidebarWidth(sidebarWidth),
      },
    })),
  setExplorerFilters: (patch, source) => {
    const xd = source === "xadrez-digital";
    const key = xd ? "xdExplorerFilters" : "explorerFilters";
    set((state) => ({
      settings: {
        ...state.settings,
        [key]: readExplorerFilters({ ...state.settings[key], ...patch }, xd ? XD_RATING_THRESHOLDS : undefined),
      },
    }));
  },
  setAskMasterLevel: (askMasterLevel) => {
    set((state) => ({ settings: { ...state.settings, askMasterLevel } }));
  },
  setXdIdentity: (xdIdentity) => {
    set((state) => ({ settings: { ...state.settings, xdIdentity: readXdIdentity(xdIdentity) } }));
  },
  hydrateLocalSettings: () => {
    set({ settings: loadLocalSettings() });
  },
  hydrateSettings: (partial) => {
    set((state) => ({
      settings: {
        ...state.settings,
        ...(partial.showCoordinates !== undefined
          ? { showCoordinates: partial.showCoordinates }
          : {}),
        ...(partial.showEvalBar !== undefined ? { showEvalBar: partial.showEvalBar } : {}),
        ...(partial.boardTheme !== undefined ? { boardTheme: partial.boardTheme } : {}),
        ...(partial.pieceSet !== undefined ? { pieceSet: partial.pieceSet } : {}),
        ...(partial.moveNotation !== undefined ? { moveNotation: partial.moveNotation } : {}),
        ...(partial.notationDensity !== undefined
          ? { notationDensity: partial.notationDensity }
          : {}),
        ...(partial.gamePreviewEnabled !== undefined
          ? { gamePreviewEnabled: partial.gamePreviewEnabled }
          : {}),
        ...(isSiteLocale(partial.locale) ? { locale: partial.locale } : {}),
        ...(partial.engineDepth !== undefined ? { engineDepth: clampDepth(partial.engineDepth) } : {}),
        ...(partial.multiPv !== undefined ? { multiPv: clampLines(partial.multiPv) } : {}),
        ...(partial.engineThreads !== undefined
          ? { engineThreads: clampThreads(partial.engineThreads) }
          : {}),
        ...(partial.plentychessDepth !== undefined
          ? { plentychessDepth: clampDepth(partial.plentychessDepth) }
          : {}),
        ...(partial.plentychessLines !== undefined
          ? { plentychessLines: clampLines(partial.plentychessLines) }
          : {}),
        ...(partial.plentychessThreads !== undefined
          ? { plentychessThreads: clampPlentychessThreads(partial.plentychessThreads) }
          : {}),
        ...(partial.sidebarWidth !== undefined
          ? { sidebarWidth: clampSidebarWidth(partial.sidebarWidth) }
          : {}),
        ...(partial.xdIdentity !== undefined ? { xdIdentity: readXdIdentity(partial.xdIdentity) } : {}),
      },
    }));
  },
});
