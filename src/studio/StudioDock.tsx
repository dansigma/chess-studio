"use client";

import { applyGroupMinimums } from "./dock-constraints";
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import {
  DockviewReact,
  themeVisualStudio,
  type DockviewApi,
  type DockviewReadyEvent,
  type IDockviewPanelHeaderProps,
} from "dockview-react";
import type { IDockviewPanelProps, SerializedDockview } from "dockview-core";
import { BoardPanel } from "./BoardPanel";
import { textSizeAttr } from "./text-size";
import { EnginePanel } from "./EnginePanel";
import { PlentyChessPanel } from "./PlentyChessPanel";
import { PlentyChessRunner } from "./PlentyChessRunner";
import { EvalGraphPanel } from "./EvalGraphPanel";
import { ReviewPanel } from "./ReviewPanel";
import { PositionInsightsPanel } from "./PositionInsightsPanel";
import { ExplorerPanel } from "./ExplorerPanel";
import { FileGamesPanel } from "./FileGamesPanel";
import { GamesPanel } from "./GamesPanel";
import { NotationPanel } from "./NotationPanel";
import { PositionSearchPanel } from "./PositionSearchPanel";
import { MyStatsPanel } from "./MyStatsPanel";
import { OpponentPrepPanel } from "./OpponentPrepPanel";
import { RepertoirePanel } from "./RepertoirePanel";
import { ComparisonPlayerPanel, PlayerExplorerPanel } from "./PlayerExplorerPanel";
import { PrepWeaponsPanel } from "./PrepWeaponsPanel";
import { PlayerGamesPanel } from "./PlayerGamesPanel";
import {
  BookOpen,
  ChartSpline,
  ClipboardCheck,
  Cpu,
  Crosshair,
  FileText,
  GitBranch,
  Lightbulb,
  Library,
  ListOrdered,
  Search,
  UserSearch,
  Users,
  type LucideIcon,
} from "lucide-react";
import {
  persistDockLayout,
  selectActiveBoard,
  useStudioStore,
} from "@/src/store/studio-store";
import {
  boardIdFromPanelId,
  boardPanelId,
  boardTitle,
  closeBoardAndPanel,
  dedupedBoardTitles,
  consumeProgrammaticBoardClose,
  isProgrammaticPlentyChessClose,
  explorerTitleForSource,
  firstBoardPanel,
  openBoardPanel,
  dockviewMessages,
  ensureExplorerTab,
  ensureMigratedExplorerTab,
  ensurePlayerPanels,
  ensurePairedPlayerGames,
  reconcileBoardPanels,
  reconcilePlentyChessPanel,
  panelTitleForId,
  playerExplorerTitle,
  playerGamesTitle,
  DOCK_PRESET_SEEDS,
  registerStudioDock,
  type StudioPanelId,
} from "./dock-api";
import { explorerGamesTitle } from "@/src/lib/explorer-types";
import { tPanels } from "@/src/i18n/studio-panel-strings.ts";
import { tStudioChrome } from "@/src/i18n/studio-chrome-strings.ts";
import {
  currentDockLayoutEpoch,
  DOCK_LAYOUT_VERSION,
  isBoardPanelId,
  isExplorerPanelId,
  isPlayerPanelId,
  isPlayerGamesPanelId,
  explorerTabEnsured,
  markExplorerTabEnsured,
  markPanelsEnsured,
  panelsEnsured,
  readStoredDockLayout,
  sanitizeDockLayout,
  setDockLayoutListener,
  setDockSnapshotReader,
  takePendingDockLayout,
  takeQueuedDockLayout,
  type DockLayoutSnapshot,
  type DockPresetId,
} from "./dock-layout";
import { parsePlayerPanelParams } from "./player-panel-params";
import { parseExplorerSource } from "./ExplorerPanel";
import { ChessboardIcon } from "./ui/ChessboardIcon";
import { GroupHeaderActions } from "./GroupHeaderActions";
import { handleDockRestoreKey, readNormalDockSnapshot } from "./dock-maximize";

const TAB_ICONS: Record<string, LucideIcon> = {
  engine: Cpu,
  plentychess: Cpu,
  evalGraph: ChartSpline,
  review: ClipboardCheck,
  insights: Lightbulb,
  notation: ListOrdered,
  repertoire: GitBranch,
  explorer: BookOpen,
  games: Library,
  fileGames: FileText,
  positionSearch: Search,
  myStats: ChartSpline,
  opponentPrep: Crosshair,
  "player-explorer": UserSearch,
  "player-games": Users,
};

/** SIG-1752: same glyphs dockview's default tab renders, so the restyled
 * `.dv-default-tab*` CSS in globals.css keeps applying unchanged. */
function DockTabCloseGlyph() {
  return (
    <svg height={11} width={11} viewBox="0 0 28 28" aria-hidden="true" focusable={false} className="dv-svg">
      <path d="M2.1 27.3L0 25.2L11.55 13.65L0 2.1L2.1 0L13.65 11.55L25.2 0L27.3 2.1L15.75 13.65L27.3 25.2L25.2 27.3L13.65 15.75L2.1 27.3Z" />
    </svg>
  );
}

function DockTabPinGlyph() {
  return (
    <svg height={11} width={11} viewBox="0 0 24 24" aria-hidden="true" focusable={false} className="dv-svg">
      <path d="M16 9V4h1c.55 0 1-.45 1-1s-.45-1-1-1H6c-.55 0-1 .45-1 1s.45 1 1 1h1v5c0 1.66-1.34 3-3 3v2h5.97v7l1 1 1-1v-7H19v-2c-1.66 0-3-1.34-3-3z" />
    </svg>
  );
}

function useDockPanelTitle(api: IDockviewPanelHeaderProps["api"]): string | undefined {
  return useSyncExternalStore(
    (onStoreChange) => {
      const disposable = api.onDidTitleChange(onStoreChange);
      return () => disposable.dispose();
    },
    () => api.title,
    () => api.title,
  );
}

function useDockPanelPinned(api: IDockviewPanelHeaderProps["api"]): boolean {
  return useSyncExternalStore(
    (onStoreChange) => {
      const disposable = api.onDidChangePinned(onStoreChange);
      return () => disposable.dispose();
    },
    () => api.isPinned,
    () => api.isPinned,
  );
}

type StudioTabProps = IDockviewPanelHeaderProps & {
  hideClose?: boolean;
  closeActionOverride?: () => void;
  onPointerDown?: React.PointerEventHandler<HTMLDivElement>;
  onPointerUp?: React.PointerEventHandler<HTMLDivElement>;
  onPointerLeave?: React.PointerEventHandler<HTMLDivElement>;
};

/**
 * SIG-1752: dockview's React default tab hardcodes the close button's
 * accessible name ("Close tab"), so the tab is rendered here with the same
 * DOM/classes (title subscription, pinned marker, middle-click close) and a
 * localized close label from `chrome.dock.closeTab*`. The live-region
 * announcements are localized separately via the `messages` option
 * (`dockviewMessages` in dock-api.ts).
 */
export function StudioTab(props: StudioTabProps) {
  const { api, containerApi, hideClose, closeActionOverride, onPointerDown, onPointerUp, onPointerLeave } = props;
  const locale = useStudioStore((state) => state.settings.locale);
  const title = useDockPanelTitle(api);
  const isPinned = useDockPanelPinned(api);
  // SIG-907: board panels are `board:<boardId>`; match by prefix.
  // SIG-908: same for `explorer:<uid>` panels.
  const boardId = boardIdFromPanelId(api.id);
  let Icon: LucideIcon | undefined = TAB_ICONS[api.id];
  if (!Icon && boardId) {
    Icon = ChessboardIcon;
  } else if (!Icon && isExplorerPanelId(api.id)) {
    Icon = BookOpen;
  } else if (!Icon && isPlayerPanelId(api.id)) {
    Icon = UserSearch;
  }
  if (!Icon && isPlayerGamesPanelId(api.id)) Icon = Users;
  // SIG-1542: board tabs close through closeBoardAndPanel so the last board's
  // replacement takes its group before the old panel (and group) is removed.
  const closeTab = useCallback(() => {
    if (closeActionOverride) {
      closeActionOverride();
    } else if (boardId) {
      closeBoardAndPanel(boardId, containerApi);
    } else {
      api.close();
    }
  }, [api, boardId, closeActionOverride, containerApi]);
  const onClose = useCallback(
    (event: React.SyntheticEvent) => {
      event.preventDefault();
      closeTab();
    },
    [closeTab],
  );
  const isMiddleMouseButton = useRef(false);
  const handlePointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      isMiddleMouseButton.current = event.button === 1;
      onPointerDown?.(event);
    },
    [onPointerDown],
  );
  const handlePointerUp = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (isMiddleMouseButton.current && event.button === 1 && !hideClose) {
        isMiddleMouseButton.current = false;
        onClose(event);
      }
      onPointerUp?.(event);
    },
    [hideClose, onClose, onPointerUp],
  );
  const handlePointerLeave = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      isMiddleMouseButton.current = false;
      onPointerLeave?.(event);
    },
    [onPointerLeave],
  );
  const closeLabel = title
    ? tStudioChrome(locale, "chrome.dock.closeTab", { title })
    : tStudioChrome(locale, "chrome.dock.closeTabPlain");
  return (
    <div className="flex h-full min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
      {Icon ? <Icon aria-hidden="true" className="dv-tab-context-icon ml-0.5 shrink-0 transition-opacity" size={13} /> : null}
      <div
        data-testid="dockview-dv-default-tab"
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerLeave}
        className="dv-default-tab"
      >
        {isPinned ? (
          <div className="dv-tab-pin">
            <DockTabPinGlyph />
          </div>
        ) : null}
        <span className="dv-default-tab-content">{title}</span>
        {!hideClose ? (
          <button
            type="button"
            className="dv-default-tab-action"
            aria-label={closeLabel}
            onPointerDown={(event) => event.preventDefault()}
            onClick={onClose}
          >
            <DockTabCloseGlyph />
          </button>
        ) : null}
      </div>
    </div>
  );
}

const studioTheme = {
  ...themeVisualStudio,
  name: "xadrezDigital",
  gap: 6,
  dndOverlayMounting: "absolute" as const,
  dndPanelOverlay: "group" as const,
};

// Use the same session id for rendering and tab activation.
function BoardDockPanel(props: IDockviewPanelProps) {
  const boardId = boardIdFromPanelId(props.api.id) ?? undefined;
  return <BoardPanel boardId={boardId} />;
}

// SIG-908: explorer panels carry their source in dockview params
// (`params: { explorerId, source }` at addPanel time). Dynamic `explorer:<uid>`
// panels fetch via the shared hook with their own source; the bare `explorer`
// id (no/wrong params) stays on the global store fields (sidebar-driven).
function ExplorerDockPanel(props: IDockviewPanelProps<{ explorerId?: string; source?: unknown }>) {
  const panelId = props.api.id;
  if (!isExplorerPanelId(panelId)) {
    return <ExplorerPanel />;
  }
  const source = parseExplorerSource(props.params?.source);
  return <ExplorerPanel source={source ?? undefined} panelId={panelId} />;
}

const components = {
  board: BoardDockPanel,
  engine: () => <EnginePanel />,
  plentychess: () => <PlentyChessPanel />,
  evalGraph: () => <EvalGraphPanel />,
  review: () => <ReviewPanel />,
  insights: () => <PositionInsightsPanel />,
  notation: () => <NotationPanel />,
  repertoire: () => <RepertoirePanel />,
  explorer: ExplorerDockPanel,
  games: () => <GamesPanel />,
  fileGames: () => <FileGamesPanel />,
  positionSearch: () => <PositionSearchPanel />,
  myStats: () => <MyStatsPanel />,
  opponentPrep: () => <OpponentPrepPanel />,
  playerExplorer: (props: IDockviewPanelProps) => <PlayerExplorerPanel params={props.params} />,
  player: (props: IDockviewPanelProps) => <ComparisonPlayerPanel panelId={props.api.id} params={props.params} />,
  playerGames: (props: IDockviewPanelProps) => <PlayerGamesPanel panelId={props.api.id} params={props.params} />,
  prepWeapons: (props: IDockviewPanelProps) => <PrepWeaponsPanel params={props.params} />,
};

const STATIC_TITLE_IDS: Record<string, true> = {
  engine: true,
  plentychess: true,
  evalGraph: true,
  review: true,
  insights: true,
  myStats: true,
  notation: true,
  repertoire: true,
  positionSearch: true,
  prepWeapons: true,
};

function ensureReviewPanel(api: DockviewReadyEvent["api"]): void {
  if (api.getPanel("review")) {
    return;
  }
  const locale = useStudioStore.getState().settings.locale;
  // SIG-1316: Game Review sits with Notation (right column), as in the
  // default layout; SIG-907: fall back to any `board:*` panel.
  const reference = api.getPanel("notation") ?? api.getPanel("evalGraph") ?? api.getPanel("engine") ?? firstBoardPanel(api);
  api.addPanel({
    id: "review",
    component: "review",
    title: panelTitleForId(locale, "review"),
    inactive: true,
    position: reference ? { referencePanel: reference.id } : undefined,
  });
}

function ensureInsightsPanel(api: DockviewReadyEvent["api"]): void {
  if (api.getPanel("insights")) {
    return;
  }
  const locale = useStudioStore.getState().settings.locale;
  // SIG-1316: Insights sits with the engine group (Engine · Eval Graph).
  const reference = api.getPanel("evalGraph") ?? api.getPanel("engine") ?? api.getPanel("review") ?? firstBoardPanel(api);
  api.addPanel({
    id: "insights",
    component: "insights",
    title: panelTitleForId(locale, "insights"),
    inactive: true,
    position: reference ? { referencePanel: reference.id } : undefined,
  });
}

function ensureMyStatsPanel(api: DockviewReadyEvent["api"]): void {
  if (api.getPanel("myStats")) {
    return;
  }
  const locale = useStudioStore.getState().settings.locale;
  // SIG-1316: My Stats sits with Notation · Repertoire · Game Review.
  const reference = api.getPanel("review") ?? api.getPanel("notation") ?? api.getPanel("insights") ?? api.getPanel("evalGraph") ?? api.getPanel("engine") ?? firstBoardPanel(api);
  api.addPanel({
    id: "myStats",
    component: "myStats",
    title: panelTitleForId(locale, "myStats"),
    inactive: true,
    position: reference ? { referencePanel: reference.id } : undefined,
  });
}

function ensureRepertoirePanel(api: DockviewReadyEvent["api"]): void {
  if (api.getPanel("repertoire")) {
    return;
  }
  const locale = useStudioStore.getState().settings.locale;
  // SIG-907: bare `board` id is retired; fall back to any `board:*` panel.
  const reference = api.getPanel("notation") ?? api.getPanel("explorer") ?? firstBoardPanel(api);
  api.addPanel({
    id: "repertoire",
    component: "repertoire",
    title: panelTitleForId(locale, "repertoire"),
    inactive: true,
    position: reference ? { referencePanel: reference.id } : undefined,
  });
}

export function StudioDock({ visible = true }: { visible?: boolean } = {}) {
  const textSize = useStudioStore((state) => state.settings.textSize);
  const containerRef = useRef<HTMLDivElement>(null);
  const locale = useStudioStore((state) => state.settings.locale);
  // SIG-907: per-board title signature so every `board:*` tab tracks its own
  // session (id+title only — moves must not re-run the title effect).
  const boardTitles = useStudioStore((state) =>
    state.boards.map((board) => `${board.id}:${board.title}`).join("|"),
  );
  const layoutNonce = useStudioStore((state) => state.layoutNonce);
  // SIG-1752: dockview live-region announcements in the current locale.
  const dockMessages = useMemo(() => dockviewMessages(locale), [locale]);
  const playerKey = useStudioStore((state) => state.playerProfile?.id ?? null);
  const playerProfile = useStudioStore((state) => state.playerProfile);
  const playerName = playerProfile?.displayName ?? null;
  const fileGamesTitle = useStudioStore((state) => {
    const database = state.files.databases.find((item) => item.id === state.activeFileDatabaseId);
    return database?.name ?? panelTitleForId(state.settings.locale, "fileGames");
  });
  // Keep restored tabs until board hydration can confirm their sessions.
  const boardsHydrated = useStudioStore((state) => state.boardsHydrated);
  const boardIds = useStudioStore((state) => state.boards.map((board) => board.id).join("|"));
  const apiRef = useRef<DockviewApi | null>(null);
  const suppressSaves = useRef(0);
  const updatingDock = useRef(false);
  const suppressTimers = useRef<number[]>([]);
  const saveTimer = useRef<number | null>(null);
  const layoutSubscription = useRef<{ dispose: () => void } | null>(null);
  // SIG-907: focus→active + remove→close subscriptions; disposed on
  // re-ready/unmount alongside the layout subscription.
  const panelSubscriptions = useRef<Array<{ dispose: () => void }>>([]);

  // SIG-907: seed needs the session id for the `board:<boardId>` panel id.
  function seedFor(api: DockviewApi, preset: DockPresetId = "essential"): void {
    const state = useStudioStore.getState();
    const active = selectActiveBoard(state);
    DOCK_PRESET_SEEDS[preset](api, boardTitle(state.settings.locale, active.title), active.id);
  }

  // SIG-1316: panels that predate the current default (Repertoire, Review,
  // Insights, My Stats) are added to a restored layout once; afterwards a
  // panel the user or a preset left out stays out. SIG-1746: the Explorer tab
  // follows the same one-time pattern under its own flag.
  function ensureMissingPanels(api: DockviewApi, forceExplorer = false): void {
    if (!panelsEnsured()) {
      ensureRepertoirePanel(api);
      ensureReviewPanel(api);
      ensureInsightsPanel(api);
      ensureMyStatsPanel(api);
      markPanelsEnsured();
    }
    // SIG-1746 (OCR): a migrated legacy snapshot (forceExplorer) upgrades even
    // when the global flag was already set by an unrelated preset apply.
    if (forceExplorer || !explorerTabEnsured()) {
      ensureExplorerTab(api);
      markExplorerTabEnsured();
    }
  }

  // A saved layout may carry static titles from another locale.
  function syncStaticTitles(api: DockviewApi): void {
    const { locale } = useStudioStore.getState().settings;
    for (const panel of api.panels) {
      if (panel.id in STATIC_TITLE_IDS) {
        panel.setTitle(panelTitleForId(locale, panel.id as StudioPanelId));
      }
    }
  }

  function disposePanelSubscriptions(): void {
    for (const sub of panelSubscriptions.current) {
      sub.dispose();
    }
    panelSubscriptions.current = [];
  }

  function runWithoutSave(fn: () => void): void {
    suppressSaves.current += 1;
    const wasUpdating = updatingDock.current;
    updatingDock.current = true;
    try {
      fn();
    } finally {
      updatingDock.current = wasUpdating;
      // SIG-856: keep the id so the timer can be cleared on unmount instead
      // of decrementing the counter on a dead dock.
      const id = window.setTimeout(() => {
        suppressTimers.current = suppressTimers.current.filter((timer) => timer !== id);
        suppressSaves.current = Math.max(0, suppressSaves.current - 1);
      }, 0);
      suppressTimers.current.push(id);
    }
  }

  function placeSnapshot(api: DockviewApi, snapshot: DockLayoutSnapshot): boolean {
    try {
      // Single documented conversion point: sanitizeDockLayout already validated
      // grid.root/panels/activeGroup, so snapshot.dock is JSON-pure;
      // dockview-core exposes no public guard, fromJSON stays in try/catch
      // with a seedDefaultLayout fallback at the call site.
      api.fromJSON(snapshot.dock as unknown as SerializedDockview);
      return true;
    } catch {
      return false;
    }
  }

  function placePlayers(api: DockviewApi): void {
    const player = useStudioStore.getState().playerProfile;
    if (player) {
      ensurePlayerPanels(api, player.displayName);
    }
    for (const panel of api.panels) {
      if (isPlayerPanelId(panel.id) || (!player && panel.id === "player-explorer")) {
        ensurePairedPlayerGames(api, panel.id, parsePlayerPanelParams(panel.api.getParameters()));
      }
    }
  }

  // SIG-907: sync every `board:<boardId>` tab title from the boards list.
  useEffect(() => {
    const api = apiRef.current;
    if (!api) {
      return;
    }
    // SIG-1197: repeated titles get a " · n" suffix.
    for (const [id, title] of dedupedBoardTitles(locale, useStudioStore.getState().boards)) {
      api.getPanel(boardPanelId(id))?.setTitle(title);
    }
  }, [boardTitles, locale]);

  useEffect(() => {
    const api = apiRef.current;
    if (!api || !playerProfile) {
      return;
    }
    ensurePlayerPanels(api, playerProfile.displayName);
  }, [playerProfile, locale]);

  // SIG-908: per-explorer tab titles. Dynamic `explorer:<uid>` panels own
  // their source in dock params (`persistExplorerSource` sets the title at
  // switch time); this effect re-syncs them when database names change plus
  // keeps the bare sidebar-driven panel tracking the global source.
  const explorerTitles = useStudioStore((state) =>
    `${state.databaseSource}|${state.files.databases.map((item) => `${item.id}:${item.name}`).join("|")}`,
  );
  useEffect(() => {
    const api = apiRef.current;
    if (!api) {
      return;
    }
    const state = useStudioStore.getState();
    for (const panel of api.panels) {
      if (!isExplorerPanelId(panel.id)) {
        continue;
      }
      const raw = (panel.api.getParameters() as { source?: unknown } | undefined)?.source;
      const source = parseExplorerSource(raw) ?? state.databaseSource;
      panel.setTitle(explorerTitleForSource(source, state.files.databases, locale));
    }
    api.getPanel("explorer")?.setTitle(explorerTitleForSource(state.databaseSource, state.files.databases, locale));
  }, [explorerTitles, locale]);

  useEffect(() => {
    apiRef.current?.getPanel("fileGames")?.setTitle(fileGamesTitle);
  }, [fileGamesTitle, locale]);

  // SIG-1075: runtime locale re-title for every static dock tab. Per-board
  // `board:*` sessions keep their own titles (handled by the boardTitles
  // effect) and `fileGames` keeps its database-name title (handled by the
  // fileGamesTitle effect above); `explorer:*` dynamic panels and the bare
  // `explorer`/`games` tabs resolve from their source against the library
  // snapshot. No panel is recreated, so layout and board state are untouched.
  useEffect(() => {
    const api = apiRef.current;
    if (!api) {
      return;
    }
    const state = useStudioStore.getState();
    for (const panel of api.panels) {
      const id = panel.id;
      if (isBoardPanelId(id)) {
        continue;
      }
      if (isExplorerPanelId(id)) {
        const raw = (panel.api.getParameters() as { source?: unknown } | undefined)?.source;
        const source = parseExplorerSource(raw) ?? state.databaseSource;
        panel.setTitle(explorerTitleForSource(source, state.files.databases, locale));
        continue;
      }
      if (isPlayerPanelId(id)) {
        // Restored params are on the panel before the API sees a parameter update.
        const { player } = parsePlayerPanelParams(panel.toJSON().params);
        panel.setTitle(player?.displayName ?? tPanels(locale, "panels.player"));
        continue;
      }
      if (id === "player-explorer") {
        const { colorLocked, player } = parsePlayerPanelParams(panel.toJSON().params);
        const name = (colorLocked ? player : state.playerProfile ?? player)?.displayName;
        if (name) {
          panel.setTitle(playerExplorerTitle(locale, name));
        }
        continue;
      }
      if (isPlayerGamesPanelId(id)) {
        const { player, colorLocked } = parsePlayerPanelParams(panel.toJSON().params);
        const name = (id === "player-games" && !colorLocked ? state.playerProfile ?? player : player)?.displayName;
        if (name) {
          panel.setTitle(playerGamesTitle(locale, name));
        }
        continue;
      }
      if (id === "explorer") {
        panel.setTitle(explorerTitleForSource(state.databaseSource, state.files.databases, locale));
        continue;
      }
      if (id === "games") {
        panel.setTitle(explorerGamesTitle(state.databaseSource, state.files.databases, locale));
        continue;
      }
      if (id === "fileGames") {
        continue;
      }
      if (id === "engine" || id === "plentychess" || id === "evalGraph" || id === "review" || id === "insights" || id === "myStats" || id === "notation" || id === "repertoire" || id === "positionSearch" || id === "prepWeapons") {
        panel.setTitle(panelTitleForId(locale, id));
      }
    }
  }, [locale, boardTitles, explorerTitles, fileGamesTitle, playerKey, playerName]);

  const plentychessEnabled = useStudioStore((state) => state.settings.plentychessEnabled);
  const plentychessView = useStudioStore((state) => state.settings.plentychessView);

  useEffect(() => {
    if (apiRef.current) {
      runWithoutSave(reconcileBoardPanels);
    }
  }, [boardsHydrated, boardIds]);

  useEffect(() => {
    const api = apiRef.current;
    if (api) {
      reconcilePlentyChessPanel(api);
    }
  }, [plentychessEnabled, plentychessView]);

  useEffect(() => {
    const container = containerRef.current;
    return () => {
      // Dockview keeps its instance across effect replays on a mounted element.
      if (container?.isConnected) {
        return;
      }
      layoutSubscription.current?.dispose();
      disposePanelSubscriptions();
      apiRef.current = null;
      for (const timer of suppressTimers.current) {
        window.clearTimeout(timer);
      }
      suppressTimers.current = [];
      if (saveTimer.current !== null) {
        window.clearTimeout(saveTimer.current);
      }
      setDockLayoutListener(null);
      setDockSnapshotReader(null);
      registerStudioDock(null);
    };
  }, []);

  function onReady(event: DockviewReadyEvent) {
    layoutSubscription.current?.dispose();
    disposePanelSubscriptions();
    if (saveTimer.current !== null) {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    const api = event.api;
    apiRef.current = api;
    registerStudioDock(api);
    setDockLayoutListener((snapshot) => {
      runWithoutSave(() => {
        if (placeSnapshot(api, snapshot)) {
          // SIG-1382: a restored layout gets the one-time ensure pass; a
          // fresh seed must not re-add panels the Essential preset left out.
          ensureMissingPanels(api, Boolean(snapshot.migratedFrom));
        } else {
          seedFor(api);
          markPanelsEnsured();
          markExplorerTabEnsured();
        }
        placePlayers(api);
        reconcileBoardPanels();
        reconcilePlentyChessPanel(api);
      });
    });
    setDockSnapshotReader(() => {
      if (api.hasMaximizedGroup()) {
        api.exitMaximizedGroup();
      }
      return readNormalDockSnapshot(api);
    });
    const pendingLayout = takePendingDockLayout();
    const saved = pendingLayout ? null : (takeQueuedDockLayout() ?? readStoredDockLayout());
    runWithoutSave(() => {
      if (pendingLayout) {
        // SIG-1316: an applied preset / saved layout. A snapshot that fails
        // to place falls back to the default seed.
        api.clear();
        if (pendingLayout.kind === "preset") {
          seedFor(api, pendingLayout.id);
        } else if (!placeSnapshot(api, pendingLayout.snapshot)) {
          api.clear();
          seedFor(api);
        } else {
          // SIG-1746 (OCR): restoring a legacy saved layout upgrades it with
          // the Explorer tab even if the global ensured flag is already set.
          ensureMigratedExplorerTab(api, pendingLayout.snapshot);
        }
        placePlayers(api);
        reconcileBoardPanels();
        reconcilePlentyChessPanel(api);
        syncStaticTitles(api);
        markPanelsEnsured();
        // SIG-1746: an applied preset/saved layout is authoritative — a
        // panel it left out (e.g. Explorer in Minimal) stays out.
        markExplorerTabEnsured();
        return;
      }
      let seeded = false;
      if (!saved || !placeSnapshot(api, saved)) {
        seedFor(api);
        seeded = true;
      }
      placePlayers(api);
      // SIG-1382: a first-run seed already matches the current preset —
      // mark panels ensured so the legacy ensure pass doesn't re-add
      // Repertoire/Review/Insights/My Stats as inactive tabs.
      if (seeded) {
        markPanelsEnsured();
        markExplorerTabEnsured();
      } else {
        ensureMissingPanels(api, Boolean(saved?.migratedFrom));
      }
      reconcileBoardPanels();
      reconcilePlentyChessPanel(api);
    });
    if (pendingLayout) {
      // The applied layout becomes the persisted current layout.
      const applied = sanitizeDockLayout({ version: DOCK_LAYOUT_VERSION, dock: api.toJSON() });
      if (applied) {
        void persistDockLayout(applied, currentDockLayoutEpoch()).catch(() => undefined);
      }
    }
    // SIG-907: focus→active so notation/engine/explorer follow the focused
    // board panel. Guard on "different + exists" — setActiveBoard clears
    // enginePreview/threat/setupMode, so a redundant call on every tab
    // switch would drop overlays. Accept both user and api origins: opening
    // a board panel programmatically (sidebar activate-or-open) activates it.
    // Remove→close: a user-closed `board:*` panel closes its session; our
    // own closeBoardPanel closes are skipped via the programmatic set.
    // Closing the last board panel reseeds a fresh session panel so the
    // store is never stranded without a board view.
    panelSubscriptions.current = [
      api.onDidActivePanelChange(({ panel }) => {
        // Restoring or repairing the dock can temporarily activate other tabs.
        if (updatingDock.current) {
          return;
        }
        const boardId = panel ? boardIdFromPanelId(panel.id) : null;
        if (!boardId) {
          return;
        }
        const state = useStudioStore.getState();
        if (state.activeBoardId === boardId) {
          return;
        }
        if (!state.boards.some((board) => board.id === boardId)) {
          return;
        }
        state.setActiveBoard(boardId);
      }),
      api.onDidRemovePanel((panel) => {
        if (panel.id === "plentychess") {
          if (!isProgrammaticPlentyChessClose() && !updatingDock.current) {
            useStudioStore.getState().setPlentychessView("inline");
          }
          return;
        }
        const boardId = boardIdFromPanelId(panel.id);
        if (!boardId) {
          return;
        }
        if (consumeProgrammaticBoardClose(boardId) || updatingDock.current) {
          return;
        }
        const state = useStudioStore.getState();
        if (!state.boards.some((board) => board.id === boardId)) {
          return;
        }
        state.closeBoard(boardId);
        // SIG-915: explicit neighbor focus — dockview auto-activation is not
        // guaranteed to pick the store-chosen previous-else-next neighbor, and
        // the focus handler would then flip active away from it. Focusing the
        // neighbor panel keeps dock and store in agreement (last-board reseed
        // included: closeBoard reseeds the store, openBoardPanel its panel).
        const next = useStudioStore.getState();
        const active = selectActiveBoard(next);
        runWithoutSave(() => {
          openBoardPanel(active.id, boardTitle(next.settings.locale, active.title));
        });
      }),
    ];
    // SIG-1197: minimum heights per group, so no panel becomes unusable when
    // dragged small. Recomputed as panels move between groups.
    applyGroupMinimums(api);
    layoutSubscription.current = api.onDidLayoutChange(() => {
      applyGroupMinimums(api);
      if (suppressSaves.current > 0 || api.hasMaximizedGroup()) {
        return;
      }
      if (saveTimer.current !== null) {
        window.clearTimeout(saveTimer.current);
      }
      const epoch = currentDockLayoutEpoch();
      saveTimer.current = window.setTimeout(() => {
        saveTimer.current = null;
        if (epoch !== currentDockLayoutEpoch()) {
          return;
        }
        const snapshot = readNormalDockSnapshot(api);
        if (!snapshot) {
          return;
        }
        void persistDockLayout(snapshot, epoch).catch(() => undefined);
      }, 400);
    });
  }

  useEffect(() => {
    if (!visible) {
      return;
    }
    function restoreOnEscape(event: KeyboardEvent) {
      const api = apiRef.current;
      if (api) {
        handleDockRestoreKey(event, api);
      }
    }
    window.addEventListener("keydown", restoreOnEscape, true);
    return () => window.removeEventListener("keydown", restoreOnEscape, true);
  }, [visible]);

  // SIG-1746 (OCR): a pure container resize does not fire onDidLayoutChange,
  // so the width-scaled group floors would stay at the old window size (and
  // push columns off-screen). Re-apply them whenever the container itself
  // changes size; applyGroupMinimums only writes when a floor changes.
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(() => {
      const api = apiRef.current;
      if (api) {
        applyGroupMinimums(api, el.clientWidth);
        // Changing constraints alone does not redistribute sizes dockview
        // already clamped at the old floors; force the relayout so the new
        // floors take effect at the new container size.
        if (el.clientWidth > 0 && el.clientHeight > 0) {
          api.layout(el.clientWidth, el.clientHeight, true);
        }
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // SIG-1273: the dock stays mounted while the Library is shown (display:none
  // measures 0×0), so relayout against the real size when it comes back.
  useEffect(() => {
    if (!visible) {
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      const el = containerRef.current;
      if (el && el.clientWidth > 0 && el.clientHeight > 0) {
        apiRef.current?.layout(el.clientWidth, el.clientHeight, true);
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [visible]);

  return (
    <div ref={containerRef} className="h-full w-full" data-text-size={textSizeAttr(textSize)}>
      <PlentyChessRunner />
      <DockviewReact
        key={`${layoutNonce}-${DOCK_LAYOUT_VERSION}`}
        className="h-full w-full"
        theme={studioTheme}
        components={components}
        defaultTabComponent={StudioTab}
        messages={dockMessages}
        rightHeaderActionsComponent={GroupHeaderActions}
        onReady={onReady}
      />
    </div>
  );
}
