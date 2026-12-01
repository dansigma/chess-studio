import type { OverviewColor } from "@/src/lib/my-games/overview-filters";
import type { PlayerGame } from "@/src/lib/player-types";
import { readCapped } from "../read-capped";
import { compactChesscomGame, type ChesscomArchiveGame } from "./chesscom";
import { chesscomDossierCache, type ChesscomDossierMonth } from "./chesscom-dossier-cache";
import { DOSSIER_GAME_LIMITS, DOSSIER_PAUSE_MS, waitForDossierRetry } from "./dossier-download";
import { streamArrayTail } from "./json-array-stream";
import { GAMES_TIMEOUT_MS, MAX_ARCHIVE_STREAM_BYTES } from "./shared";

export const CHESSCOM_DOSSIER_TIME_CLASSES = ["blitz", "rapid", "daily"] as const;

const MAX_REPORT_MONTHS = 60;
const MAX_GAMES = DOSSIER_GAME_LIMITS[2];
let downloadQueue: Promise<unknown> = Promise.resolve();
let resumeAt = 0;

type Options = {
  username: string;
  color: OverviewColor;
  timeClass: string;
  limit: number;
  fullHistory?: boolean;
  signal: AbortSignal;
  onProgress: (result: ChesscomDossierResult) => void;
  onPause: (paused: boolean) => void;
};

export type ChesscomDossierResult = {
  games: PlayerGame[];
  partial: boolean;
  hasMore: boolean;
};

export type ChesscomDossierSession = {
  months: string[] | null;
  entries: Map<string, ChesscomDossierMonth>;
};

async function fetchArchive(url: string, { signal, onPause }: Options, etag?: string | null) {
  for (let attempt = 0; attempt < 2; attempt++) {
    signal.throwIfAborted();
    const pause = resumeAt - Date.now();
    if (pause > 0) {
      onPause(true);
      await waitForDossierRetry(pause, signal);
      onPause(false);
    }

    const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(GAMES_TIMEOUT_MS)]);
    let response: Response;
    if (etag) {
      try {
        response = await fetch(url, { headers: { "If-None-Match": etag }, cache: "no-store", signal: requestSignal });
      } catch (error) {
        if (!(error instanceof TypeError) || requestSignal.aborted) throw error;
        // If CORS disallows the conditional header, let the browser revalidate.
        response = await fetch(url, { cache: "no-cache", signal: requestSignal });
      }
    } else {
      response = await fetch(url, { cache: "no-cache", signal: requestSignal });
    }
    if (response.status !== 429) return response;

    resumeAt = Date.now() + DOSSIER_PAUSE_MS;
    await response.body?.cancel().catch(() => {});
  }
  throw new Error("Chess.com archives rate limited");
}

async function readArchiveList(base: string, options: Options): Promise<string[]> {
  const response = await fetchArchive(`${base}/archives`, options);
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    if (response.status === 404) return [];
    throw new Error(`Chess.com archives responded ${response.status}`);
  }
  const payload = JSON.parse(await readCapped(response, 512 * 1024)) as { archives?: string[] };
  const months = payload.archives?.map((url) => url.match(/\/(\d{4})\/(0[1-9]|1[0-2])$/)?.[0]);
  return [...new Set(months?.filter((month) => month !== undefined))].sort().reverse().slice(0, options.fullHistory ? undefined : MAX_REPORT_MONTHS);
}

async function readMonth(
  url: string,
  month: string,
  current: boolean,
  cached: ChesscomDossierMonth | undefined,
  options: Options,
) {
  const { username, color, timeClass } = options;
  const response = await fetchArchive(url, options, cached?.etag);
  if (response.status === 304 && cached) {
    return { entry: { ...cached, current }, truncated: false };
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new Error(`Chess.com archive responded ${response.status}`);
  }

  const result = await streamArrayTail<ChesscomArchiveGame>(response.body, {
    arrayKey: "games",
    keepLast: options.fullHistory ? Infinity : MAX_GAMES,
    maxBytes: MAX_ARCHIVE_STREAM_BYTES,
    accept: (game) => {
      if (game.rules && game.rules !== "chess") return false;
      if (!options.fullHistory && !CHESSCOM_DOSSIER_TIME_CLASSES.some((value) => value === game.time_class)) return false;
      if (timeClass !== "all" && timeClass !== game.time_class) return false;
      const white = game.white?.username?.toLowerCase() === username;
      const black = game.black?.username?.toLowerCase() === username;
      return color === "white" ? white : color === "black" ? black : white || black;
    },
  });
  if (!result.foundArray && !result.truncated) throw new Error("Chess.com archive has no games array");

  const fallbackStart = Number(month.replaceAll("/", "")) * MAX_GAMES;
  return {
    entry: {
      games: result.items.map((raw, index) => compactChesscomGame(raw, username, fallbackStart + index)).reverse(),
      etag: response.headers.get("etag"),
      current,
    },
    truncated: result.truncated,
  };
}

async function walkArchives(session: ChesscomDossierSession, options: Options): Promise<ChesscomDossierResult> {
  const { username, color, timeClass, limit, signal, onProgress, fullHistory } = options;
  const base = `https://api.chess.com/pub/player/${encodeURIComponent(username)}/games`;
  signal.throwIfAborted();
  session.months ??= await readArchiveList(base, options);
  const now = new Date();
  const currentMonth = `/${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
  const games = new Map<string, PlayerGame>();
  let partial = false;
  const result = (hasMore: boolean) => ({ games: [...games.values()], partial, hasMore: (fullHistory || limit < MAX_GAMES) && hasMore });

  for (const [index, month] of session.months.entries()) {
    signal.throwIfAborted();
    const key = `chesscom:${username}:${month.slice(1).replace("/", "-")}:${color}:${timeClass}${fullHistory ? ":full" : ""}`;
    let entry = session.entries.get(key);
    if (!entry) {
      try {
        const cached = await chesscomDossierCache.read(key);
        const current = month === currentMonth;
        // A snapshot taken before the month ended may still be missing its final games.
        if (cached && !current && !cached.current) {
          entry = cached;
          session.entries.set(key, entry);
        } else {
          const downloaded = await readMonth(base + month, month, current, cached, options);
          signal.throwIfAborted();
          entry = downloaded.entry;
          if (downloaded.truncated) {
            partial = true;
          } else {
            session.entries.set(key, entry);
            await chesscomDossierCache.write(key, entry);
          }
        }
      } catch {
        signal.throwIfAborted();
        partial = true;
        continue;
      }
    }
    signal.throwIfAborted();
    for (const [gameIndex, game] of entry.games.entries()) {
      if (!games.has(game.id)) games.set(game.id, game);
      if (games.size === limit) {
        return result(gameIndex + 1 < entry.games.length || index + 1 < session.months.length);
      }
    }
    onProgress(result(true));
  }
  return result(false);
}

export function downloadChesscomDossierGames(session: ChesscomDossierSession, options: Options) {
  const download = downloadQueue.then(() => walkArchives(session, { ...options, username: options.username.toLowerCase() }));
  downloadQueue = download.catch(() => {});
  return download;
}
