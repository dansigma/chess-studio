import type { GameTree } from "@/src/chess/tree";
import type { PreparationInput } from "@/src/lib/prep/preparation-board";
import type { WeaponProgress, WeaponSearchInput, WeaponSearchResult } from "@/src/lib/prep/weapon-search";

export type { WeaponLine, WeaponProgress, WeaponSearchInput, WeaponSearchResult, WeaponResult } from "@/src/lib/prep/weapon-search";

export { PREP_TABLE_UNAVAILABLE } from "@/src/lib/prep/weapon-search";

export type WeaponWorkerMessage<Result, Progress> =
  | { progress: Progress }
  | { result: Result }
  | { error: string };

export function runPreparation(input: PreparationInput, options: {
  signal: AbortSignal;
  onProgress: (nodes: number) => void;
}): Promise<GameTree> {
  return runWorker<GameTree, number>({ preparation: input }, options);
}

/** Starts a browser search. Aborting rejects with the signal's reason and terminates its workers. */
export async function runWeaponSearch(input: WeaponSearchInput, options: {
  signal?: AbortSignal;
  onProgress?: (progress: WeaponProgress) => void;
} = {}): Promise<WeaponSearchResult> {
  return runWorker<WeaponSearchResult, WeaponProgress>(input, options);
}

async function runWorker<Result, Progress>(
  input: WeaponSearchInput | { preparation: PreparationInput },
  { signal, onProgress }: { signal?: AbortSignal; onProgress?: (progress: Progress) => void },
): Promise<Result> {
  signal?.throwIfAborted();
  const worker = new Worker(new URL("./weapon-search.worker.ts", import.meta.url), { type: "module", name: "weapon-search" });
  let abort: (() => void) | undefined;
  try {
    return await new Promise<Result>((resolve, reject) => {
      abort = () => reject(signal?.reason);
      signal?.addEventListener("abort", abort, { once: true });
      worker.onmessage = ({ data }: MessageEvent<WeaponWorkerMessage<Result, Progress>>) => {
        if ("result" in data) resolve(data.result);
        else if ("error" in data) reject(new Error(data.error));
        else {
          try {
            onProgress?.(data.progress);
          } catch (error) {
            reject(error);
          }
        }
      };
      worker.onerror = event => reject(new Error(event.message || "Opening preparation worker failed"));
      worker.onmessageerror = () => reject(new Error("Invalid opening preparation worker response"));
      worker.postMessage(input);
    });
  } finally {
    if (abort) signal?.removeEventListener("abort", abort);
    worker.terminate();
  }
}
