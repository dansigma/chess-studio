import { buildRepertoireIndex } from "@/src/chess/repertoire-deviation";
import type { WeaponSearchInput, WeaponSearchResult } from "@/src/lib/prep/weapon-search";

import { OPENING_BOOK_MANIFEST } from "@/src/chess/opening-book-manifest";
import { OPENING_PREP_TABLE_VERSION } from "@/src/lib/prep/opening-prep-table";
import { MAIA_MODEL_URLS } from "./maia/model-sessions";

// Bump when the search, Stockfish, calibration or opponent model changes.
const SEARCH_VERSION = "weapon-search-v3-sf19-opponent-v1-ft-calibration-v1";

export function weaponSearchVersions(hasCountsBook: boolean): readonly string[] {
  return [SEARCH_VERSION, OPENING_PREP_TABLE_VERSION,
    hasCountsBook ? OPENING_BOOK_MANIFEST.countsFile : "no-counts", MAIA_MODEL_URLS.ft];
}

const STORE = "results";
const MAX_RESULTS = 24;

export async function weaponCacheKey(input: WeaponSearchInput, versions: readonly string[]) {
  const repertoire = input.repertoire && buildRepertoireIndex(input.repertoire);
  const history = Array.from(input.opponent.history, ([key, { own, otherSide }]) =>
    [key.toString(), [...own].sort(), otherSide] as const).sort();
  const moves = repertoire && Array.from(repertoire, ([fen, choices]) =>
    [fen, choices.map(choice => choice.uci).sort()] as const).sort();
  const lines = input.lines.map(line => [line.opening, line.startFen, line.openingPly, line.moves.slice(0, 40)]);
  const serialized = JSON.stringify([versions, lines, history, moves, input.opponent.rating,
    input.userColor, input.userRating, input.goal, input.soundMargin, input.maxNewMoves, input.avoidOpening, input.openingBudgetMs]);
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(serialized));
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
}

async function openCache(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("studio-weapon-search", 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function readWeaponCache(key: string): Promise<WeaponSearchResult | undefined> {
  const db = await openCache();
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction(STORE).objectStore(STORE).get(key);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

export async function writeWeaponCache(key: string, result: WeaponSearchResult): Promise<void> {
  const db = await openCache();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
      const store = tx.objectStore(STORE);
      store.put(result, key);
      const keys = store.getAllKeys();
      keys.onsuccess = () => {
        const overflow = keys.result.length - MAX_RESULTS;
        for (const old of keys.result.filter(old => old !== key).slice(0, Math.max(0, overflow))) {
          store.delete(old);
        }
      };
    });
  } finally {
    db.close();
  }
}

/** Read completed results directly, without starting an engine worker. */
export async function readCachedWeaponSearch(input: WeaponSearchInput, hasCountsBook: boolean) {
  try {
    return await readWeaponCache(await weaponCacheKey(input, weaponSearchVersions(hasCountsBook)));
  } catch {
    return undefined;
  }
}
