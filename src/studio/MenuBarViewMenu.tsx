"use client";

import type { ReactNode } from "react";
import { selectActiveBoard, useStudioStore } from "@/src/store/studio-store";
import { BOARD_THEME_IDS, BOARD_THEMES } from "@/src/chess/board-themes";
import { PIECE_SET_IDS, PIECE_SETS } from "@/src/chess/piece-sets";
import { MOVE_NOTATION_IDS } from "@/src/chess/move-notation";
import { COLOR_SCHEME_IDS } from "@/src/studio/color-scheme";
import { OPEN_PANEL_ITEMS, openBoardPanel, openExplorerTab, openPlayerPanel, openStudioPanel } from "./dock-api";
import { supportsPlentyChess } from "@/src/engine/plentychess";
import { useLiveStore } from "./live/live-store";
import { MenuDivider as Divider, MenuItem as Item, MenuSurface } from "./ui/Menu";
import { LayoutsSubmenu } from "./LayoutsMenu";
import { tStudioChrome, type StudioChromeStringKey } from "@/src/i18n/studio-chrome-strings";

function ThemeSwatch({ light, dark }: { light: string; dark: string }) {
  return (
    <span className="inline-flex h-3 w-[22px] shrink-0 overflow-hidden rounded-[3px] outline outline-1 outline-studio-border">
      <i className="flex-1" style={{ backgroundColor: light }} />
      <i className="flex-1" style={{ backgroundColor: dark }} />
    </span>
  );
}

function Submenu({
  open,
  label,
  onOpen,
  onClose,
  children,
}: {
  open: boolean;
  label: string;
  onOpen: () => void;
  onClose?: () => void;
  children: ReactNode;
}) {
  return (
    <div className="relative">
      <Item label={label} submenu expanded={open} highlighted={open} onMouseEnter={onOpen} onClick={onOpen} />
      {open ? (
        <MenuSurface className="absolute left-full top-[-5px] ml-1.5 max-h-80 min-w-52 overflow-auto" onClose={onClose}>
          {children}
        </MenuSurface>
      ) : null}
    </div>
  );
}

// SIG-1753: touch sheets have no hover flyout, so a flat group is a single
// toggle row that expands its options inline (indented) below it. Collapsed
// by default — board themes (10) and piece sets (12) no longer stretch the
// mobile menu; Settings carries the same choices for anyone who prefers it.
function FlatSubmenuGroup({
  label,
  open,
  onToggle,
  children,
}: {
  label: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <>
      <Item label={label} submenu expanded={open} highlighted={open} onClick={onToggle} />
      {open ? <div className="ml-4">{children}</div> : null}
    </>
  );
}

// SIG-857: view-menu subscriptions live here so MenuBar root stays static.
// Primitives only; theme/piece/notation/scheme ids re-render only their own
// submenu rows.
// SIG-1109: factored into ViewMenuItems so the mobile bottom sheet reuses the
// same actions with `flat` submenus (no hover submenus on touch) and optional
// dock openers. The exported component keeps the desktop menu contract
// unchanged.
export function ViewMenuItems({
  viewSub,
  setViewSub,
  leaveSubmenu,
  onOpenSettings,
  run,
  flat = false,
  showPanels = true,
  showShortcuts = true,
  showFlip = true,
}: {
  viewSub: "theme" | "pieces" | "notation" | "panel" | "scheme" | "layouts" | null;
  setViewSub: (sub: "theme" | "pieces" | "notation" | "panel" | "scheme" | "layouts" | null) => void;
  leaveSubmenu: () => void;
  onOpenSettings: () => void;
  run: (action: () => void) => () => void;
  flat?: boolean;
  showPanels?: boolean;
  /** SIG-1753: touch surfaces pass false so no "Ctrl+…" hints render. */
  showShortcuts?: boolean;
  /**
   * SIG-1753: the mobile sheet renders Flip in its priority section, so it
   * passes false here to keep exactly one Flip row.
   */
  showFlip?: boolean;
}) {
  const flip = useStudioStore((state) => state.flip);
  const workspaceView = useStudioStore((state) => state.workspaceView);
  const toggleLibrary = useStudioStore((state) => state.toggleLibrary);
  const toggleLive = useStudioStore((state) => state.toggleLive);
  const hasActiveLive = useLiveStore((s) => s.tableRoundId !== null || s.openBoards.length > 0);
  const locale = useStudioStore((state) => state.settings.locale);
  const showCoordinates = useStudioStore((state) => state.settings.showCoordinates);
  const showEvalBar = useStudioStore((state) => state.settings.showEvalBar);
  const gamePreviewEnabled = useStudioStore((state) => state.settings.gamePreviewEnabled);
  const moveSound = useStudioStore((state) => state.settings.moveSound);
  const boardTheme = useStudioStore((state) => state.settings.boardTheme);
  const pieceSet = useStudioStore((state) => state.settings.pieceSet);
  const moveNotation = useStudioStore((state) => state.settings.moveNotation);
  const notationDensity = useStudioStore((state) => state.settings.notationDensity);
  const colorScheme = useStudioStore((state) => state.settings.colorScheme);
  const toggleCoordinates = useStudioStore((state) => state.toggleCoordinates);
  const toggleEvalBar = useStudioStore((state) => state.toggleEvalBar);
  const plentychessEnabled = useStudioStore((state) => state.settings.plentychessEnabled);
  const visiblePanelItems = OPEN_PANEL_ITEMS.filter(
    (item) => item.id !== "explorer" && (item.id !== "plentychess" || (plentychessEnabled && supportsPlentyChess())),
  );
  const toggleGamePreview = useStudioStore((state) => state.toggleGamePreview);
  const toggleMoveSound = useStudioStore((state) => state.toggleMoveSound);
  const toggleNotationDensity = useStudioStore((state) => state.toggleNotationDensity);
  const setBoardTheme = useStudioStore((state) => state.setBoardTheme);
  const setPieceSet = useStudioStore((state) => state.setPieceSet);
  const setMoveNotation = useStudioStore((state) => state.setMoveNotation);
  const setColorScheme = useStudioStore((state) => state.setColorScheme);

  return (
    <>
      <Item
        label={tStudioChrome(locale, "chrome.view.library")}
        shortcut={flat || !showShortcuts ? undefined : "Ctrl+Shift+L"}
        checked={workspaceView === "library"}
        onMouseEnter={flat ? undefined : leaveSubmenu}
        onClick={run(toggleLibrary)}
      />
      <Item
        label={
          hasActiveLive ? (
            <span className="inline-flex items-center gap-1.5">
              <span>{tStudioChrome(locale, "chrome.view.live")}</span>
              <span data-live-indicator="" className="h-1.5 w-1.5 rounded-full bg-studio-success" aria-hidden="true" />
            </span>
          ) : (
            tStudioChrome(locale, "chrome.view.live")
          )
        }
        checked={workspaceView === "live"}
        onMouseEnter={flat ? undefined : leaveSubmenu}
        onClick={run(toggleLive)}
      />
      {showFlip ? (
        <>
          <Divider />
          <Item label={tStudioChrome(locale, "chrome.view.flip")} shortcut={showShortcuts ? "Ctrl+F" : undefined} onMouseEnter={flat ? undefined : leaveSubmenu} onClick={run(flip)} />
        </>
      ) : null}
      <Divider />
      <Item label={tStudioChrome(locale, "chrome.view.showCoordinates")} checked={showCoordinates} onMouseEnter={leaveSubmenu} onClick={run(toggleCoordinates)} />
      <Item label={tStudioChrome(locale, "chrome.view.showEvalBar")} checked={showEvalBar} onMouseEnter={leaveSubmenu} onClick={run(toggleEvalBar)} />
      <Item label={tStudioChrome(locale, "chrome.view.gamePreview")} checked={gamePreviewEnabled} onMouseEnter={leaveSubmenu} onClick={run(toggleGamePreview)} />
      <Item label={tStudioChrome(locale, "chrome.view.moveSound")} checked={moveSound} onMouseEnter={leaveSubmenu} onClick={run(toggleMoveSound)} />
      <Item
        label={tStudioChrome(locale, "chrome.view.compactNotation")}
        checked={notationDensity === "compact"}
        onMouseEnter={leaveSubmenu}
        onClick={run(toggleNotationDensity)}
      />
      <Divider />
      {showPanels ? (
        flat ? (
          <>
            <Item
              label={tStudioChrome(locale, "chrome.view.explorer")}
              onClick={run(() => openExplorerTab())}
            />
            <Item label={tStudioChrome(locale, "chrome.view.player")} onClick={run(() => openPlayerPanel())} />
            {visiblePanelItems.map((item) => (
              <Item key={item.id} label={tStudioChrome(locale, `chrome.view.panel.${item.id}` as StudioChromeStringKey)} onClick={run(() => openStudioPanel(item.id))} />
            ))}
            <Divider />
          </>
        ) : (
          <Submenu label={tStudioChrome(locale, "chrome.view.openPanel")} open={viewSub === "panel"} onOpen={() => setViewSub("panel")} onClose={leaveSubmenu}>
            <Item
              label={tStudioChrome(locale, "chrome.view.board")}
              onClick={run(() => {
                const active = selectActiveBoard(useStudioStore.getState());
                openBoardPanel(active.id, active.title);
              })}
            />
            {/* SIG-1746: the menu Explorer reveals the explorer tab (opening it
                as a tab when none exists) instead of splitting a new column;
                SIG-908's side-by-side second explorer stays on the in-panel
                duplicate button. */}
            <Item label={tStudioChrome(locale, "chrome.view.explorer")} onClick={run(() => openExplorerTab())} />
            <Item label={tStudioChrome(locale, "chrome.view.player")} onClick={run(() => openPlayerPanel())} />
            {visiblePanelItems.map((item) => (
              <Item key={item.id} label={tStudioChrome(locale, `chrome.view.panel.${item.id}` as StudioChromeStringKey)} onClick={run(() => openStudioPanel(item.id))} />
            ))}
          </Submenu>
        )
      ) : null}
      {flat ? (
        <>
          <Divider />
          <FlatSubmenuGroup
            label={tStudioChrome(locale, "chrome.view.boardTheme")}
            open={viewSub === "theme"}
            onToggle={() => setViewSub(viewSub === "theme" ? null : "theme")}
          >
            {BOARD_THEME_IDS.map((id) => (
              <Item
                key={id}
                label={BOARD_THEMES[id].label}
                leading={<ThemeSwatch light={BOARD_THEMES[id].light} dark={BOARD_THEMES[id].dark} />}
                checked={boardTheme === id}
                onClick={run(() => setBoardTheme(id))}
              />
            ))}
          </FlatSubmenuGroup>
          <FlatSubmenuGroup
            label={tStudioChrome(locale, "chrome.view.pieceSet")}
            open={viewSub === "pieces"}
            onToggle={() => setViewSub(viewSub === "pieces" ? null : "pieces")}
          >
            {PIECE_SET_IDS.map((id) => (
              <Item key={id} label={PIECE_SETS[id].label} checked={pieceSet === id} onClick={run(() => setPieceSet(id))} />
            ))}
          </FlatSubmenuGroup>
          <FlatSubmenuGroup
            label={tStudioChrome(locale, "chrome.view.colorScheme")}
            open={viewSub === "scheme"}
            onToggle={() => setViewSub(viewSub === "scheme" ? null : "scheme")}
          >
            {COLOR_SCHEME_IDS.map((id) => (
              <Item
                key={id}
                label={tStudioChrome(locale, `chrome.settings.colorScheme.${id}`)}
                checked={colorScheme === id}
                onClick={run(() => setColorScheme(id))}
              />
            ))}
          </FlatSubmenuGroup>
          <FlatSubmenuGroup
            label={tStudioChrome(locale, "chrome.view.moveNotation")}
            open={viewSub === "notation"}
            onToggle={() => setViewSub(viewSub === "notation" ? null : "notation")}
          >
            {MOVE_NOTATION_IDS.map((id) => (
              <Item
                key={id}
                label={tStudioChrome(locale, `chrome.settings.moveNotation.${id}`)}
                checked={moveNotation === id}
                onClick={run(() => setMoveNotation(id))}
              />
            ))}
          </FlatSubmenuGroup>
        </>
      ) : (
        <>
          <Submenu label={tStudioChrome(locale, "chrome.view.boardTheme")} open={viewSub === "theme"} onOpen={() => setViewSub("theme")} onClose={leaveSubmenu}>
            {BOARD_THEME_IDS.map((id) => (
              <Item
                key={id}
                label={BOARD_THEMES[id].label}
                leading={<ThemeSwatch light={BOARD_THEMES[id].light} dark={BOARD_THEMES[id].dark} />}
                checked={boardTheme === id}
                onClick={run(() => setBoardTheme(id))}
              />
            ))}
          </Submenu>
          <Submenu label={tStudioChrome(locale, "chrome.view.pieceSet")} open={viewSub === "pieces"} onOpen={() => setViewSub("pieces")} onClose={leaveSubmenu}>
            {PIECE_SET_IDS.map((id) => (
              <Item key={id} label={PIECE_SETS[id].label} checked={pieceSet === id} onClick={run(() => setPieceSet(id))} />
            ))}
          </Submenu>
          <Submenu label={tStudioChrome(locale, "chrome.view.colorScheme")} open={viewSub === "scheme"} onOpen={() => setViewSub("scheme")} onClose={leaveSubmenu}>
            {COLOR_SCHEME_IDS.map((id) => (
              <Item
                key={id}
                label={tStudioChrome(locale, `chrome.settings.colorScheme.${id}`)}
                checked={colorScheme === id}
                onClick={run(() => setColorScheme(id))}
              />
            ))}
          </Submenu>
          <Submenu label={tStudioChrome(locale, "chrome.view.moveNotation")} open={viewSub === "notation"} onOpen={() => setViewSub("notation")} onClose={leaveSubmenu}>
            {MOVE_NOTATION_IDS.map((id) => (
              <Item
                key={id}
                label={tStudioChrome(locale, `chrome.settings.moveNotation.${id}`)}
                checked={moveNotation === id}
                onClick={run(() => setMoveNotation(id))}
              />
            ))}
          </Submenu>
        </>
      )}
      <Divider />
      <Item label={tStudioChrome(locale, "chrome.view.settings")} onMouseEnter={flat ? undefined : leaveSubmenu} onClick={run(onOpenSettings)} />
      {showPanels ? (
        <LayoutsSubmenu
          locale={locale}
          open={viewSub === "layouts"}
          onOpen={() => setViewSub("layouts")}
          onClose={leaveSubmenu}
          run={run}
        />
      ) : null}
      <Item
        label={tStudioChrome(locale, "chrome.view.resetView")}
        onMouseEnter={flat ? undefined : leaveSubmenu}
        onClick={run(() => useStudioStore.getState().resetView())}
      />
    </>
  );
}

export function MenuBarViewMenu({
  viewSub,
  setViewSub,
  leaveSubmenu,
  onOpenSettings,
  run,
}: {
  viewSub: "theme" | "pieces" | "notation" | "panel" | "scheme" | "layouts" | null;
  setViewSub: (sub: "theme" | "pieces" | "notation" | "panel" | "scheme" | "layouts" | null) => void;
  leaveSubmenu: () => void;
  onOpenSettings: () => void;
  run: (action: () => void) => () => void;
}) {
  return (
    <ViewMenuItems
      viewSub={viewSub}
      setViewSub={setViewSub}
      leaveSubmenu={leaveSubmenu}
      onOpenSettings={onOpenSettings}
      run={run}
    />
  );
}
