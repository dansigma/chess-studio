import type { DockviewApi } from "dockview-react";
import type { DockviewMessages } from "dockview-core";
import { persistDockLayout, selectActiveBoard, useStudioStore } from "@/src/store/studio-store";
import type { SiteLocale } from "@/src/i18n/locale.ts";
import { tPanels, type StudioPanelStringKey } from "@/src/i18n/studio-panel-strings.ts";
import { tStudioChrome } from "@/src/i18n/studio-chrome-strings.ts";
import {
  currentDockLayoutEpoch,
  DOCK_LAYOUT_VERSION,
  isBoardPanelId,
  isExplorerPanelId,
  isPlayerPanelId,
  isPlayerGamesPanelId,
  sanitizeDockLayout,
  type DockLayoutSnapshot,
  type DockPresetId,
} from "./dock-layout";
import type { PrepPanelParams } from "./prep-panel-params";
import { parsePlayerPanelParams, type PlayerPanelParams } from "./player-panel-params";
import { isExplorerSource, explorerSourceTitle, type ExplorerSource } from "@/src/lib/explorer-types";
import { supportsPlentyChess } from "@/src/engine/plentychess";

export type StudioPanelId =
  | "engine"
  | "plentychess"
  | "evalGraph"
  | "review"
  | "insights"
  | "notation"
  | "repertoire"
  | "explorer"
  | "games"
  | "fileGames"
  | "positionSearch"
  | "myStats"
  | "opponentPrep"
  | "prepWeapons";

const BOARD_TITLE: Record<SiteLocale, string> = {
  en: "Board",
  "pt-br": "Tabuleiro",
};

/**
 * Localized per-board title. The stored default title "Board" (and an empty
 * one) is a sentinel localized at display time; any other title is shown as is.
 * SIG-1752: a board created from the clipboard carries the source name as its
 * stored title; both stored forms ("Clipboard" created in English and
 * "Área de transferência" created in pt-BR) are sentinels too, resolved to
 * the current locale here — tabs, the sidebar and the suggested `.pgn`
 * filename all display through this helper, and stored titles are never
 * rewritten.
 */
export function boardTitle(locale: SiteLocale, title: string): string {
  if (!title || title === "Board") {
    return BOARD_TITLE[locale];
  }
  if (
    title === tStudioChrome("en", "chrome.file.clipboardSource") ||
    title === tStudioChrome("pt-br", "chrome.file.clipboardSource")
  ) {
    return tStudioChrome(locale, "chrome.file.clipboardSource");
  }
  return title;
}

/**
 * SIG-1752: dockview's own assistive-technology strings (live-region
 * announcements such as "Engine opened", and the core tab close button),
 * localized per locale. The keyboard-docking `move*` narration is not
 * overridden: keyboard navigation stays off, so those strings never speak.
 */
export function dockviewMessages(locale: SiteLocale): Partial<DockviewMessages> {
  return {
    panelOpened: (title) => tStudioChrome(locale, "chrome.dock.panelOpened", { title }),
    panelClosed: (title) => tStudioChrome(locale, "chrome.dock.panelClosed", { title }),
    groupMaximized: (title) => tStudioChrome(locale, "chrome.dock.groupMaximized", { title }),
    groupRestored: (title) => tStudioChrome(locale, "chrome.dock.groupRestored", { title }),
    groupFloated: (title) => tStudioChrome(locale, "chrome.dock.groupFloated", { title }),
    groupDocked: (title) => tStudioChrome(locale, "chrome.dock.groupDocked", { title }),
    groupPoppedOut: (title) => tStudioChrome(locale, "chrome.dock.groupPoppedOut", { title }),
    closeTab: (title) => tStudioChrome(locale, "chrome.dock.closeTab", { title }),
    closeTabPlain: () => tStudioChrome(locale, "chrome.dock.closeTabPlain"),
  };
}

/**
 * SIG-1197: tab titles per board id, with " · 2", " · 3"… on repeats in
 * board order, so two "Joe_Riau vs Skillfulness" tabs can be told apart.
 */
export function dedupedBoardTitles(
  locale: SiteLocale,
  boards: ReadonlyArray<{ id: string; title: string }>,
): Map<string, string> {
  const seen = new Map<string, number>();
  const titles = new Map<string, string>();
  for (const board of boards) {
    const base = boardTitle(locale, board.title);
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    titles.set(board.id, count === 1 ? base : `${base} · ${count}`);
  }
  return titles;
}

const STATIC_PANEL_KEYS: Record<StudioPanelId, StudioPanelStringKey> = {
  engine: "panels.engine",
  plentychess: "panels.plentychess",
  evalGraph: "panels.evalGraph",
  review: "panels.review",
  insights: "panels.insights",
  notation: "panels.notation",
  repertoire: "panels.repertoire",
  explorer: "panels.explorer",
  games: "panels.games",
  fileGames: "panels.fileGames",
  positionSearch: "panels.positionSearch",
  myStats: "panels.myStats",
  opponentPrep: "panels.opponentPrep",
  prepWeapons: "panels.prepWeapons",
};

/** Localized tab title for a static dock panel (player panels handled separately). */
export function panelTitleForId(locale: SiteLocale, id: StudioPanelId): string {
  return tPanels(locale, STATIC_PANEL_KEYS[id]);
}

/** Localized player-games tab title for a display name. */
export function playerGamesTitle(locale: SiteLocale, title: string): string {
  return tPanels(locale, "panels.playerGames", { title });
}

/** Localized player-explorer tab title (display name passes through). */
export function playerExplorerTitle(locale: SiteLocale, title: string): string {
  return tPanels(locale, "panels.playerExplorer", { title });
}

export function boardPanelId(boardId: string): string {
  return `board:${boardId}`;
}

export function boardIdFromPanelId(panelId: string): string | null {
  if (!isBoardPanelId(panelId)) {
    return null;
  }
  return panelId.slice("board:".length);
}

// SIG-907: first board panel, used as the same-group sibling anchor.
export function firstBoardPanel(api: DockviewApi) {
  const panels = api.panels;
  for (const panel of panels) {
    if (isBoardPanelId(panel.id)) {
      return panel;
    }
  }
  return undefined;
}

// SIG-908: per-explorer panels are `explorer:<uid>` sharing contentComponent
// "explorer". The uid is opaque; the panel's source travels in dockview
// params so the header dropdown can change it without renaming the panel.
export function explorerPanelId(explorerUid: string): string {
  return `explorer:${explorerUid}`;
}

export function explorerIdFromPanelId(panelId: string): string | null {
  if (!isExplorerPanelId(panelId)) {
    return null;
  }
  return panelId.slice("explorer:".length);
}

export function firstExplorerPanel(api: DockviewApi) {
  for (const panel of api.panels) {
    if (isExplorerPanelId(panel.id)) {
      return panel;
    }
  }
  return undefined;
}

// Resolves the tab title for an explorer panel's source against the current
// library snapshot. Called at open/title-sync time (not render). Accepts an
// explicit snapshot so StudioDock title-sync can reuse its subscribed state;
// defaults to the store when omitted (open/persist paths).
export function explorerTitleForSource(
  source: ExplorerSource,
  databases: Array<{ id: string; name: string }> = useStudioStore.getState().files.databases,
  locale: SiteLocale = "en",
): string {
  return explorerSourceTitle(source, databases, locale);
}

// SIG-908: open (or focus) an `explorer:<uid>` panel side by side. The uid is
// opaque; the panel's source travels in dockview params so the header dropdown
// can change it without renaming the panel. Placement mirrors openBoardPanel:
// sibling `explorer:*` to the right, else the legacy bare explorer / notation
// group. A caller-supplied uid (tests) keeps id generation out of the dock.
export function openExplorerPanel(source?: ExplorerSource, explorerUid?: string): void {
  if (!dockApi) {
    return;
  }
  const locale = currentLocale();
  const effective = source ?? useStudioStore.getState().databaseSource;
  const uid = explorerUid ?? crypto.randomUUID().slice(0, 8);
  const id = explorerPanelId(uid);
  const existing = dockApi.getPanel(id);
  if (existing) {
    existing.api.setActive();
    return;
  }
  const sibling = firstExplorerPanel(dockApi) ?? dockApi.getPanel("explorer") ?? dockApi.getPanel("notation");
  dockApi.addPanel({
    id,
    component: "explorer",
    title: explorerTitleForSource(effective, useStudioStore.getState().files.databases, locale),
    params: { explorerId: uid, source: effective },
    position: sibling ? { referencePanel: sibling.id, direction: "right" } : undefined,
  });
}

/**
 * SIG-1746: View → Open panel → Explorer reveals the Explorer as a tab instead
 * of splitting a new column to its right (which shrank the board). An existing
 * bare or dynamic explorer is activated; only when the layout has none is the
 * bare panel opened, as a tab in an existing group (see openStudioPanel). The
 * in-panel duplicate button still opens a side-by-side explorer via
 * openExplorerPanel — that split stays an explicit choice.
 */
export function openExplorerTab(): void {
  if (!dockApi) {
    return;
  }
  const existing = dockApi.getPanel("explorer") ?? firstExplorerPanel(dockApi);
  if (existing) {
    existing.api.setActive();
    return;
  }
  openStudioPanel("explorer");
}

/**
 * SIG-1746: one-time upgrade for layouts saved before the Explorer joined the
 * default layout. Adds the bare Explorer as an inactive tab next to Notation
 * (else Engine, else Games) when the layout has no explorer at all; the caller
 * marks it ensured so closing the tab later sticks.
 */
export function ensureExplorerTab(api: DockviewApi): void {
  if (api.getPanel("explorer") ?? firstExplorerPanel(api)) {
    return;
  }
  const reference = api.getPanel("notation") ?? api.getPanel("engine") ?? api.getPanel("games");
  if (!reference) {
    return;
  }
  api.addPanel({
    id: "explorer",
    component: "explorer",
    title: explorerTitleForSource(
      useStudioStore.getState().databaseSource,
      useStudioStore.getState().files.databases,
      currentLocale(),
    ),
    inactive: true,
    position: { referencePanel: reference.id },
  });
}

/**
 * SIG-1746 (OCR): restoring a legacy (previous-version) layout upgrades it
 * with the Explorer tab. Tied to the snapshot's migration marker, not the
 * global ensured flag — applying an unrelated preset first (which sets that
 * flag) must not suppress the upgrade when a legacy saved layout is restored
 * later. ensureExplorerTab is idempotent, so re-restoring stays safe.
 */
export function ensureMigratedExplorerTab(api: DockviewApi, snapshot: DockLayoutSnapshot): void {
  if (snapshot.migratedFrom) {
    ensureExplorerTab(api);
  }
}

/** Brings an Explorer forward, opening one only when the layout has none. */
export function revealExplorerPanel(source?: ExplorerSource): void {
  if (!dockApi) return;
  const { databaseSource, files } = useStudioStore.getState();
  const fallback = firstExplorerPanel(dockApi) ?? dockApi.getPanel("explorer");
  // A panel this function opened for `source` keeps a stable id, so it is found
  // again even before dockview has its parameters.
  const ownUid = source && `for-${source.replace(/[^a-z0-9-]/gi, "-")}`;
  const own = ownUid ? dockApi.getPanel(explorerPanelId(ownUid)) : undefined;
  const matching = own ?? (source && dockApi.panels.find(panel => {
    if (panel.id === "explorer") return databaseSource === source;
    if (!isExplorerPanelId(panel.id)) return false;
    const panelSource = panel.api.getParameters()?.source;
    return (isExplorerSource(panelSource) ? panelSource : databaseSource) === source;
  }));
  // Never retarget an Explorer the user set to another source: open one instead.
  const existing = source ? matching : fallback;
  if (!existing) {
    openExplorerPanel(source, ownUid || undefined);
    return;
  }
  if (source) {
    if (existing.id === "explorer") {
      useStudioStore.getState().setDatabaseSource(source);
      existing.setTitle(explorerTitleForSource(source, files.databases, currentLocale()));
    } else if (existing.api.getParameters()?.source !== source) {
      persistExplorerSource(existing.id, source);
    }
  }
  existing.api.setActive();
}

// SIG-908: a panel's own source change via updateParameters does not fire
// onDidLayoutChange (dockview only saves on add/remove/active/resize), so
// persist explicitly — same sanitize+persist path as the debounced dock save.
export function persistExplorerSource(panelId: string, source: ExplorerSource): void {
  const panel = dockApi?.getPanel(panelId);
  if (!panel) {
    return;
  }
  panel.api.updateParameters({ ...panel.api.getParameters(), source });
  panel.setTitle(explorerTitleForSource(source, useStudioStore.getState().files.databases, currentLocale()));
  persistCurrentDockLayout();
}

export function openPlayerPanel(referenceId?: string, current?: PlayerPanelParams): void {
  const api = dockApi;
  if (!api) return;
  if (current?.colorLocked && current.player) {
    ensurePlayerPanels(api, current.player.displayName, current);
    persistCurrentDockLayout();
    return;
  }
  const search = api.panels.find((panel) =>
    isPlayerPanelId(panel.id) && !parsePlayerPanelParams(panel.api.getParameters()).player);
  if (search) {
    search.api.setActive();
    return;
  }
  const sibling = (referenceId ? api.getPanel(referenceId) : undefined)
    ?? api.panels.find((panel) => isPlayerPanelId(panel.id) || panel.id === "player-explorer");
  const notation = api.getPanel("notation");
  const board = firstBoardPanel(api);
  api.addPanel({
    id: `player:${crypto.randomUUID()}`,
    component: "player",
    title: tPanels(currentLocale(), "panels.player"),
    params: parsePlayerPanelParams(null),
    position: sibling
      ? { referencePanel: sibling.id, direction: "right" }
      : notation
        ? { referencePanel: notation.id }
        : board && { referencePanel: board.id, direction: "right" },
  });
  persistCurrentDockLayout();
}

export function ensurePlayerPanels(api: DockviewApi, title: string, preparation?: PlayerPanelParams): void {
  const { settings: { locale }, playerProfile, playerColorFilter, playerResultFilter } = useStudioStore.getState();
  let explorer = api.getPanel("player-explorer");
  const previous = parsePlayerPanelParams(explorer?.api.getParameters());
  const params = preparation ?? (previous.colorLocked && previous.player?.id === playerProfile?.id
    ? previous
    : { player: playerProfile, color: playerColorFilter, result: playerResultFilter });
  const board = firstBoardPanel(api);
  const reference = api.getPanel("notation") ?? board;
  const explorerTitle = playerExplorerTitle(locale, title);
  if (!explorer) {
    explorer = api.addPanel({
      id: "player-explorer",
      component: "playerExplorer",
      title: explorerTitle,
      params,
      position: reference ? {
        referencePanel: reference.id,
        direction: preparation && reference === board ? "right" : undefined,
      } : undefined,
    });
  } else {
    explorer.api.updateParameters({ ...params, colorLocked: params.colorLocked === true });
    explorer.setTitle(explorerTitle);
    if (preparation && board && explorer.group.id === board.group.id) {
      explorer.api.moveTo({ group: board.group, position: "right" });
    }
  }
  ensurePairedPlayerGames(api, explorer.id, params);
  explorer.api.setActive();
}

export function ensurePairedPlayerGames(api: DockviewApi, treeId: string, params: PlayerPanelParams): void {
  if (!params.player) return;
  const tree = api.getPanel(treeId);
  if (!tree) return;
  const id = treeId === "player-explorer" ? "player-games" : treeId.replace(/^player:/, "player-games:");
  const title = playerGamesTitle(currentLocale(), params.player.displayName);
  const games = api.getPanel(id);
  if (games) {
    games.api.updateParameters({ ...params, colorLocked: params.colorLocked === true });
    games.setTitle(title);
    if (games.group.id === tree.group.id) {
      games.api.moveTo({ group: tree.group, position: "bottom" });
    }
  } else {
    const created = api.addPanel({
      id,
      component: "playerGames",
      title,
      params,
      position: { referencePanel: treeId, direction: "below" },
    });
    created.api.updateParameters({ ...params, colorLocked: params.colorLocked === true });
  }
}

export function openPrepWeaponsPanel(params: PrepPanelParams): void {
  const api = dockApi;
  if (!api) return;
  const existing = api.getPanel("prepWeapons");
  if (existing) {
    existing.api.updateParameters(params);
    existing.api.setActive();
  } else {
    const reference = api.getPanel("player-explorer") ?? api.getPanel("notation") ?? firstBoardPanel(api);
    api.addPanel({
      id: "prepWeapons",
      component: "prepWeapons",
      title: panelTitleForId(currentLocale(), "prepWeapons"),
      params,
      position: reference ? { referencePanel: reference.id, direction: "below" } : undefined,
    });
  }
  persistCurrentDockLayout();
}

export function updatePlayerPanel(panelId: string, params: PlayerPanelParams): void {
  const api = dockApi;
  let panel = api?.getPanel(panelId);
  if (!api || !panel) return;
  if (params.player && isPlayerPanelId(panelId) && !parsePlayerPanelParams(panel.api.getParameters()).player) {
    const playerId = params.player.id;
    const existing = api.panels.find((candidate) =>
      (isPlayerPanelId(candidate.id) || isPlayerGamesPanelId(candidate.id) && candidate.id !== "player-games")
      && parsePlayerPanelParams(candidate.api.getParameters()).player?.id === playerId);
    if (existing) {
      const treeId = existing.id.replace(/^player-games:/, "player:");
      const existingParams = parsePlayerPanelParams(existing.api.getParameters());
      const searchPanel = panel;
      panel = api.getPanel(treeId) ?? api.addPanel({
        id: treeId,
        component: "player",
        title: params.player.displayName,
        params: existingParams,
        position: { referencePanel: existing.id, direction: "above" },
      });
      searchPanel.api.close();
      params = existingParams;
    }
  }
  panel.api.updateParameters(params);
  panel.setTitle(params.player?.displayName ?? tPanels(currentLocale(), "panels.player"));
  ensurePairedPlayerGames(api, panel.id, params);
  panel.api.setActive();
  persistCurrentDockLayout();
}

function persistCurrentDockLayout(): void {
  if (!dockApi) {
    return;
  }
  const epoch = currentDockLayoutEpoch();
  const snapshot = sanitizeDockLayout({ version: DOCK_LAYOUT_VERSION, dock: dockApi.toJSON() });
  if (!snapshot) {
    return;
  }
  void persistDockLayout(snapshot, epoch).catch(() => undefined);
}

// SIG-907: ids closed programmatically via closeBoardPanel (sidebar close,
// reconciliation) so the dock→store remove handler can skip the closeBoard echo.
const programmaticBoardCloses = new Set<string>();

export function consumeProgrammaticBoardClose(boardId: string): boolean {
  if (programmaticBoardCloses.has(boardId)) {
    programmaticBoardCloses.delete(boardId);
    return true;
  }
  return false;
}

let closingPlentyChessProgrammatically = false;

export function isProgrammaticPlentyChessClose(): boolean {
  return closingPlentyChessProgrammatically;
}

let dockApi: DockviewApi | null = null;

export function registerStudioDock(api: DockviewApi | null): void {
  dockApi = api;
}

// SIG-1075: dock creation titles resolve from the current store locale so a
// restored/pt-br session seeds localized tabs; runtime switches re-title via
// the StudioDock locale effect (no panel recreation).
function currentLocale(): SiteLocale {
  return useStudioStore.getState().settings.locale;
}

function addBoardPanel(api: DockviewApi, boardTitle: string, boardId: string): string {
  const id = boardPanelId(boardId);
  api.addPanel({
    id,
    component: "board",
    title: boardTitle || BOARD_TITLE[currentLocale()],
    params: { boardId },
  });
  return id;
}

type PanelPlacement = {
  initialWidth?: number;
  initialHeight?: number;
  /** Open as an inactive tab in `referencePanel`'s group (no direction), or split `direction` of it. */
  inactive?: boolean;
  direction?: "right" | "below" | "left" | "above";
};

function addStaticPanel(
  api: DockviewApi,
  id: Exclude<StudioPanelId, "fileGames" | "positionSearch" | "opponentPrep">,
  referencePanel: string,
  placement: PanelPlacement = {},
): void {
  api.addPanel({
    id,
    component: id,
    title: tPanels(currentLocale(), STATIC_PANEL_KEYS[id]),
    initialWidth: placement.initialWidth,
    initialHeight: placement.initialHeight,
    inactive: placement.inactive,
    position: { referencePanel, direction: placement.direction },
  });
}

// SIG-1382: the default "Essential" layout — board over Engine with Notation
// to the right. SIG-1746: the Explorer ships as an inactive tab next to
// Notation (one of the most used tools) instead of hiding behind View → Open
// panel, where opening it added a column and shrank the board.
export function seedEssentialLayout(api: DockviewApi, boardTitle: string, boardId: string): void {
  const board = addBoardPanel(api, boardTitle, boardId);
  addStaticPanel(api, "notation", board, { direction: "right", initialWidth: 460 });
  addStaticPanel(api, "engine", board, { direction: "below", initialHeight: 220 });
  addStaticPanel(api, "explorer", "notation", { inactive: true });
}

// SIG-1316: the "Full analysis" layout. Left column: board over an
// analysis group (Engine · Eval Graph · Insights). Right column: a reading
// group (Notation · Repertoire · Game Review · My Stats) over Opening
// Explorer and Games side by side. The splits are added columns-first so each
// column is its own branch.
export function seedDefaultLayout(api: DockviewApi, boardTitle: string, boardId: string): void {
  const board = addBoardPanel(api, boardTitle, boardId);
  addStaticPanel(api, "notation", board, { direction: "right", initialWidth: 460 });
  addStaticPanel(api, "engine", board, { direction: "below", initialHeight: 220 });
  addStaticPanel(api, "explorer", "notation", { direction: "below", initialHeight: 280 });
  addStaticPanel(api, "games", "explorer", { direction: "right" });
  addStaticPanel(api, "repertoire", "notation", { inactive: true });
  addStaticPanel(api, "review", "repertoire", { inactive: true });
  addStaticPanel(api, "myStats", "review", { inactive: true });
  addStaticPanel(api, "evalGraph", "engine", { inactive: true });
  addStaticPanel(api, "insights", "evalGraph", { inactive: true });
}

// "Study / Repertoire": Repertoire up front on the right, Opening Explorer up
// front under the board.
function seedStudyLayout(api: DockviewApi, boardTitle: string, boardId: string): void {
  const board = addBoardPanel(api, boardTitle, boardId);
  addStaticPanel(api, "repertoire", board, { direction: "right", initialWidth: 460 });
  addStaticPanel(api, "explorer", board, { direction: "below", initialHeight: 260 });
  addStaticPanel(api, "engine", "repertoire", { direction: "below", initialHeight: 220 });
  addStaticPanel(api, "notation", "repertoire", { inactive: true });
  addStaticPanel(api, "review", "notation", { inactive: true });
  addStaticPanel(api, "myStats", "review", { inactive: true });
  addStaticPanel(api, "games", "explorer", { inactive: true });
  addStaticPanel(api, "evalGraph", "engine", { inactive: true });
  addStaticPanel(api, "insights", "evalGraph", { inactive: true });
}

// "Engine / Minimal": a big board with Engine and Eval Graph under it.
function seedMinimalLayout(api: DockviewApi, boardTitle: string, boardId: string): void {
  const board = addBoardPanel(api, boardTitle, boardId);
  addStaticPanel(api, "engine", board, { direction: "below", initialHeight: 240 });
  addStaticPanel(api, "evalGraph", "engine", { inactive: true });
}

export const DOCK_PRESET_SEEDS: Record<
  DockPresetId,
  (api: DockviewApi, boardTitle: string, boardId: string) => void
> = {
  essential: seedEssentialLayout,
  full: seedDefaultLayout,
  study: seedStudyLayout,
  minimal: seedMinimalLayout,
};

// SIG-915: one board tab group. New boards open in the SAME group as the
// existing board tab (reference without direction — the evalGraph/review
// pattern) so exactly one board is visible at a time, browser-tab style.
export function openBoardPanel(boardId: string, title?: string, api: DockviewApi | null = dockApi): void {
  if (!api) {
    return;
  }
  const id = boardPanelId(boardId);
  const existing = api.getPanel(id);
  if (existing) {
    existing.api.setActive();
    return;
  }
  const locale = currentLocale();
  const sibling = firstBoardPanel(api);
  if (sibling) {
    api.addPanel({
      id,
      component: "board",
      title: title || BOARD_TITLE[locale],
      params: { boardId },
      position: { referencePanel: sibling.id },
    });
    return;
  }
  const reference = api.getPanel("notation") ?? api.getPanel("engine");
  api.addPanel({
    id,
    component: "board",
    title: title || BOARD_TITLE[locale],
    params: { boardId },
    position: reference ? { referencePanel: reference.id, direction: "left" } : undefined,
  });
}

// Keep the store's board selection across layout restores and panel repairs.
export function reconcileBoardPanels(): void {
  const api = dockApi;
  if (!api) {
    return;
  }
  const state = useStudioStore.getState();
  const titles = dedupedBoardTitles(state.settings.locale, state.boards);
  // Add missing boards before pruning so an old tab can anchor the board group.
  for (const [id, title] of titles) {
    const panel = api.getPanel(boardPanelId(id));
    if (!panel) {
      openBoardPanel(id, title);
    } else if (panel.title !== title) {
      panel.setTitle(title);
    }
  }
  if (state.boardsHydrated) {
    for (const panel of [...api.panels]) {
      const id = boardIdFromPanelId(panel.id);
      if (id && !titles.has(id)) {
        closeBoardPanel(id);
      }
    }
  }
  api.getPanel(boardPanelId(state.active().id))?.api.setActive();
}

export function closeBoardPanel(boardId: string, api: DockviewApi | null = dockApi): void {
  const panel = api?.getPanel(boardPanelId(boardId));
  if (!panel) {
    return;
  }
  programmaticBoardCloses.add(boardId);
  try {
    panel.api.close();
  } finally {
    programmaticBoardCloses.delete(boardId);
  }
}

// SIG-1542: the single "close a board" path for the tab X / middle-click,
// the Boards sidebar and File → Close board. It closes the board in the store
// first, then, if the board the store activates next has no panel yet (the
// last board reseeds a fresh one), adds that panel into the closing panel's
// group BEFORE the old panel goes away. The group never empties, so dockview
// keeps the grid as it was instead of adding a new column next to Notation.
// The old panel is closed programmatically so onDidRemovePanel skips the echo;
// focusing the store-chosen board keeps the SIG-915 neighbor behavior.
export function closeBoardAndPanel(boardId: string, api: DockviewApi | null = dockApi): void {
  const state = useStudioStore.getState();
  if (state.boards.some((board) => board.id === boardId)) {
    state.closeBoard(boardId);
  }
  const next = useStudioStore.getState();
  const active = selectActiveBoard(next);
  if (!api) {
    return;
  }
  const title = boardTitle(next.settings.locale, active.title);
  const closingPanel = api.getPanel(boardPanelId(boardId));
  const nextPanelId = boardPanelId(active.id);
  if (closingPanel && active.id !== boardId && !api.getPanel(nextPanelId)) {
    api.addPanel({
      id: nextPanelId,
      component: "board",
      title,
      params: { boardId: active.id },
      position: { referencePanel: closingPanel.id },
    });
  }
  closeBoardPanel(boardId, api);
  const nextPanel = api.getPanel(nextPanelId);
  if (nextPanel) {
    nextPanel.api.setActive();
  } else {
    openBoardPanel(active.id, title, api);
  }
}

// SIG-1751: undoing a board close restores the store session (see
// `undoCloseBoard`) and its dock panel. The restored panel is added into the
// board group before the reseeded replacement panel (when the closed board
// was the last one) is closed, so the group never empties and the grid keeps
// its shape — the mirror of closeBoardAndPanel. A board closed while active
// takes focus again; one closed in the background returns as an inactive tab
// and the current active panel keeps focus.
export function undoCloseBoardAndPanel(api: DockviewApi | null = dockApi): void {
  const pending = useStudioStore.getState().pendingCloseUndo;
  // No dock, no undo: the store session and the dock must move together, so
  // never restore one without the other (the toast expiry dismisses instead).
  if (!pending || !api) {
    return;
  }
  const restoredId = pending.board.id;
  const wasActive = pending.wasActive;
  useStudioStore.getState().undoCloseBoard();
  const state = useStudioStore.getState();
  // Same " · N" disambiguation the live panels carry (reconcileBoardPanels).
  const title =
    dedupedBoardTitles(state.settings.locale, state.boards).get(restoredId) ??
    boardTitle(state.settings.locale, pending.board.title);
  const restoredPanelId = boardPanelId(restoredId);
  const focusRestored = (): void => {
    if (wasActive) {
      api.getPanel(restoredPanelId)?.api.setActive();
    } else {
      api.getPanel(boardPanelId(state.activeBoardId))?.api.setActive();
    }
  };
  try {
    if (!api.getPanel(restoredPanelId)) {
      const reseededPanel =
        pending.reseededBoardId !== null ? api.getPanel(boardPanelId(pending.reseededBoardId)) : undefined;
      const sibling = reseededPanel ?? firstBoardPanel(api);
      api.addPanel({
        id: restoredPanelId,
        component: "board",
        title,
        params: { boardId: restoredId },
        inactive: !wasActive,
        position: sibling ? { referencePanel: sibling.id } : undefined,
      });
    }
    if (pending.reseededBoardId !== null) {
      closeBoardPanel(pending.reseededBoardId, api);
    }
    focusRestored();
  } catch {
    // The manual re-add was rejected (e.g. a duplicate-id race): let the
    // generic open path guarantee the restored board a panel (still anchored
    // on the reseeded panel, so the group survives), drop the reseeded
    // replacement, then re-apply the focus rule.
    try {
      openBoardPanel(restoredId, title, api);
    } catch {
      return;
    }
    if (pending.reseededBoardId !== null) {
      try {
        closeBoardPanel(pending.reseededBoardId, api);
      } catch {
        // The dock is already misbehaving; the store session is restored.
      }
    }
    focusRestored();
  }
}

function addPlentyChessPanel(api: DockviewApi, inactive = false): void {
  const existing = api.getPanel("plentychess");
  if (existing) {
    if (!inactive) {
      existing.api.setActive();
    }
    return;
  }
  const locale = currentLocale();
  const engineOrGraph = api.getPanel("engine") ?? api.getPanel("evalGraph");
  const fallbackBoard = firstBoardPanel(api) ?? api.getPanel("notation");
  const reference = engineOrGraph ?? fallbackBoard;
  api.addPanel({
    id: "plentychess",
    component: "plentychess",
    title: panelTitleForId(locale, "plentychess"),
    initialHeight: 220,
    inactive,
    position: engineOrGraph
      ? { referencePanel: engineOrGraph.id }
      : reference
        ? { referencePanel: reference.id, direction: "below" }
        : undefined,
  });
}

export function openPlentyChessTab(api: DockviewApi | null = dockApi): void {
  const state = useStudioStore.getState();
  if (!state.settings.plentychessEnabled || !supportsPlentyChess()) {
    return;
  }
  if (state.settings.plentychessView !== "tab") {
    state.setPlentychessView("tab");
  }
  if (api) {
    addPlentyChessPanel(api, false);
  }
}

export function closePlentyChessPanel(api: DockviewApi | null = dockApi): void {
  const panel = api?.getPanel("plentychess");
  if (!panel) {
    return;
  }
  closingPlentyChessProgrammatically = true;
  try {
    panel.api.close();
  } finally {
    closingPlentyChessProgrammatically = false;
  }
}

export function movePlentyChessToEngineTab(api: DockviewApi | null = dockApi): void {
  const state = useStudioStore.getState();
  if (state.settings.plentychessView !== "inline") {
    state.setPlentychessView("inline");
  }
  closePlentyChessPanel(api);
}

/**
 * Ensures the PlentyChess dock tab matches `plentychessEnabled`,
 * `supportsPlentyChess()`, and `plentychessView`. Called on layout restore
 * and when those settings change.
 */
export function reconcilePlentyChessPanel(api: DockviewApi | null = dockApi): void {
  if (!api) {
    return;
  }
  const { plentychessEnabled, plentychessView } = useStudioStore.getState().settings;
  const shouldHaveTab = plentychessEnabled && supportsPlentyChess() && plentychessView === "tab";
  if (shouldHaveTab) {
    if (!api.getPanel("plentychess")) {
      // Restoring a layout must not steal focus from the Engine tab.
      addPlentyChessPanel(api, true);
    }
  } else if (api.getPanel("plentychess")) {
    closePlentyChessPanel(api);
  }
}

function preferredTabPanel(api: DockviewApi, ids: readonly string[]) {
  for (const id of ids) {
    const panel = api.getPanel(id);
    if (panel) {
      return panel;
    }
  }
  return undefined;
}

// SIG-1746: the existing group a View-menu panel tabs into — analysis panels
// with the analysis group, reading panels with Notation's group, database
// panels with the explorer/games group. Every list prefers a non-board panel
// so the board keeps its size: tabbing into the board group would hide the
// board behind the new tab.
function tabReferencePanel(api: DockviewApi, id: StudioPanelId) {
  if (id === "engine" || id === "evalGraph" || id === "insights" || id === "plentychess") {
    return (
      preferredTabPanel(api, [
        "evalGraph", "engine", "insights", "plentychess",
        "notation", "repertoire", "review", "myStats",
        "explorer", "games", "fileGames", "positionSearch",
      ]) ?? firstExplorerPanel(api)
    );
  }
  if (id === "explorer" || id === "games" || id === "fileGames" || id === "positionSearch") {
    return (
      preferredTabPanel(api, [
        "explorer", "games", "notation", "repertoire",
        "engine", "evalGraph", "review", "myStats", "fileGames", "positionSearch",
      ]) ?? firstExplorerPanel(api)
    );
  }
  return (
    preferredTabPanel(api, [
      "notation", "repertoire", "review", "myStats",
      "explorer", "games", "engine", "evalGraph", "insights", "fileGames", "positionSearch",
    ]) ?? firstExplorerPanel(api)
  );
}

export function openStudioPanel(id: StudioPanelId): void {
  if (!dockApi) {
    return;
  }
  if (id === "plentychess") {
    openPlentyChessTab(dockApi);
    return;
  }
  const existing = dockApi.getPanel(id);
  if (existing) {
    existing.api.setActive();
    return;
  }

  // SIG-1746: opening a panel adds it as a tab in an existing group, keeping
  // the board size. Only a board-only layout has no group to tab into without
  // hiding the board. There the panel keeps its pre-1746 split placement
  // (OCR): analysis panels below the board at 220px height (the old Engine
  // placement — no wide right column), the rest right at 460px width.
  const reference = tabReferencePanel(dockApi, id) ?? firstBoardPanel(dockApi);
  const boardReference = reference ? isBoardPanelId(reference.id) : false;
  // (plentychess never reaches here — it returns via openPlentyChessTab above.)
  const analysisPanel = id === "engine" || id === "evalGraph" || id === "insights";
  dockApi.addPanel({
    id,
    component: id,
    title:
      id === "explorer"
        ? explorerTitleForSource(
            useStudioStore.getState().databaseSource,
            useStudioStore.getState().files.databases,
            currentLocale(),
          )
        : panelTitleForId(currentLocale(), id),
    initialWidth: boardReference && !analysisPanel ? 460 : undefined,
    initialHeight: boardReference && analysisPanel ? 220 : undefined,
    position: reference
      ? boardReference
        ? { referencePanel: reference.id, direction: analysisPanel ? "below" : "right" }
        : { referencePanel: reference.id }
      : undefined,
  });
}

/**
 * SIG-1075: OPEN_PANEL_ITEMS labels feed the View menu and stay English —
 * the chrome slice owns menu copy via `chrome.view.panel.*`; the panels
 * slice owns only tab titles (panelTitleForId). Do not translate here.
 */
export const OPEN_PANEL_ITEMS: Array<{ id: StudioPanelId; label: string }> = [
  { id: "notation", label: "Notation" },
  { id: "repertoire", label: "Repertoire" },
  { id: "engine", label: "Engine" },
  { id: "plentychess", label: "PlentyChess" },
  { id: "evalGraph", label: "Eval Graph" },
  { id: "review", label: "Game Review" },
  { id: "insights", label: "Insights" },
  { id: "explorer", label: "Opening Explorer" },
  { id: "games", label: "Database games" },
  { id: "fileGames", label: "Opened PGN" },
  { id: "positionSearch", label: "Position Search" },
  { id: "myStats", label: "My Stats" },
];
