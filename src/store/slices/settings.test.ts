import assert from "node:assert/strict";
import test from "node:test";
import { clampDepth, clampLines, clampThreads } from "../../engine/stockfish-client.ts";
import { DEFAULT_EXPLORER_FILTERS } from "../../lib/explorer-filters.ts";
import {
  DEFAULT_SIDEBAR_WIDTH,
  MAX_SIDEBAR_WIDTH,
  MIN_SIDEBAR_WIDTH,
} from "../../studio/sidebar-width.ts";
import { emptyBoard, newId } from "./board-helpers.ts";
import { EXPLAIN_LOCALES } from "../../chess/explain/locale.ts";
import { SITE_LOCALES } from "../../i18n/locale.ts";
import {
  DEFAULT_SETTINGS,
  SETTINGS_KEY,
  type SettingsSlice,
} from "./settings.ts";
import { selectDirtyCount } from "./selectors.ts";
import { useStudioStore } from "../studio-store.ts";

// SIG-944: the settings actions moved out of studio-store.ts into this slice.
// These tests pin the move-invariant behaviour: the composer must still expose
// the same actions with the same clamping/merge semantics. Importing the store
// pulls in slices/files.ts, which reads localStorage at module init, so a
// Map-backed stub is installed after the import (node --test runs each file in
// its own process, so it cannot leak into other suites).
const storage = new Map<string, string>();

(globalThis as { window?: unknown }).window = {
  localStorage: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => {
      storage.set(key, String(value));
    },
    removeItem: (key: string) => {
      storage.delete(key);
    },
  },
};

function actions(): SettingsSlice {
  return useStudioStore.getState();
}

function resetSettings(): void {
  useStudioStore.setState({ settings: { ...DEFAULT_SETTINGS } });
}

test("toggles flip the matching settings field", () => {
  resetSettings();
  actions().toggleCoordinates();
  actions().toggleMoveSound();
  actions().toggleEvalBar();
  actions().toggleSidebar();
  actions().toggleClockTimes();
  const settings = useStudioStore.getState().settings;
  assert.equal(settings.showCoordinates, !DEFAULT_SETTINGS.showCoordinates);
  assert.equal(settings.moveSound, !DEFAULT_SETTINGS.moveSound);
  assert.equal(settings.showEvalBar, !DEFAULT_SETTINGS.showEvalBar);
  assert.equal(settings.sidebarCollapsed, !DEFAULT_SETTINGS.sidebarCollapsed);
  assert.equal(settings.showClockTimes, !DEFAULT_SETTINGS.showClockTimes);
});

test("move navigation controls default off and restore the persisted setting", async () => {
  resetSettings();
  try {
    assert.equal(DEFAULT_SETTINGS.showMoveNavBar, false);
    storage.set(SETTINGS_KEY, JSON.stringify({ showEvalBar: true }));
    actions().hydrateLocalSettings();
    assert.equal(useStudioStore.getState().settings.showMoveNavBar, false);

    actions().toggleMoveNavBar();
    assert.equal(useStudioStore.getState().settings.showMoveNavBar, true);
    const { persistSettings } = await import("../studio-store.ts");
    await persistSettings(useStudioStore.getState().settings);
    resetSettings();
    actions().hydrateLocalSettings();
    assert.equal(useStudioStore.getState().settings.showMoveNavBar, true);

    actions().toggleMoveNavBar();
    assert.equal(useStudioStore.getState().settings.showMoveNavBar, false);
  } finally {
    storage.delete(SETTINGS_KEY);
    resetSettings();
  }
});

test("toggleNotationDensity flips compact/normal", () => {
  resetSettings();
  actions().toggleNotationDensity();
  assert.equal(useStudioStore.getState().settings.notationDensity, "compact");
  actions().toggleNotationDensity();
  assert.equal(useStudioStore.getState().settings.notationDensity, "normal");
});

test("engine setters clamp through the stockfish helpers", () => {
  resetSettings();
  actions().setEngineDepth(999);
  actions().setMultiPv(999);
  actions().setEngineThreads(999);
  const settings = useStudioStore.getState().settings;
  assert.equal(settings.engineDepth, clampDepth(999));
  assert.equal(settings.multiPv, clampLines(999));
  assert.equal(settings.engineThreads, clampThreads(999));
});

test("setExplorerFilters shallow-merges the patch", () => {
  resetSettings();
  actions().setExplorerFilters({ minRating: 1800 });
  const filters = useStudioStore.getState().settings.explorerFilters;
  assert.equal(filters.minRating, 1800);
  assert.deepEqual(filters.speeds, DEFAULT_EXPLORER_FILTERS.speeds);
});

test("setSidebarWidth updates and clamps sidebar width", () => {
  resetSettings();
  actions().setSidebarWidth(320);
  assert.equal(useStudioStore.getState().settings.sidebarWidth, 320);

  actions().setSidebarWidth(100);
  assert.equal(useStudioStore.getState().settings.sidebarWidth, MIN_SIDEBAR_WIDTH);

  actions().setSidebarWidth(999);
  assert.equal(useStudioStore.getState().settings.sidebarWidth, MAX_SIDEBAR_WIDTH);

  actions().setSidebarWidth(NaN);
  assert.equal(useStudioStore.getState().settings.sidebarWidth, DEFAULT_SIDEBAR_WIDTH);
});

test("hydrateSettings merges only the persisted fields and clamps engine values", () => {
  resetSettings();
  useStudioStore.setState({
    settings: { ...DEFAULT_SETTINGS, colorScheme: "light", moveSound: true },
  });
  actions().hydrateSettings({
    boardTheme: "wood",
    engineDepth: 999,
    multiPv: 999,
    engineThreads: 999,
    sidebarWidth: 350,
  });
  const settings = useStudioStore.getState().settings;
  assert.equal(settings.boardTheme, "wood");
  assert.equal(settings.engineDepth, clampDepth(999));
  assert.equal(settings.multiPv, clampLines(999));
  assert.equal(settings.engineThreads, clampThreads(999));
  assert.equal(settings.sidebarWidth, 350);
  // local-only fields survive a remote hydrate.
  assert.equal(settings.colorScheme, "light");
  assert.equal(settings.moveSound, true);
});

test("hydrateLocalSettings reads the persisted settings key and restores sidebarWidth", () => {
  resetSettings();
  storage.set(
    SETTINGS_KEY,
    JSON.stringify({
      ...DEFAULT_SETTINGS,
      boardTheme: "wood",
      engineDepth: 20,
      sidebarWidth: 180,
    }),
  );
  actions().hydrateLocalSettings();
  const settings = useStudioStore.getState().settings;
  assert.equal(settings.boardTheme, "wood");
  assert.equal(settings.engineDepth, 20);
  assert.equal(settings.sidebarWidth, 180);
  storage.delete(SETTINGS_KEY);
});

test("moveSound defaults to off and respects the persisted value", () => {
  // SIG-951: fresh guests start silent; the user opts in from the View menu.
  assert.equal(DEFAULT_SETTINGS.moveSound, false);

  storage.delete(SETTINGS_KEY);
  resetSettings();
  actions().hydrateLocalSettings();
  assert.equal(useStudioStore.getState().settings.moveSound, false);

  for (const persisted of [true, false]) {
    storage.set(SETTINGS_KEY, JSON.stringify({ moveSound: persisted }));
    actions().hydrateLocalSettings();
    assert.equal(useStudioStore.getState().settings.moveSound, persisted);
  }

  storage.delete(SETTINGS_KEY);
  resetSettings();
});

test("hydrateLocalSettings clamps out-of-range persisted sidebarWidth", () => {
  resetSettings();
  storage.set(
    SETTINGS_KEY,
    JSON.stringify({
      ...DEFAULT_SETTINGS,
      sidebarWidth: 50,
    }),
  );
  actions().hydrateLocalSettings();
  assert.equal(useStudioStore.getState().settings.sidebarWidth, MIN_SIDEBAR_WIDTH);

  storage.set(
    SETTINGS_KEY,
    JSON.stringify({
      ...DEFAULT_SETTINGS,
      sidebarWidth: 900,
    }),
  );
  actions().hydrateLocalSettings();
  assert.equal(useStudioStore.getState().settings.sidebarWidth, MAX_SIDEBAR_WIDTH);
  storage.delete(SETTINGS_KEY);
});

test("toggleGamePreview off clears every preview board, on keeps them", () => {
  resetSettings();
  const previewA = { ...emptyBoard(), id: newId(), preview: true };
  const previewB = { ...emptyBoard(), id: newId(), preview: true };
  const pinned = { ...emptyBoard(), id: newId(), preview: false };
  useStudioStore.setState({ boards: [previewA, previewB, pinned], activeBoardId: previewA.id });

  actions().toggleGamePreview();
  const off = useStudioStore.getState();
  assert.equal(off.settings.gamePreviewEnabled, false);
  assert.deepEqual(off.boards.map((board) => board.preview), [false, false, false]);

  actions().toggleGamePreview();
  assert.equal(useStudioStore.getState().settings.gamePreviewEnabled, true);
});

test("pinPreviewBoard clears only the matching preview board", () => {
  resetSettings();
  const previewA = { ...emptyBoard(), id: newId(), preview: true };
  const previewB = { ...emptyBoard(), id: newId(), preview: true };
  useStudioStore.setState({ boards: [previewA, previewB], activeBoardId: previewA.id });

  actions().pinPreviewBoard(previewA.id);
  const boards = useStudioStore.getState().boards;
  assert.equal(boards.find((board) => board.id === previewA.id)?.preview, false);
  assert.equal(boards.find((board) => board.id === previewB.id)?.preview, true);
});

test("locale defaults to pt-br regardless of browser language and respects a valid persisted value (SIG-1709)", () => {
  // SIG-971: Game Review explanations follow the site locale (no separate
  // review locale). SIG-1709: fresh installs default to pt-BR even with an
  // en-US browser; only a valid persisted locale overrides it.
  const win = (globalThis as { window?: { navigator?: { language: string } } }).window;
  assert.ok(win);
  try {
    storage.delete(SETTINGS_KEY);
    win.navigator = { language: "pt-BR" };
    resetSettings();
    actions().hydrateLocalSettings();
    assert.equal(useStudioStore.getState().settings.locale, "pt-br");

    win.navigator = { language: "en-US" };
    actions().hydrateLocalSettings();
    assert.equal(useStudioStore.getState().settings.locale, "pt-br");

    storage.set(SETTINGS_KEY, JSON.stringify({ locale: "en" }));
    actions().hydrateLocalSettings();
    assert.equal(useStudioStore.getState().settings.locale, "en");

    storage.set(SETTINGS_KEY, JSON.stringify({ locale: "pt-br" }));
    actions().hydrateLocalSettings();
    assert.equal(useStudioStore.getState().settings.locale, "pt-br");

    // An unknown persisted value is ignored in favour of the pt-BR default.
    storage.set(SETTINGS_KEY, JSON.stringify({ locale: "klingon" }));
    win.navigator = { language: "en-US" };
    actions().hydrateLocalSettings();
    assert.equal(useStudioStore.getState().settings.locale, "pt-br");
  } finally {
    delete win.navigator;
    storage.delete(SETTINGS_KEY);
    resetSettings();
  }
});

test("game review explanations share the site locale list (single language setting)", () => {
  // SIG-971: Game Review has no separate language — the explain layer renders
  // in settings.locale, so its locale list must stay identical to the site list.
  assert.deepEqual([...EXPLAIN_LOCALES], [...SITE_LOCALES]);
});

test("setLocale updates the setting and remote hydration only accepts valid locales", () => {
  resetSettings();
  actions().setLocale("pt-br");
  assert.equal(useStudioStore.getState().settings.locale, "pt-br");
  actions().hydrateSettings({ locale: "en" });
  assert.equal(useStudioStore.getState().settings.locale, "en");
  actions().hydrateSettings({ locale: "xx" as never });
  assert.equal(useStudioStore.getState().settings.locale, "en");
  resetSettings();
});

test("engineSparkline defaults on, toggles, and respects the persisted value (SIG-1196)", () => {
  assert.equal(DEFAULT_SETTINGS.engineSparkline, true);
  resetSettings();
  actions().toggleEngineSparkline();
  assert.equal(useStudioStore.getState().settings.engineSparkline, false);

  for (const persisted of [true, false]) {
    storage.set(SETTINGS_KEY, JSON.stringify({ engineSparkline: persisted }));
    actions().hydrateLocalSettings();
    assert.equal(useStudioStore.getState().settings.engineSparkline, persisted);
  }

  storage.delete(SETTINGS_KEY);
  resetSettings();
});

test("pinPreviewBoard keeps the dirty flag so the next save pass picks it up (SIG-1228)", () => {
  resetSettings();
  const preview = { ...emptyBoard(), id: newId(), preview: true, dirty: true };
  useStudioStore.setState({ boards: [preview], activeBoardId: preview.id });
  assert.equal(selectDirtyCount(useStudioStore.getState()), 0);
  actions().pinPreviewBoard(preview.id);
  const pinned = useStudioStore.getState().boards[0];
  assert.equal(pinned.preview, false);
  assert.equal(pinned.dirty, true);
  assert.equal(selectDirtyCount(useStudioStore.getState()), 1);
});

test("puzzleSound defaults to on, toggles independently of moveSound, and persists (SIG-1422)", () => {
  assert.equal(DEFAULT_SETTINGS.puzzleSound, true);

  storage.delete(SETTINGS_KEY);
  resetSettings();
  actions().hydrateLocalSettings();
  assert.equal(useStudioStore.getState().settings.puzzleSound, true);
  assert.equal(useStudioStore.getState().settings.moveSound, false);

  actions().togglePuzzleSound();
  assert.equal(useStudioStore.getState().settings.puzzleSound, false);
  assert.equal(useStudioStore.getState().settings.moveSound, false);

  actions().toggleMoveSound();
  assert.equal(useStudioStore.getState().settings.moveSound, true);
  assert.equal(useStudioStore.getState().settings.puzzleSound, false);

  for (const persisted of [true, false]) {
    storage.set(SETTINGS_KEY, JSON.stringify({ puzzleSound: persisted, moveSound: !persisted }));
    actions().hydrateLocalSettings();
    assert.equal(useStudioStore.getState().settings.puzzleSound, persisted);
    assert.equal(useStudioStore.getState().settings.moveSound, !persisted);
  }

  storage.set(SETTINGS_KEY, JSON.stringify({ puzzleSound: "yes" }));
  actions().hydrateLocalSettings();
  assert.equal(useStudioStore.getState().settings.puzzleSound, true);

  storage.delete(SETTINGS_KEY);
  resetSettings();
});

test("round-trips training scope by color and ignores malformed stored fields", async () => {
  resetSettings();
  const variationFen = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -";
  const store = useStudioStore.getState();
  store.setTrainingScope("white", { variationFen, maxMove: 10 });
  store.setTrainingScope("black", { maxMove: 20 });
  const settings = useStudioStore.getState().settings;
  const { persistSettings } = await import("../studio-store.ts");
  await persistSettings(settings);
  resetSettings();
  store.hydrateLocalSettings();
  assert.deepEqual(useStudioStore.getState().settings.trainingScope, {
    white: { variationFen, maxMove: 10 },
    black: { maxMove: 20 },
  });

  storage.set(SETTINGS_KEY, JSON.stringify({
    trainingScope: { white: { variationFen: "garbage", maxMove: 15 }, black: { maxMove: "20" } },
  }));
  store.hydrateLocalSettings();
  assert.deepEqual(useStudioStore.getState().settings.trainingScope, { white: { maxMove: 15 } });
  storage.delete(SETTINGS_KEY);
});

test("material balance defaults to off and persists both toggle states", async () => {
  const { persistSettings } = await import("../studio-store.ts");
  resetSettings();
  try {
    for (const existing of [{}, { showMaterialBalance: "true" }]) {
      storage.set(SETTINGS_KEY, JSON.stringify(existing));
      actions().hydrateLocalSettings();
      assert.equal(useStudioStore.getState().settings.showMaterialBalance, false);
    }

    for (const enabled of [true, false]) {
      actions().toggleMaterialBalance();
      const { settings } = useStudioStore.getState();
      assert.equal(settings.showMaterialBalance, enabled);
      await persistSettings(settings);
      resetSettings();
      actions().hydrateLocalSettings();
      assert.equal(useStudioStore.getState().settings.showMaterialBalance, enabled);
    }
  } finally {
    storage.delete(SETTINGS_KEY);
    resetSettings();
  }
});

test("showClockTimes defaults off and persists as a local notation setting", async () => {
  try {
    for (const stored of [{}, { showClockTimes: "true" }]) {
      storage.set(SETTINGS_KEY, JSON.stringify(stored));
      actions().hydrateLocalSettings();
      assert.equal(useStudioStore.getState().settings.showClockTimes, false);
    }

    const { persistSettings } = await import("../studio-store.ts");
    for (const enabled of [true, false]) {
      actions().toggleClockTimes();
      assert.equal(useStudioStore.getState().settings.showClockTimes, enabled);
      await persistSettings(useStudioStore.getState().settings);
      resetSettings();
      actions().hydrateLocalSettings();
      assert.equal(useStudioStore.getState().settings.showClockTimes, enabled);
    }
  } finally {
    storage.delete(SETTINGS_KEY);
    resetSettings();
  }
});

test("Base Xadrez Digital and shared Explorer settings retain their own valid ratings and years", () => {
  resetSettings();
  actions().setExplorerFilters({ minRating: 1800 }, "xadrez-digital");
  actions().setExplorerFilters({ minRating: 2700 }, "lichess");
  assert.equal(useStudioStore.getState().settings.xdExplorerFilters.minRating, 0);
  assert.equal(useStudioStore.getState().settings.explorerFilters.minRating, 0);

  actions().setExplorerFilters({ minRating: 2700, sinceYear: 2010 }, "xadrez-digital");
  actions().setExplorerFilters({ minRating: 1800, sinceYear: 2000 }, "lichess");
  const { settings } = useStudioStore.getState();
  storage.set(SETTINGS_KEY, JSON.stringify(settings));
  try {
    actions().hydrateLocalSettings();
    assert.deepEqual(useStudioStore.getState().settings.xdExplorerFilters, settings.xdExplorerFilters);
    assert.deepEqual(useStudioStore.getState().settings.explorerFilters, settings.explorerFilters);
  } finally {
    storage.delete(SETTINGS_KEY);
  }
});

test("autoQueen defaults to off, ignores invalid values and toggles", () => {
  resetSettings();
  try {
    for (const existing of [{}, { autoQueen: "true" }]) {
      storage.set(SETTINGS_KEY, JSON.stringify(existing));
      actions().hydrateLocalSettings();
      assert.equal(useStudioStore.getState().settings.autoQueen, false);
    }
    storage.set(SETTINGS_KEY, JSON.stringify({ autoQueen: true }));
    actions().hydrateLocalSettings();
    assert.equal(useStudioStore.getState().settings.autoQueen, true);
    actions().toggleAutoQueen();
    assert.equal(useStudioStore.getState().settings.autoQueen, false);
  } finally {
    storage.delete(SETTINGS_KEY);
    resetSettings();
  }
});

test("textSize defaults to default, persists valid values and rejects invalid ones", () => {
  // SIG-1461
  assert.equal(DEFAULT_SETTINGS.textSize, "default");

  storage.delete(SETTINGS_KEY);
  resetSettings();
  actions().hydrateLocalSettings();
  assert.equal(useStudioStore.getState().settings.textSize, "default");

  for (const persisted of ["small", "large", "default"]) {
    storage.set(SETTINGS_KEY, JSON.stringify({ textSize: persisted }));
    actions().hydrateLocalSettings();
    assert.equal(useStudioStore.getState().settings.textSize, persisted);
  }

  storage.set(SETTINGS_KEY, JSON.stringify({ textSize: "huge" }));
  actions().hydrateLocalSettings();
  assert.equal(useStudioStore.getState().settings.textSize, "default");

  actions().setTextSize("large");
  assert.equal(useStudioStore.getState().settings.textSize, "large");

  storage.delete(SETTINGS_KEY);
  resetSettings();
});

test("defaults, validates and persists the Ask the Master level", async () => {
  const { persistSettings } = await import("../studio-store.ts");
  const store = useStudioStore.getState();
  try {
    assert.equal(DEFAULT_SETTINGS.askMasterLevel, "1600-2000");
    for (const value of [{}, { askMasterLevel: "expert" }, { askMasterLevel: null }]) {
      storage.set(SETTINGS_KEY, JSON.stringify(value));
      store.hydrateLocalSettings();
      assert.equal(useStudioStore.getState().settings.askMasterLevel, "1600-2000");
    }
    for (const level of ["u1600", "1600-2000", "2000+"] as const) {
      store.setAskMasterLevel(level);
      await persistSettings(useStudioStore.getState().settings);
      resetSettings();
      store.hydrateLocalSettings();
      assert.equal(useStudioStore.getState().settings.askMasterLevel, level);
    }
  } finally {
    storage.delete(SETTINGS_KEY);
    resetSettings();
  }
});

test("Maia settings restore from local persistence and default for older records", async () => {
  const { persistSettingsRecord } = await import("../../lib/studio-persistence.ts");
  try {
    storage.set(SETTINGS_KEY, JSON.stringify({ engineSparkline: false }));
    actions().hydrateLocalSettings();
    assert.equal(useStudioStore.getState().settings.maiaEnabled, false);
    assert.equal(useStudioStore.getState().settings.plentychessEnabled, false);
    assert.equal(useStudioStore.getState().settings.maiaElo, 2000);
    assert.equal(useStudioStore.getState().settings.maiaLines, 3);

    assert.equal(useStudioStore.getState().settings.maiaChancesMode, "classical");

    storage.set(SETTINGS_KEY, JSON.stringify({ maiaElo: 1500, maiaChancesMode: "unknown", plentychessEnabled: "yes" }));
    actions().hydrateLocalSettings();
    assert.equal(useStudioStore.getState().settings.maiaElo, 1800);
    assert.equal(useStudioStore.getState().settings.maiaChancesMode, "classical");
    assert.equal(useStudioStore.getState().settings.plentychessEnabled, false);

    actions().setMaiaEnabled(true);
    actions().setPlentychessEnabled(true);
    actions().setMaiaChancesMode("online");
    actions().setMaiaElo(1860);
    actions().setMaiaLines(9);
    await persistSettingsRecord(useStudioStore.getState().settings, null);
    resetSettings();
    actions().hydrateLocalSettings();
    assert.equal(useStudioStore.getState().settings.maiaEnabled, true);
    assert.equal(useStudioStore.getState().settings.plentychessEnabled, true);
    assert.equal(useStudioStore.getState().settings.maiaElo, 1800);
    assert.equal(useStudioStore.getState().settings.maiaLines, 5);
    assert.equal(useStudioStore.getState().settings.maiaChancesMode, "online");
  } finally {
    storage.delete(SETTINGS_KEY);
    resetSettings();
  }
});

test("xdIdentity saves, restores from local persistence, and sanitizes invalid values", async () => {
  const { persistSettingsRecord } = await import("../../lib/studio-persistence.ts");
  try {
    storage.set(SETTINGS_KEY, JSON.stringify({ xdIdentity: { id: " ", name: "Me" } }));
    actions().hydrateLocalSettings();
    assert.equal(useStudioStore.getState().settings.xdIdentity, null);

    actions().setXdIdentity({ id: "42", name: "Silva, Danilo" });
    await persistSettingsRecord(useStudioStore.getState().settings, null);
    resetSettings();
    actions().hydrateLocalSettings();
    assert.deepEqual(useStudioStore.getState().settings.xdIdentity, { id: "42", name: "Silva, Danilo" });

    actions().hydrateSettings({ xdIdentity: null });
    assert.equal(useStudioStore.getState().settings.xdIdentity, null);
  } finally {
    storage.delete(SETTINGS_KEY);
    resetSettings();
  }
});

test("PlentyChess depth, lines and threads clamp, persist, and migrate from Stockfish settings (SIG-1607)", async () => {
  const { persistSettingsRecord } = await import("../../lib/studio-persistence.ts");
  const { PLENTYCHESS_MAX_THREADS, plentychessThreads } = await import("../../engine/plentychess.ts");
  const { maxHardwareThreads } = await import("../../engine/stockfish-client.ts");
  try {
    // Migration: user without the new keys inherits Stockfish depth/lines and automatic thread split.
    storage.set(
      SETTINGS_KEY,
      JSON.stringify({ engineDepth: 22, multiPv: 4, engineThreads: 3 }),
    );
    actions().hydrateLocalSettings();
    const migrated = useStudioStore.getState().settings;
    assert.equal(migrated.plentychessDepth, 22);
    assert.equal(migrated.plentychessLines, 4);
    assert.equal(
      migrated.plentychessThreads,
      plentychessThreads(migrated.engineThreads, maxHardwareThreads()),
    );

    // Setters clamp to Stockfish depth/lines bounds and 1..PLENTYCHESS_MAX_THREADS.
    actions().setPlentychessDepth(999);
    actions().setPlentychessLines(999);
    actions().setPlentychessThreads(999);
    assert.equal(useStudioStore.getState().settings.plentychessDepth, clampDepth(999));
    assert.equal(useStudioStore.getState().settings.plentychessLines, clampLines(999));
    assert.equal(useStudioStore.getState().settings.plentychessThreads, PLENTYCHESS_MAX_THREADS);

    actions().setPlentychessDepth(1);
    actions().setPlentychessLines(0);
    actions().setPlentychessThreads(0);
    assert.equal(useStudioStore.getState().settings.plentychessDepth, clampDepth(1));
    assert.equal(useStudioStore.getState().settings.plentychessLines, clampLines(0));
    assert.equal(useStudioStore.getState().settings.plentychessThreads, 1);

    // Persisted values survive round-trip.
    actions().setPlentychessDepth(18);
    actions().setPlentychessLines(3);
    actions().setPlentychessThreads(6);
    await persistSettingsRecord(useStudioStore.getState().settings, null);
    resetSettings();
    actions().hydrateLocalSettings();
    const restored = useStudioStore.getState().settings;
    assert.equal(restored.plentychessDepth, 18);
    assert.equal(restored.plentychessLines, 3);
    assert.equal(restored.plentychessThreads, 6);
  } finally {
    storage.delete(SETTINGS_KEY);
    resetSettings();
  }
});
