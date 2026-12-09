"use client";

import { useReferenceSourcePersistence } from "./library/use-reference-source-persistence";
import { Fragment, useEffect, useRef, useState } from "react";
import { creditRows } from "@/src/lib/legal/credits";
import { CreditSegments } from "@/src/site/CreditSegments";
import { ActivityBar } from "./ActivityBar";
import { BoardsSidebar } from "./BoardsSidebar";
import { MenuBar } from "./MenuBar";
import { MobileStudio } from "./MobileStudio";
import { mobileQuery, useIsMobile } from "./use-is-mobile";
import { MyGamesSidebar } from "./MyGamesSidebar";
import { BookmarksSidebar } from "./BookmarksSidebar";
import { StudioDock } from "./StudioDock";
import { LibraryView } from "./library/LibraryView";
import { LiveView } from "./live/LiveView";
import { useLiveStore } from "./live/live-store";
import { useWorkspaceViewUrl } from "./use-workspace-view-url";
import { useHydrateLocalSettingsOnce } from "@/src/store/hooks";
import { ResizeHandle } from "./ui/ResizeHandle";
import { closeBoardAndPanel, openBoardPanel, openStudioPanel } from "./dock-api";
import { toUserInfo } from "@/src/lib/auth/user-info";
import { createBrowserSupabase } from "@/src/lib/supabase/client";
import { clearGuestBoards, loadGuestBoards, saveGuestBoards } from "@/src/lib/guest-boards";
import {
  loadSessionBoards,
  mergeSessionBoards,
  saveSessionBoards,
  type RemoteBoardRow,
} from "@/src/lib/session-boards";
import {
  nextAutosaveRetryAt,
  runDirtySavePass,
  subscribeAutosaveRetries,
} from "@/src/lib/studio-autosave";
import { useExplorerData } from "./use-explorer-data";
import {
  forgetRemoteDockSync,
  forgetRemoteLayoutsSync,
  syncRemoteSavedLayouts,
  loadRemoteSettings,
  persistBoard,
  persistSettings,
  syncRemoteDockLayout,
  useStudioStore,
} from "@/src/store/studio-store";
import { syncAccountLibrary } from "./library/sync-account-library";
import { usePlayerReportsStore } from "./library/player-reports-store";
import { preparePrintFallback, printActiveBoard } from "./print-board";
import { PRINT_SHEET_ID } from "@/src/chess/print-sheet";
import { applyStudioEntryImport, entryImportReady } from "@/src/studio/entry-import";
import { StatusBar, StatusToast } from "./StatusBar";
import { CutUndoToast } from "./CutUndoToast";
import { AskMasterLauncher, AskMasterPanel, AskMasterProvider } from "./ask-master/AskMasterWidget";
import { VariationChoiceDialog } from "./VariationChoiceDialog";
import { ShortcutsDialog } from "./ShortcutsDialog";
import { AddToDatabaseDialog } from "./AddToDatabaseDialog";
import { SaveAsDialog } from "./SaveAsDialog";
import { SharedLinksDialog } from "./SharedLinksDialog";
import { saveActiveBoard, saveActiveBoardAs } from "./save-board";
import { Dialog } from "./ui/Dialog";
import { LayoutDialogs } from "./LayoutDialogs";
import { Button } from "./ui/Button";
import { CourseStudioReturn } from "./CourseStudioReturn";
import { BrandLockup } from "./ui/BrandLockup";
import { tStudioChrome } from "@/src/i18n/studio-chrome-strings";
import { pasteMovesFromClipboard } from "./paste-moves";
import { handleStudioShellKey } from "./studio-shortcuts";

export function StudioShell() {
  const fileRef = useRef<HTMLInputElement>(null);
  const sidebarRef = useRef<HTMLDivElement>(null);
  const sharedFenApplied = useRef(false);
  // SIG-1244: `user` is null until supabase.auth.getUser() answers, and the
  // signed-in board restore runs after that; the import waits for both.
  const [authResolved, setAuthResolved] = useState(false);
  const [restoreSettled, setRestoreSettled] = useState(false);
  const activity = useStudioStore((state) => state.activity);
  const workspaceView = useStudioStore((state) => state.workspaceView);
  const activeBoardId = useStudioStore((state) => state.activeBoardId);
  useWorkspaceViewUrl();
  useHydrateLocalSettingsOnce();
  useReferenceSourcePersistence();
  // SIG-1406: tear down the live broadcast stream only when leaving the /studio
  // route, not when switching workspaceView between "live" and "studio".
  useEffect(() => () => useLiveStore.getState().leaveLive(), []);
  // SIG-1273: choosing a board (any change of the active board) leaves the Library and Live.
  const lastBoardId = useRef(activeBoardId);
  useEffect(() => {
    if (lastBoardId.current !== activeBoardId) {
      lastBoardId.current = activeBoardId;
      useStudioStore.getState().setWorkspaceView("studio");
    }
  }, [activeBoardId]);
  const source = useStudioStore((state) => state.databaseSource);
  const explorerRetry = useStudioStore((state) => state.explorerRetry);
  // SIG-908: the shell owns the legacy bare `explorer` panel feed — the hook
  // does the fetch and the mirror below keeps the global store fields (read
  // by ExplorerPanel-as-bare + GamesPanel) in sync.
  const legacyExplorer = useExplorerData(source, explorerRetry, true);
  const status = useStudioStore((state) => state.statusMessage);
  const [courseEdit, setCourseEdit] = useState<{ boardId: string; token: string } | null>(null);
  const locale = useStudioStore((state) => state.settings.locale);
  const dirtyRevision = useStudioStore((state) =>
    state.boards.map((board) => `${board.id}:${board.dirty ? "1" : "0"}`).join("|"),
  );
  // SIG-1186: signed-in session snapshot (PGN + metadata + dirty + active)
  // so a fast reload restores pending changes before Supabase settles. Same
  // content grain as the guest signature, plus remoteId/dirty: the snapshot
  // is a pending-changes journal, not just a content signature.
  const sessionBoardsSignature = useStudioStore((state) =>
    !state.user || typeof window === "undefined"
      ? null
      : JSON.stringify({
          activeBoardId: state.activeBoardId,
          boards: state.boards
            .filter((board) => !board.preview)
            .map((board) => [
              board.id,
              board.remoteId,
              board.title,
              board.path.join(","),
              board.headers,
              board.orientation,
              board.repertoireColor,
              board.dirty,
              board.tree,
            ]),
        }),
  );
  // SIG-1092: guest boards have no remote row — persist the session list
  // (PGN + metadata) locally so the repertoire mark survives a reload. The
  // signature covers content that matters across reloads (moves, headers,
  // orientation, marks, session set), not just the dirty flags.
  const guestBoardsSignature = useStudioStore((state) =>
    state.user || typeof window === "undefined"
      ? null
      : JSON.stringify({
          activeBoardId: state.activeBoardId,
          boards: state.boards
            .filter((board) => !board.preview)
            .map((board) => [
              board.id,
              board.title,
              board.path.join(","),
              board.headers,
              board.orientation,
              board.repertoireColor,
              board.tree,
            ]),
        }),
  );
  const aboutOpen = useStudioStore((state) => state.aboutOpen);
  const setAboutOpen = useStudioStore((state) => state.setAboutOpen);
  const shortcutsOpen = useStudioStore((state) => state.shortcutsOpen);
  const setShortcutsOpen = useStudioStore((state) => state.setShortcutsOpen);
  const addToDatabaseOpen = useStudioStore((state) => state.addToDatabaseOpen);
  const setAddToDatabaseOpen = useStudioStore((state) => state.setAddToDatabaseOpen);
  const saveAsOpen = useStudioStore((state) => state.saveAsOpen);
  const setSaveAsOpen = useStudioStore((state) => state.setSaveAsOpen);
  const [mobileFileGamesOpen, setMobileFileGamesOpen] = useState(false);
  // SIG-1187: single Forward-choicer mount outside the mobile split so the
  // chooser covers desktop and mobile entry points.
  const variationChoice = useStudioStore((state) => state.variationChoice);
  const setExplorer = useStudioStore((state) => state.setExplorer);
  const setExplorerGamesLoading = useStudioStore((state) => state.setExplorerGamesLoading);
  const setExplorerLoading = useStudioStore((state) => state.setExplorerLoading);
  const setExplorerError = useStudioStore((state) => state.setExplorerError);
  const setUser = useStudioStore((state) => state.setUser);
  const hydrateSettings = useStudioStore((state) => state.hydrateSettings);
  const setBoardsHydrated = useStudioStore((state) => state.setBoardsHydrated);
  // SIG-857: primitive pick — the old `state.settings` object re-rendered on
  // every unrelated field; persistSettings only serializes the full object,
  // so subscribe to its JSON signature instead.
  const settingsSignature = useStudioStore((state) => JSON.stringify(state.settings));
  const sidebarCollapsed = useStudioStore((state) => state.settings.sidebarCollapsed);
  const sidebarWidth = useStudioStore((state) => state.settings.sidebarWidth);
  const setSidebarWidth = useStudioStore((state) => state.setSidebarWidth);
  const openPgnSource = useStudioStore((state) => state.openPgnSource);
  const back = useStudioStore((state) => state.back);
  const forward = useStudioStore((state) => state.forward);
  const flip = useStudioStore((state) => state.flip);
  const user = useStudioStore((state) => state.user);
  const userId = user?.id;
  const filesHydrated = useStudioStore((state) => state.filesHydrated);

  useEffect(() => {
    void useStudioStore.getState().hydrateLocalFiles();
  }, []);

  useEffect(() => {
    if (!userId || !filesHydrated) {
      return;
    }
    let cancelled = false;
    void syncAccountLibrary(userId, () => cancelled);
    return () => { cancelled = true; };
  }, [filesHydrated, userId]);
  // SIG-1043: below 768 px the studio renders the separate single-column
  // mobile layout instead of the desktop dock. Called unconditionally; only
  // the render branch below differs. StudioDock is never mounted on mobile,
  // so no desktop layout is read or written there.
  const isMobile = useIsMobile();
  // The mobile Games sheet belongs to the phone layout: leaving it (a rotation
  // past the breakpoint) drops the request so it does not reopen on return.
  const [fileGamesLayout, setFileGamesLayout] = useState(isMobile);
  if (fileGamesLayout !== isMobile) {
    setFileGamesLayout(isMobile);
    if (!isMobile) {
      setMobileFileGamesOpen(false);
    }
  }

  /** After a PGN is opened: the dock panel on desktop, the Games sheet on a phone when it holds several games. */
  function showFileGames(): void {
    // Read the layout now, not at render: the file read is async and the
    // viewport may have crossed the breakpoint meanwhile.
    const mobileNow = typeof window.matchMedia === "function" && window.matchMedia(mobileQuery()).matches;
    if (!mobileNow) {
      openStudioPanel("fileGames");
      return;
    }
    const state = useStudioStore.getState();
    const database = state.files.databases.find((item) => item.id === state.activeFileDatabaseId);
    if (database && database.games.length > 1) {
      setMobileFileGamesOpen(true);
    }
  }

  useEffect(() => {
    const supabase = createBrowserSupabase();
    if (!supabase) {
      return;
    }
    void supabase.auth.getUser().then(({ data }) => {
      const current = data.user;
      setUser(current ? toUserInfo(current) : null);
      setAuthResolved(true);
    }, () => setAuthResolved(true));
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      const current = session?.user;
      setUser(current ? toUserInfo(current) : null);
      setAuthResolved(true);
    });
    return () => data.subscription.unsubscribe();
  }, [setUser]);

  const reportUserId = user?.id ?? null;
  // Wait for auth, so a signed-in user never starts from the guest list.
  const reportsReady = authResolved || !createBrowserSupabase();
  useEffect(() => {
    if (!reportsReady) return;
    void usePlayerReportsStore.getState().hydrate(reportUserId);
  }, [reportsReady, reportUserId]);

  useEffect(() => {
    const supabase = createBrowserSupabase();
    // SIG-1092: guests hydrate from the local guest-board snapshot so the
    // repertoire mark (and position) survive a browser reload. Corrupt or
    // missing payloads fall back to the in-memory placeholder. Runs even
    // when Supabase is unconfigured (no remote to load either way).
    if (!userId) {
      const guest = loadGuestBoards();
      if (guest) {
        useStudioStore.setState({ boards: guest.boards, activeBoardId: guest.activeBoardId });
      }
    }
    if (!supabase || !userId) {
      // SIG-907: guests have nothing remote to load — mark hydrated immediately so
      // the dock may prune orphan `board:*` panels without waiting.
      setBoardsHydrated();
      return;
    }
    let cancelled = false;
    // SIG-1186: hydrate the per-user local snapshot immediately so pending
    // changes and the last active board render before Supabase settles.
    const snapshot = loadSessionBoards(userId);
    if (snapshot) {
      useStudioStore.setState({ boards: snapshot.boards, activeBoardId: snapshot.activeBoardId });
    }
    void (async () => {
      const remoteSettings = await loadRemoteSettings();
      if (cancelled) {
        return;
      }
      if (remoteSettings) {
        hydrateSettings(remoteSettings);
      }
      let boardsData: RemoteBoardRow[] | null = null;
      let boardsError: unknown = null;
      try {
        const result = await supabase
          .from("boards")
          .select("*")
          .order("updated_at", { ascending: false });
        boardsData = (result.data as RemoteBoardRow[] | null) ?? null;
        boardsError = result.error;
      } catch (error) {
        // SIG-1186: an aborted/offline fetch throws instead of returning an
        // error; treat it like a failed read and keep the local snapshot.
        boardsError = error;
      }
      if (cancelled) {
        return;
      }
      const local = loadSessionBoards(userId);
      if (boardsError && local) {
        // SIG-1186: the remote query failed — keep the local snapshot and
        // surface it instead of the empty placeholder. Never wipe local
        // state on a failed fetch.
        useStudioStore.getState().setStatus(
          tStudioChrome(useStudioStore.getState().settings.locale, "chrome.shell.loadFailed"),
        );
      }
      // SIG-1186: merge by remoteId — dirty local boards win (pending changes
      // journal), otherwise the remote row wins; rows arrive ordered by
      // updated_at desc. A failed read passes null so the snapshot (and its
      // active id) is kept verbatim.
      const merged = mergeSessionBoards(local, boardsError ? null : boardsData);
      if (merged) {
        useStudioStore.setState({ boards: merged.boards, activeBoardId: merged.activeBoardId });
      }
      await useStudioStore.getState().hydrateRemoteBookmarks();
      if (cancelled) {
        return;
      }
      await useStudioStore.getState().hydrateRepertoire();
      if (cancelled) {
        return;
      }
      // SIG-1096: mistake exercises hydrate alongside repertoire progress.
      await useStudioStore.getState().hydrateMistakeExercises();
      if (cancelled) {
        return;
      }
      // SIG-907: boards query settled — the dock may now prune orphan
      // `board:*` panels whose sessions never arrived.
      setBoardsHydrated();
      setRestoreSettled(true);
    })().catch(() => {
      // A throwing restore must not strand the pending import.
      if (!cancelled) {
        setRestoreSettled(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [hydrateSettings, setBoardsHydrated, userId]);

  useEffect(() => {
    if (!userId) {
      forgetRemoteDockSync();
      forgetRemoteLayoutsSync();
      return;
    }
    // SIG-1092: guest and account board stores are disjoint — a signed-in
    // session hydrates from Supabase, so drop the guest local snapshot to
    // avoid re-hydrating it on the next sign-out.
    clearGuestBoards();
    void syncRemoteDockLayout(userId);
    void syncRemoteSavedLayouts(userId).catch(() => undefined);
  }, [userId]);

  // SIG-1092: persist the guest session list locally (debounced) so the
  // repertoire mark survives a browser reload. Guests never hit the remote
  // auto-save below; accounts never touch the guest snapshot.
  useEffect(() => {
    if (userId || guestBoardsSignature === null) {
      return;
    }
    const handle = window.setTimeout(() => {
      const state = useStudioStore.getState();
      if (state.user) {
        return;
      }
      saveGuestBoards(state.boards, state.activeBoardId);
    }, 400);
    return () => window.clearTimeout(handle);
  }, [guestBoardsSignature, userId]);

  // SIG-1186: persist the signed-in session snapshot locally (debounced)
  // so pending moves and the active board survive a fast reload. Writes never
  // touch the network. Guests use the guest snapshot above; accounts never
  // touch the guest key.
  useEffect(() => {
    if (!userId || sessionBoardsSignature === null) {
      return;
    }
    const flush = () => {
      const state = useStudioStore.getState();
      if (state.user?.id !== userId) {
        return;
      }
      saveSessionBoards(userId, state.boards, state.activeBoardId);
    };
    const handle = window.setTimeout(flush, 250);
    const onPageHide = () => flush();
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        flush();
      }
    };
    window.addEventListener("pagehide", onPageHide);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.clearTimeout(handle);
      window.removeEventListener("pagehide", onPageHide);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [sessionBoardsSignature, userId]);

  useEffect(() => {
    const handle = window.setTimeout(() => {
      void persistSettings(useStudioStore.getState().settings).catch(() => undefined);
    }, 400);
    return () => window.clearTimeout(handle);
  }, [settingsSignature]);

  useEffect(() => {
    if (!userId) {
      return;
    }
    let retryHandle: number | undefined;
    const scheduleRetryWakeup = () => {
      window.clearTimeout(retryHandle);
      const nextAt = nextAutosaveRetryAt();
      if (nextAt === null) {
        return;
      }
      retryHandle = window.setTimeout(() => {
        const state = useStudioStore.getState();
        if (!state.user || state.boards.some((board) => board.dirty)) {
          // Re-run by bumping explorerRetry-independent state: force the
          // effect via a no-op status cycle is wrong; instead run the pass
          // directly — the pass is idempotent and reference-checked.
          void runDirtySavePass({
            getBoards: () => useStudioStore.getState().boards,
            persist: (board) => persistBoard(board),
            markSaved: (id, remoteId) => useStudioStore.getState().markSaved(id, remoteId),
            onError: () => {
              useStudioStore.getState().setStatus(
                tStudioChrome(useStudioStore.getState().settings.locale, "chrome.shell.saveFailed"),
              );
              scheduleRetryWakeup();
            },
          }).finally(scheduleRetryWakeup);
        }
      }, Math.max(0, nextAt - Date.now()));
    };
    const handle = window.setTimeout(() => {
      void runDirtySavePass({
        getBoards: () => useStudioStore.getState().boards,
        persist: (board) => persistBoard(board),
        markSaved: (id, remoteId) => useStudioStore.getState().markSaved(id, remoteId),
        onError: () => {
          useStudioStore.getState().setStatus(
            tStudioChrome(useStudioStore.getState().settings.locale, "chrome.shell.saveFailed"),
          );
        },
      }).finally(scheduleRetryWakeup);
    }, 1000);
    // A failed explicit Save (menu Save, Ctrl+S) records a retry too; arm the
    // wakeup for it, since no autosave pass callback runs in that case.
    const unsubscribeRetries = subscribeAutosaveRetries(scheduleRetryWakeup);
    return () => {
      unsubscribeRetries();
      window.clearTimeout(handle);
      window.clearTimeout(retryHandle);
    };
  }, [dirtyRevision, userId]);

  useEffect(() => {
    if (status === null) {
      return;
    }
    const handle = window.setTimeout(() => {
      useStudioStore.getState().setStatus(null);
    }, 3000);
    return () => window.clearTimeout(handle);
  }, [status]);

  // SIG-908: legacy feed only — `useExplorerData` owns the fetch above;
  // this mirror keeps the global store fields (bare panel + GamesPanel) in
  // sync without a second network request.
  useEffect(() => {
    setExplorer(legacyExplorer.explorer);
  }, [legacyExplorer.explorer, setExplorer]);

  useEffect(() => {
    setExplorerLoading(legacyExplorer.loading);
  }, [legacyExplorer.loading, setExplorerLoading]);

  useEffect(() => {
    setExplorerGamesLoading(legacyExplorer.gamesLoading);
  }, [legacyExplorer.gamesLoading, setExplorerGamesLoading]);

  useEffect(() => {
    setExplorerError(legacyExplorer.error);
  }, [legacyExplorer.error, setExplorerError]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      handleStudioShellKey(event, {
        openFile: () => fileRef.current?.click(),
        pasteMoves: () => void pasteMovesFromClipboard(),
        save: () => {
          void saveActiveBoard();
        },
        saveAs: () => {
          void saveActiveBoardAs();
        },
        newBoard: () => {
          // SIG-907: Ctrl+N creates a session, so open its `board:*` panel too.
          useStudioStore.getState().newBoard();
          const active = useStudioStore.getState().active();
          openBoardPanel(active.id, active.title);
        },
        closeBoard: () => {
          // SIG-1751: Alt+Shift+W closes through the same dock-aware path as
          // the board tabs, sidebar and File menu.
          closeBoardAndPanel(useStudioStore.getState().activeBoardId);
        },
        print: () => {
          void printActiveBoard();
        },
        toggleLibrary: () => useStudioStore.getState().toggleLibrary(),
        flip,
        back,
        forward,
      });
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [back, flip, forward]);

  useEffect(() => {
    window.addEventListener("beforeprint", preparePrintFallback);
    return () => window.removeEventListener("beforeprint", preparePrintFallback);
  }, []);

  // SIG-1244: apply the handoff only after auth and the account board restore
  // have settled; earlier, the restore replaces `boards` and drops the new one.
  const importReady = entryImportReady({ authResolved: authResolved || !createBrowserSupabase(), hasUser: Boolean(user), restoreSettled });
  useEffect(() => {
    if (!filesHydrated || !importReady || sharedFenApplied.current) {
      return;
    }
    sharedFenApplied.current = true;
    void applyStudioEntryImport(window.location.search, setCourseEdit);
  }, [filesHydrated, importReady]);

  return (
    <>
    <div className="studio-screen flex h-dvh flex-col overflow-hidden bg-studio-bg text-studio-fg">
    {/* SIG-1747: Ask the Master owns its provider here so the launcher can
        dock into the desktop menu bar / mobile header slots below while
        the panel stays mounted at the root. */}
    <AskMasterProvider visible={workspaceView === "studio"} isMobile={isMobile}>
      {courseEdit && <CourseStudioReturn {...courseEdit} />}
      {isMobile ? null : (
        <MenuBar onOpenPgn={() => fileRef.current?.click()} askMasterAction={<AskMasterLauncher />} />
      )}
      {isMobile ? (
        <MobileStudio
          onOpenPgn={() => fileRef.current?.click()}
          fileGamesOpen={mobileFileGamesOpen}
          onCloseFileGames={() => setMobileFileGamesOpen(false)}
          onShowFileGames={showFileGames}
          askMasterAction={<AskMasterLauncher />}
        />
      ) : (
      <div className="flex min-h-0 flex-1">
        <ActivityBar />
        <div
          className="flex min-h-0 min-w-0 flex-1 p-1.5"
          style={{ "--sidebar-width": `${sidebarWidth}px` } as React.CSSProperties}
        >
          {sidebarCollapsed ? null : (
            <>
              <div ref={sidebarRef} className="flex h-full shrink-0">
                {activity === "boards" ? (
                  <BoardsSidebar />
                ) : activity === "bookmarks" ? (
                  <BookmarksSidebar />
                ) : activity === "mygames" ? (
                  <MyGamesSidebar />
                ) : (
                  <BoardsSidebar />
                )}
              </div>
              <ResizeHandle
                sidebarRef={sidebarRef}
                sidebarWidth={sidebarWidth}
                onResize={setSidebarWidth}
                onResizeEnd={() => {
                  window.dispatchEvent(new Event("resize"));
                }}
              />
            </>
          )}
          <div className="min-w-0 flex-1 overflow-hidden">
            {/* SIG-1273: the dock stays mounted (boards + layout kept) and is only hidden. */}
            <div className={workspaceView !== "studio" ? "hidden" : "h-full"}>
              <StudioDock visible={workspaceView === "studio"} />
            </div>
            {workspaceView === "library" ? <LibraryView /> : null}
            {workspaceView === "live" ? <LiveView /> : null}
          </div>
        </div>
      </div>
      )}
      <AskMasterPanel />
      {/* SIG-1197: the status bar stays on mobile; desktop shows messages as a
          toast and the sync state in the menubar (+24px for the dock). */}
      {isMobile ? <StatusBar message={mobileFileGamesOpen ? null : status} /> : null}
      {!isMobile || mobileFileGamesOpen ? <StatusToast message={status} /> : null}
      {/* SIG-1384: the cut undo toast is independent of status messages. */}
      <CutUndoToast />

      <input
        ref={fileRef}
        type="file"
        accept=".pgn,text/plain"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (!file) {
            return;
          }
          void file.text().then((text) => {
            if (openPgnSource(file.name.replace(/\.pgn$/i, "") || "PGN", text) === "database") {
              showFileGames();
            }
          });
          event.target.value = "";
        }}
      />
      {aboutOpen ? (
        <Dialog
          width="w-[36rem]"
          title={<BrandLockup size="lg" />}
          onClose={() => setAboutOpen(false)}
          footer={
            <Button variant="primary" onClick={() => setAboutOpen(false)}>
              {tStudioChrome(locale, "chrome.about.close")}
            </Button>
          }
        >
          <p className="mb-3">
            {tStudioChrome(locale, "chrome.about.body")}
          </p>
          <dl className="grid grid-cols-[120px_1fr] gap-x-3 gap-y-1.5 text-dense">
            {creditRows(locale).map((row) => (
              <Fragment key={row.id}>
                <dt className="text-studio-faint">{row.label}</dt>
                <dd className="text-studio-fg">
                  <CreditSegments segments={row.segments} />
                </dd>
              </Fragment>
            ))}
            <dt className="text-studio-faint">{tStudioChrome(locale, "chrome.about.storageLabel")}</dt>
            <dd className="text-studio-fg">{tStudioChrome(locale, "chrome.about.storageValue")}</dd>
          </dl>
          <p className="mt-3 text-dense">
            <a
              href={locale === "en" ? "/termos#en-credits" : "/termos#pt-br-credits"}
              target="_blank"
              rel="noopener noreferrer"
              className="underline underline-offset-2 hover:text-studio-fg"
            >
              {tStudioChrome(locale, "chrome.about.creditsLink")}
            </a>
          </p>
        </Dialog>
      ) : null}
      {shortcutsOpen ? <ShortcutsDialog onClose={() => setShortcutsOpen(false)} /> : null}
      {addToDatabaseOpen ? <AddToDatabaseDialog onClose={() => setAddToDatabaseOpen(false)} /> : null}
      {saveAsOpen ? <SaveAsDialog onClose={() => setSaveAsOpen(false)} /> : null}
      <SharedLinksDialog />
      {variationChoice ? <VariationChoiceDialog /> : null}
      <LayoutDialogs />
    </AskMasterProvider>
    </div>
    <div id={PRINT_SHEET_ID} />
    </>
  );
}
