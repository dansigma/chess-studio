import type { PlayerColorFilter, PlayerHit } from "@/src/lib/player-types";
import { useStudioStore } from "@/src/store/studio-store";
import { useLibraryStore } from "../library-store";
import { useDossierStore } from "./dossier-store";

/** Opens the Library's Players tab with this player preselected. */
export function openPlayerDossier(player: PlayerHit, color: PlayerColorFilter = "all", prepare = false): void {
  useDossierStore.getState().openPlayer(player, color, prepare);
  useLibraryStore.getState().setMode("players");
  useStudioStore.getState().setWorkspaceView("library");
}

/** Opens the Library's Players tab without changing the selected dossier. */
export function openPlayersLibrary(): void {
  useLibraryStore.getState().setMode("players");
  useStudioStore.getState().setWorkspaceView("library");
}
