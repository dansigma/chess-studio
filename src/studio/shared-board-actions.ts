import { fenToCopy } from "@/src/chess/copy-board";
import { isLegalSetupFen } from "@/src/chess/setup-fen";
import { shareBoardUrl } from "@/src/chess/share-board";
import { getFenAt } from "@/src/chess/tree";
import { tAuth } from "@/src/i18n/auth-strings";
import { tStudioChrome } from "@/src/i18n/studio-chrome-strings";
import { useStudioStore } from "@/src/store/studio-store";
import { boardTitle } from "./dock-api";

// SIG-1753: the File menu and the mobile sheet's priority section share the
// copy-FEN / share-board actions (moved verbatim from MenuBarFileMenu) so
// the mobile order cannot drift from the desktop behavior. Neither closes a
// menu — callers own that (the desktop menu closes after the copy; the
// mobile sheet closes before the share dialog opens).
export async function copyActiveFen(): Promise<void> {
  const { active, setStatus, settings: { locale } } = useStudioStore.getState();
  try {
    const session = active();
    const fen = fenToCopy(getFenAt(session.tree, session.path));
    await navigator.clipboard.writeText(fen);
    setStatus(tStudioChrome(locale, "chrome.status.fenCopied"));
  } catch {
    setStatus(tStudioChrome(locale, "chrome.status.fenFailed"));
  }
}

export async function shareActiveBoard(onShare: (url: string, copied: boolean) => void): Promise<void> {
  const { active, setStatus, settings: { locale } } = useStudioStore.getState();
  let url: string;
  try {
    const session = active();
    const fen = fenToCopy(getFenAt(session.tree, session.path));
    if (!isLegalSetupFen(fen)) {
      setStatus(tStudioChrome(locale, "chrome.status.cannotShare"));
      return;
    }
    url = shareBoardUrl(window.location.origin, fen);
  } catch {
    setStatus(tStudioChrome(locale, "chrome.status.cannotShare"));
    return;
  }
  let copied = false;
  try {
    await navigator.clipboard.writeText(url);
    copied = true;
  } catch {
    copied = false;
  }
  onShare(url, copied);
}

export function showSharedBoardSignInHint() {
  const { setStatus, settings: { locale } } = useStudioStore.getState();
  setStatus(tAuth(locale, "auth.heading.signinSubtitle"));
}

export async function shareActiveBoardLink() {
  const { active, user, exportActivePgn, setStatus, settings: { locale } } = useStudioStore.getState();
  if (!user) {
    showSharedBoardSignInHint();
    return;
  }

  let url: string;
  try {
    const { title, orientation } = active();
    const response = await fetch("/api/shared-boards", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: boardTitle(locale, title), pgn: exportActivePgn(), orientation }),
    });
    if (response.status === 401) {
      showSharedBoardSignInHint();
      return;
    }
    if (!response.ok) {
      const key = response.status === 409 ? "chrome.shared.quota"
        : response.status === 413 ? "chrome.shared.tooLarge" : "chrome.shared.createFailed";
      setStatus(tStudioChrome(locale, key));
      return;
    }
    const { token } = await response.json();
    url = new URL(`/shared/${encodeURIComponent(token)}`, window.location.origin).toString();
  } catch {
    setStatus(tStudioChrome(locale, "chrome.shared.createFailed"));
    return;
  }

  try {
    await navigator.clipboard.writeText(url);
    setStatus(tStudioChrome(locale, "chrome.shared.copied"));
  } catch {
    useStudioStore.setState({ sharedLinksDialog: { kind: "copy", url } });
  }
}

export function openSharedLinks() {
  if (!useStudioStore.getState().user) {
    showSharedBoardSignInHint();
    return;
  }
  useStudioStore.setState({ sharedLinksDialog: { kind: "list" } });
}
