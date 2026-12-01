import { tLibrary } from "@/src/i18n/library-strings";
import { useStudioStore } from "@/src/store/studio-store";
import { openPlayerPanel, openPrepWeaponsPanel, revealExplorerPanel } from "./dock-api";
import { prepareLine } from "./library/dossier/prepare-line";
import type { PrepPanelParams } from "./prep-panel-params";

export function openPreparationLayout({ path, ...opponent }: PrepPanelParams & { path: string[] }): void {
  const { accounts, opponentColor, displayName } = opponent;
  const state = useStudioStore.getState();
  const title = tLibrary(state.settings.locale, "library.dossier.preparationLayout");
  prepareLine(path, opponentColor, { atEnd: true, explorer: false, title });
  if (accounts[0]) {
    const player = { ...accounts[0], displayName };
    state.openPlayerView(player, opponentColor);
    openPlayerPanel(undefined, { player, color: opponentColor, result: "all", colorLocked: true });
  }
  revealExplorerPanel("xadrez-digital");
  openPrepWeaponsPanel(opponent);
}
