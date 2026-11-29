import { tAuth } from "@/src/i18n/auth-strings";
import { tStudioChrome } from "@/src/i18n/studio-chrome-strings";
import { useStudioStore } from "@/src/store/studio-store";
import { boardTitle } from "./dock-api";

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
