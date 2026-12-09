"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { MessageCircle } from "lucide-react";
import { tAskMaster } from "@/src/i18n/ask-master-strings";
import type { SiteLocale } from "@/src/i18n/locale";
import { useStudioStore } from "@/src/store/studio-store";
import { BottomSheet } from "../BottomSheet";
import { Button } from "../ui/Button";
import { AskMasterChat } from "./AskMasterChat";
import { createAskMasterStore, type AskMasterStore } from "./ask-master-store";

// SIG-1747: the launcher is docked into the existing Studio chrome (the
// desktop menu bar, the mobile top header) instead of floating over the
// dock panels. Ownership is split so StudioShell can place the launcher in
// either chrome slot while this provider (mounted once) keeps the store
// and open state across the desktop/mobile breakpoint and the open panel
// stays mounted at the shell root.

type AskMasterContextValue = {
  store: AskMasterStore;
  visible: boolean;
  isMobile: boolean;
  signedIn: boolean;
  locale: SiteLocale;
  title: string;
  titleId: string;
  open: boolean;
  expanded: boolean;
  close: () => void;
  toggle: () => void;
  toggleExpanded: () => void;
  launcherRef: RefObject<HTMLButtonElement | null>;
  panelRef: RefObject<HTMLDivElement | null>;
};

const AskMasterContext = createContext<AskMasterContextValue | null>(null);

function useAskMaster(): AskMasterContextValue {
  const value = useContext(AskMasterContext);
  if (!value) throw new Error("AskMaster components must be inside AskMasterProvider");
  return value;
}

export function AskMasterWidget({ visible, isMobile }: { visible: boolean; isMobile: boolean }) {
  return (
    <AskMasterProvider visible={visible} isMobile={isMobile}>
      <AskMasterLauncher />
      <AskMasterPanel />
    </AskMasterProvider>
  );
}

export function AskMasterProvider({
  visible,
  isMobile,
  children,
}: {
  visible: boolean;
  isMobile: boolean;
  children: ReactNode;
}) {
  const userId = useStudioStore((state) => state.user?.id);
  // A fresh store per signed-in identity, as before: switching accounts
  // drops the previous conversation instead of leaking it across users.
  return (
    <AskMasterInner key={userId} visible={visible} isMobile={isMobile} signedIn={Boolean(userId)}>
      {children}
    </AskMasterInner>
  );
}

function AskMasterInner({
  visible,
  isMobile,
  signedIn,
  children,
}: {
  visible: boolean;
  isMobile: boolean;
  signedIn: boolean;
  children: ReactNode;
}) {
  const locale = useStudioStore((state) => state.settings.locale);
  const [store] = useState(createAskMasterStore);
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const launcherRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  if (!visible && open) setOpen(false);

  const close = useCallback(() => {
    store.getState().close();
    setOpen(false);
    // SIG-1747: the launcher that opened the panel may have unmounted by
    // now (e.g. a desktop↔mobile breakpoint switch remounts the chrome);
    // fall back to whichever launcher is mounted, then the body, so focus
    // is never stranded on the closing panel.
    const target =
      launcherRef.current ?? document.querySelector<HTMLElement>("[data-ask-master-launcher]");
    (target ?? document.body)?.focus();
  }, [store]);

  const toggle = useCallback(() => {
    if (open) {
      close();
    } else {
      // Focus the launcher first so keyboard users land next to the panel
      // it opens; on desktop the panel then takes focus itself.
      launcherRef.current?.focus({ preventScroll: true });
      setOpen(true);
    }
  }, [open, close]);

  useEffect(() => {
    if (!visible || !open || isMobile) return;
    panelRef.current?.focus();
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape" &&
          !document.querySelector('[aria-modal="true"], [data-escape-defer]')) {
        event.stopPropagation();
        close();
      }
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [visible, open, isMobile, close]);

  return (
    <AskMasterContext value={{
      store,
      visible,
      isMobile,
      signedIn,
      locale,
      title: tAskMaster(locale, "title"),
      titleId,
      open,
      expanded,
      close,
      toggle,
      toggleExpanded: () => setExpanded((value) => !value),
      launcherRef,
      panelRef,
    }}>
      {children}
    </AskMasterContext>
  );
}

/**
 * The docked launcher button. Render it inside the existing chrome: the
 * desktop menu bar's right cluster (StudioShell passes it as MenuBar's
 * `askMasterAction`) or the mobile header (`MobileStudio`'s
 * `askMasterAction`). Desktop shows the label at wide widths and falls
 * back to icon-only; mobile is a round `size-11` touch button sized to
 * the header row and pinned to its far right with `ml-auto`.
 */
export function AskMasterLauncher() {
  const { visible, isMobile, title, open, toggle, launcherRef } = useAskMaster();
  if (!visible) return null;
  if (isMobile) {
    return (
      <Button
        ref={launcherRef}
        variant="primary"
        aria-label={title}
        title={title}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-ask-master-launcher=""
        className="ml-auto !size-11 shrink-0 !rounded-full !p-0"
        onClick={toggle}
      >
        <MessageCircle size={20} aria-hidden="true" />
      </Button>
    );
  }
  return (
    <Button
      ref={launcherRef}
      variant="primary"
      size="sm"
      aria-label={title}
      title={title}
      aria-haspopup="dialog"
      aria-expanded={open}
      data-ask-master-launcher=""
      className="h-[26px] shrink-0 px-2.5"
      onClick={toggle}
    >
      <MessageCircle size={14} aria-hidden="true" />
      <span className="hidden xl:inline">{title}</span>
    </Button>
  );
}

/**
 * The chat panel itself, mounted once at the StudioShell root: a bottom
 * sheet on mobile, and on desktop a dialog anchored below the menu bar
 * at the top-right, next to its launcher.
 */
export function AskMasterPanel() {
  const {
    store, visible, isMobile, signedIn, locale, titleId, open, expanded, close, toggleExpanded, panelRef,
  } = useAskMaster();
  if (!visible || !open) return null;

  const chat = (
    <AskMasterChat store={store} locale={locale} signedIn={signedIn} isMobile={isMobile}
      titleId={titleId} onClose={close} expanded={expanded}
      onToggleExpanded={isMobile ? undefined : toggleExpanded} />
  );

  if (isMobile) {
    return <BottomSheet labelledBy={titleId} onClose={close}>{chat}</BottomSheet>;
  }
  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-labelledby={titleId}
      tabIndex={-1}
      className={`fixed right-4 top-[calc(2.25rem+0.5rem)] z-[1040] flex max-h-[calc(100dvh-3.75rem)] max-w-[calc(100vw-2rem)] flex-col rounded-xl border border-studio-border-strong bg-studio-panel shadow-2xl outline-none ${
        expanded ? "h-[720px] w-[560px]" : "h-[560px] w-[380px]"
      }`}
    >
      {chat}
    </div>
  );
}
