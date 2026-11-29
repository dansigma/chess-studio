import type { PlayerGame } from "@/src/lib/player-types";

export type ChesscomDossierMonth = {
  games: PlayerGame[];
  etag: string | null;
  current: boolean;
};

function openCache(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("studio-chesscom-dossier", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("months");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function accessMonth(key: string, entry?: ChesscomDossierMonth): Promise<ChesscomDossierMonth | undefined> {
  try {
    const db = await openCache();
    try {
      return await new Promise((resolve, reject) => {
        const transaction = db.transaction("months", entry ? "readwrite" : "readonly");
        const months = transaction.objectStore("months");
        const request = entry ? months.put(entry, key) : months.get(key);
        transaction.oncomplete = () => resolve(entry ?? request.result);
        transaction.onabort = () => reject(transaction.error);
      });
    } finally {
      db.close();
    }
  } catch {
    // Storage may be disabled or full. The active dossier still works in memory.
    return undefined;
  }
}

export const chesscomDossierCache = {
  read: (key: string) => accessMonth(key),
  write: (key: string, entry: ChesscomDossierMonth) => accessMonth(key, entry),
};
