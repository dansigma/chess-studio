import type { PlayerGame } from "@/src/lib/player-types";
import { mapLichessGame, type LichessGameJson } from "./lichess-game";

export const LICHESS_DOSSIER_PERFS = ["blitz", "rapid", "classical", "correspondence"] as const;
export const LICHESS_DOSSIER_LIMITS = [500, 1_000, 2_000] as const;

const PAUSE_MS = 60_000;
let downloadQueue: Promise<unknown> = Promise.resolve();
let resumeAt = 0;

function wait(ms: number, signal: AbortSignal): Promise<void> {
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

export function mergeDossierGames(previous: PlayerGame[], incoming: PlayerGame[], limit: number): PlayerGame[] {
  const byId = new Map(previous.map((game) => [game.id, game]));
  for (const game of incoming) byId.set(game.id, game);
  return [...byId.values()].sort((a, b) => (b.playedAt ?? 0) - (a.playedAt ?? 0)).slice(0, limit);
}

export async function readLichessDossierStream(
  body: ReadableStream<Uint8Array>,
  username: string,
  signal: AbortSignal,
  onBatch: (batch: PlayerGame[]) => void,
): Promise<number> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  let batch: PlayerGame[] = [];
  let count = 0;
  let publishedAt = -Infinity;

  function consume(lines: string[]) {
    for (const line of lines) {
      if (!line.trim()) continue;
      let raw: LichessGameJson;
      try {
        raw = JSON.parse(line) as LichessGameJson;
      } catch {
        // Same rule as the server loader: one malformed line never fails the download.
        console.warn("Skipping malformed NDJSON line in Lichess export");
        continue;
      }
      batch.push(mapLichessGame(raw, username, count++));
    }
  }

  function publish() {
    if (!batch.length) return;
    onBatch(batch);
    batch = [];
    publishedAt = Date.now();
  }

  function abort() {
    void reader.cancel(signal.reason).catch(() => {});
  }

  signal.addEventListener("abort", abort, { once: true });
  try {
    signal.throwIfAborted();
    while (true) {
      const { value, done } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      const lines = (pending + decoder.decode(value, { stream: true })).split("\n");
      pending = lines.pop() ?? "";
      consume(lines);
      if (batch.length >= 20 || Date.now() - publishedAt >= 250) publish();
    }
    consume([pending + decoder.decode()]);
    publish();
    return count;
  } finally {
    signal.removeEventListener("abort", abort);
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

type DownloadOptions = {
  username: string;
  color: string;
  perfType: string;
  max: number;
  since?: number;
  until?: number;
  signal: AbortSignal;
  onBatch: (games: PlayerGame[]) => void;
  onPause: (paused: boolean) => void;
};

export function downloadLichessDossierGames(options: DownloadOptions): Promise<number> {
  const { username, color, perfType, max, since, until, signal, onBatch, onPause } = options;
  const params = new URLSearchParams({
    max: String(max),
    perfType,
    clocks: "true",
    opening: "true",
    moves: "true",
  });
  if (color !== "all") params.set("color", color);
  if (since !== undefined) params.set("since", String(since));
  if (until !== undefined) params.set("until", String(until));
  const url = `https://lichess.org/api/games/user/${encodeURIComponent(username)}?${params}`;

  const download = downloadQueue.then(async () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      signal.throwIfAborted();
      const pause = resumeAt - Date.now();
      if (pause > 0) {
        onPause(true);
        await wait(pause, signal);
        onPause(false);
      }
      const response = await fetch(url, {
        headers: { Accept: "application/x-ndjson" },
        cache: "no-store",
        signal,
      });
      if (response.status === 429) {
        resumeAt = Date.now() + PAUSE_MS;
        await response.body?.cancel().catch(() => {});
        continue;
      }
      if (response.status === 404) {
        await response.body?.cancel().catch(() => {});
        return 0;
      }
      if (!response.ok || !response.body) {
        await response.body?.cancel().catch(() => {});
        throw new Error("Lichess game export failed");
      }
      return readLichessDossierStream(response.body, username, signal, onBatch);
    }
    throw new Error("Lichess game export rate limited");
  });
  downloadQueue = download.catch(() => {});
  return download;
}
