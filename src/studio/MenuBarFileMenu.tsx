"use client";

import { selectActiveBoard, useStudioStore } from "@/src/store/studio-store";
import { boardImageElement } from "@/src/chess/copy-board";
import { boardPngBlob, copyPngToClipboard, downloadPng } from "@/src/chess/copy-board-image";
import { printActiveBoard } from "./print-board";
import { closeBoardAndPanel, openBoardPanel, openStudioPanel } from "./dock-api";
import { MenuDivider as Divider, MenuItem as Item } from "./ui/Menu";
import { downloadTextFile } from "@/src/lib/download-file";
import { tStudioChrome } from "@/src/i18n/studio-chrome-strings";
import { copyActiveFen, openSharedLinks, shareActiveBoard, shareActiveBoardLink } from "./shared-board-actions";
import { pasteMovesFromClipboard } from "./paste-moves";
import { saveActiveBoard, saveActiveBoardAs, suggestedActivePgnFilename } from "./save-board";

// SIG-857: file-menu subscriptions live here so the closed MenuBar root does
// not re-render on board changes. The only value subscription is the active
// title primitive; board tree/path are read via getState() inside handlers,
// and the rest are stable action refs (no re-render).
// SIG-1109: the item list is factored into FileMenuItems so the mobile
// bottom sheet reuses the same actions without duplicating menu code. The
// exported component keeps the desktop menu contract unchanged; the mobile
// sheet renders FileMenuItems directly with its own run/close wiring.
export function FileMenuItems({
  onOpenPgn,
  onShowFileGames = () => openStudioPanel("fileGames"),
  onShare,
  close,
  run,
  showShortcuts = true,
  omitPriorityActions = false,
}: {
  onOpenPgn: () => void;
  /** Shows the games of the PGN just opened; the mobile sheet passes its own. */
  onShowFileGames?: () => void;
  onShare: (url: string, copied: boolean) => void;
  close: () => void;
  run: (action: () => void) => () => void;
  /** SIG-1753: touch surfaces pass false so no "Ctrl+…" hints render. */
  showShortcuts?: boolean;
  /**
   * SIG-1753: the mobile sheet renders Share / Copy FEN / New board /
   * Open PGN itself, first (interleaved with Flip); omit them here so each
   * action appears exactly once.
   */
  omitPriorityActions?: boolean;
}) {
  const locale = useStudioStore((state) => state.settings.locale);
  const setStatus = useStudioStore((state) => state.setStatus);
  const exportActivePgn = useStudioStore((state) => state.exportActivePgn);
  const openPgnSource = useStudioStore((state) => state.openPgnSource);

  // SIG-907: File-menu board actions stay store-driven but must keep the
  // `board:*` panels in sync: creation opens the new session's panel, and
  // closing the active board closes its panel (tracked so the dock remove
  // handler skips the echo). Closing the last board seeds a fresh session
  // whose panel we open explicitly.
  function handleNewBoard(): void {
    useStudioStore.getState().newBoard();
    const active = selectActiveBoard(useStudioStore.getState());
    openBoardPanel(active.id, active.title);
  }

  function handleCloneBoard(): void {
    useStudioStore.getState().cloneBoard();
    const active = selectActiveBoard(useStudioStore.getState());
    openBoardPanel(active.id, active.title);
  }

  // SIG-915/1542: same close path as the tab X — neighbor focus, and the
  // last board's replacement keeps its group so the layout stays put.
  function handleCloseBoard(): void {
    closeBoardAndPanel(useStudioStore.getState().activeBoardId);
  }

  async function copyPgn() {
    await navigator.clipboard.writeText(exportActivePgn());
    setStatus(tStudioChrome(locale, "chrome.status.pgnCopied"));
    close();
  }

  // SIG-1753: bodies live in shared-board-actions so the mobile sheet's
  // priority section runs the exact same actions.
  async function copyFen() {
    await copyActiveFen();
    close();
  }

  async function shareBoard() {
    close();
    await shareActiveBoard(onShare);
  }

  async function copyBoardImage() {
    const element = boardImageElement();
    if (!element) {
      setStatus(tStudioChrome(locale, "chrome.status.boardNotOpen"));
      close();
      return;
    }
    try {
      const blob = await boardPngBlob(element);
      try {
        await copyPngToClipboard(blob);
        setStatus(tStudioChrome(locale, "chrome.status.imageCopied"));
      } catch {
        downloadPng(blob, "board.png");
        setStatus(tStudioChrome(locale, "chrome.status.imageDownloaded"));
      }
    } catch {
      setStatus(tStudioChrome(locale, "chrome.status.imageFailed"));
    }
    close();
  }

  function downloadPgn(filename: string) {
    downloadTextFile(filename, exportActivePgn());
    close();
  }

  function saveBoard() {
    close();
    void saveActiveBoard();
  }

  function saveBoardAs() {
    close();
    void saveActiveBoardAs();
  }

  async function printBoard() {
    close();
    await printActiveBoard();
  }

  async function openClipboard() {
    const text = await navigator.clipboard.readText();
    // SIG-1752: name the new board/database from the clipboard in the current
    // locale at creation time; `boardTitle` re-localizes both stored forms at
    // display time, so saved boards are never rewritten.
    if (openPgnSource(tStudioChrome(locale, "chrome.file.clipboardSource"), text) === "database") {
      onShowFileGames();
    }
    close();
  }

  return (
    <>
      {omitPriorityActions ? null : (
        <>
          <Item label={tStudioChrome(locale, "chrome.file.newBoard")} shortcut={showShortcuts ? "Ctrl+N" : undefined} onClick={run(handleNewBoard)} />
          <Item label={tStudioChrome(locale, "chrome.file.openPgn")} shortcut={showShortcuts ? "Ctrl+O" : undefined} onClick={run(onOpenPgn)} />
        </>
      )}
      <Item label={tStudioChrome(locale, "chrome.file.openClipboard")} onClick={() => void openClipboard()} />
      <Item
        label={tStudioChrome(locale, "chrome.file.pasteMoves")}
        shortcut={showShortcuts ? "Ctrl+V" : undefined}
        onClick={() => {
          close();
          void pasteMovesFromClipboard();
        }}
      />
      <Divider />
      <Item label={tStudioChrome(locale, "chrome.file.save")} shortcut={showShortcuts ? "Ctrl+S" : undefined} onClick={saveBoard} />
      <Item label={tStudioChrome(locale, "chrome.file.saveAs")} shortcut={showShortcuts ? "Ctrl+Shift+S" : undefined} onClick={saveBoardAs} />
      <Item
        label={tStudioChrome(locale, "chrome.file.addToDatabase")}
        onClick={run(() => useStudioStore.getState().setAddToDatabaseOpen(true))}
      />
      <Item label={tStudioChrome(locale, "chrome.file.exportPgn")} onClick={() => downloadPgn(suggestedActivePgnFilename())} />
      <Item label={tStudioChrome(locale, "chrome.file.shareLink")} onClick={run(() => void shareActiveBoardLink())} />
      <Item label={tStudioChrome(locale, "chrome.file.sharedLinks")} onClick={run(openSharedLinks)} />
      <Divider />
      <Item label={tStudioChrome(locale, "chrome.file.copyPgn")} onClick={() => void copyPgn()} />
      {omitPriorityActions ? null : <Item label={tStudioChrome(locale, "chrome.file.copyFen")} onClick={() => void copyFen()} />}
      <Item label={tStudioChrome(locale, "chrome.file.copyImage")} onClick={() => void copyBoardImage()} />
      {omitPriorityActions ? null : <Item label={tStudioChrome(locale, "chrome.file.share")} onClick={() => void shareBoard()} />}
      <Item label={tStudioChrome(locale, "chrome.file.print")} shortcut={showShortcuts ? "Ctrl+P" : undefined} onClick={() => void printBoard()} />
      <Divider />
      <Item label={tStudioChrome(locale, "chrome.file.clone")} onClick={run(handleCloneBoard)} />
      <Item label={tStudioChrome(locale, "chrome.file.closeBoard")} shortcut={showShortcuts ? "Alt+Shift+W" : undefined} onClick={run(handleCloseBoard)} />
    </>
  );
}

export function MenuBarFileMenu({
  onOpenPgn,
  onShare,
  close,
  run,
}: {
  onOpenPgn: () => void;
  onShare: (url: string, copied: boolean) => void;
  close: () => void;
  run: (action: () => void) => () => void;
}) {
  return <FileMenuItems onOpenPgn={onOpenPgn} onShare={onShare} close={close} run={run} />;
}
