import type { ModelGame } from "@/src/chess/model-games";
import { fetchXdDatabase, xdGameDate, xdResponseRelease, type XdGamePage } from "@/src/lib/xd-database/client";

const MODEL_GAME_LIMIT = 3;
const MODEL_GAME_TIMEOUT_MS = 2500;

export async function findModelGames(
  fen: string,
  userColor: "white" | "black",
  signal: AbortSignal,
  fetchImpl?: typeof fetch,
): Promise<ModelGame[]> {
  const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(MODEL_GAME_TIMEOUT_MS)]);
  const results = userColor === "white"
    ? ["1-0", "1/2-1/2", "0-1"]
    : ["0-1", "1/2-1/2", "1-0"];
  const games: ModelGame[] = [];
  try {
    for (const result of results) {
      // The position endpoint orders postings by average rating, then date.
      // A filtered page can be empty and still have a cursor.
      const query = new URLSearchParams({ fen, result });
      while (games.length < MODEL_GAME_LIMIT) {
        requestSignal.throwIfAborted();
        const response = await fetchXdDatabase(`games?${query}`, requestSignal, fetchImpl);
        const xdRelease = xdResponseRelease(response);
        const page: XdGamePage = await response.json();
        for (const { id, white, black, whiteElo, blackElo, date, result } of page.games) {
          const year = xdGameDate(date)?.slice(0, 4);
          games.push({ id, xdRelease, white, black, whiteElo, blackElo, year: year ? Number(year) : null, result });
          if (games.length === MODEL_GAME_LIMIT) return games;
        }
        if (page.nextCursor === null) break;
        query.set("cursor", String(page.nextCursor));
      }
    }
    return games;
  } catch {
    return [];
  }
}
