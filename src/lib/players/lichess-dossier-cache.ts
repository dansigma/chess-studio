import type { PlayerGame } from "@/src/lib/player-types";

export type DossierCacheEntry = {
  games: PlayerGame[];
  exhausted: boolean;
};

type CachedPlayer = {
  username: string;
  accessedAt: number;
  filters: Record<string, DossierCacheEntry>;
};

const MAX_PLAYERS = 20;

function openCache(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("studio-lichess-dossier", 1);
    request.onupgradeneeded = () => {
      const players = request.result.createObjectStore("players", { keyPath: "username" });
      players.createIndex("accessedAt", "accessedAt");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function accessCache(username: string, filter: string, entry?: DossierCacheEntry): Promise<DossierCacheEntry | undefined> {
  try {
    const db = await openCache();
    try {
      return await new Promise((resolve, reject) => {
        const transaction = db.transaction("players", "readwrite");
        const players = transaction.objectStore("players");
        const request = players.get(username);
        let result: DossierCacheEntry | undefined;
        request.onsuccess = () => {
          const player: CachedPlayer = request.result ?? { username, accessedAt: 0, filters: {} };
          if (entry) player.filters[filter] = entry;
          result = player.filters[filter];
          if (!request.result && !entry) return;
          player.accessedAt = Date.now();
          players.put(player);
          if (!entry) return;

          const count = players.count();
          count.onsuccess = () => {
            let excess = count.result - MAX_PLAYERS;
            if (excess <= 0) return;
            const oldest = players.index("accessedAt").openKeyCursor();
            oldest.onsuccess = () => {
              const cursor = oldest.result;
              if (!cursor || excess <= 0) return;
              if (cursor.primaryKey !== username) {
                players.delete(cursor.primaryKey);
                excess -= 1;
              }
              cursor.continue();
            };
          };
        };
        transaction.oncomplete = () => resolve(result);
        transaction.onabort = () => reject(transaction.error);
      });
    } finally {
      db.close();
    }
  } catch {
    // Storage may be disabled or full. The download still works in memory.
    return undefined;
  }
}

export const lichessDossierCache = {
  read: (username: string, filter: string) => accessCache(username, filter),
  write: (username: string, filter: string, entry: DossierCacheEntry) => accessCache(username, filter, entry),
};
