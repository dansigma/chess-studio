export const DOSSIER_GAME_LIMITS = [500, 1_000, 2_000] as const;
export const PLAYER_HISTORY_BATCH_SIZE = DOSSIER_GAME_LIMITS[2];
export const DOSSIER_PAUSE_MS = 60_000;

export function waitForDossierRetry(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, ms);
    function abort() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener("abort", abort, { once: true });
  });
}
