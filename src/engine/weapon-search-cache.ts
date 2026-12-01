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

async function sha256(text: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
}

// Every opening card of a dossier shares one opponent history and one repertoire;
// digest each object once instead of re-serializing it per card (~0.5 s each).
const historyDigests = new WeakMap<object, Promise<string>>();
const repertoireDigests = new WeakMap<object, Promise<string>>();

function historyDigest(history: WeaponSearchInput["opponent"]["history"]): Promise<string> {
  let digest = historyDigests.get(history);
  if (!digest) {
    const entries = Array.from(history, ([key, { own, otherSide }]) =>
      [key.toString(), [...own].sort(), otherSide] as const).sort();
    digest = sha256(JSON.stringify(entries)).catch((error: unknown) => {
      historyDigests.delete(history);
      throw error;
    });
    historyDigests.set(history, digest);
  }
  return digest;
}

function repertoireDigest(tree: NonNullable<WeaponSearchInput["repertoire"]>): Promise<string> {
  let digest = repertoireDigests.get(tree);
  if (!digest) {
    const moves = Array.from(buildRepertoireIndex(tree), ([fen, choices]) =>
      [fen, choices.map(choice => choice.uci).sort()] as const).sort();
    digest = sha256(JSON.stringify(moves)).catch((error: unknown) => {
      repertoireDigests.delete(tree);
      throw error;
    });
    repertoireDigests.set(tree, digest);
  }
  return digest;
}

export async function weaponCacheKey(input: WeaponSearchInput, versions: readonly string[]) {
  const [history, moves] = await Promise.all([
    historyDigest(input.opponent.history),
    input.repertoire ? repertoireDigest(input.repertoire) : undefined,
  ]);
  const lines = input.lines.map(line => line.searchAtEnd
    ? [line.opening, line.startFen, line.openingPly, line.moves, true]
    : [line.opening, line.startFen, line.openingPly, line.moves.slice(0, 40)]);
  return sha256(JSON.stringify([versions, lines, history, moves, input.opponent.rating,
    input.userColor, input.userRating, input.goal, input.soundMargin, input.maxNewMoves, input.avoidOpening, input.openingBudgetMs]));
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
