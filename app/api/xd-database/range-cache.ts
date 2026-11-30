import { XD_DATABASE_VERSION } from "@/src/lib/xd-database/manifest";
import type { XdFileName, XdRangeSource } from "@/src/lib/xd-database/reader";
import { deferCacheWrite, forcedOrigin, recordCache } from "./timing";

export function xdEdgeCache() {
  return (globalThis.caches as (CacheStorage & { default?: Cache }) | undefined)?.default;
}

const RANGED_FILES = new Set<XdFileName>([
  "tree.bin", "games.bin", "players.bin", "player-games.bin", "position-games.bin",
  "warm.bin", "warm-large.bin", "cold.bin", "game-meta.bin",
  "warm.idx", "cold.idx", "games.idx", "players.idx", "tree.idx",
]);
const WHOLE_FILES = new Set<XdFileName>(["tree.idx", "games.idx", "players.idx", "manifest.json", "warm.idx", "cold.idx", "rating-cuts.bin"]);

/** All files are immutable per version, so ranges and whole index files are cached at the edge. */
export function cacheXdRanges(origin: string, source: XdRangeSource, version = XD_DATABASE_VERSION): XdRangeSource {
  return async (file, range) => {
    if (range ? !RANGED_FILES.has(file) : !WHOLE_FILES.has(file)) return source(file, range);
    // A benchmark read forced to R2 or the origin measures that source: ranges skip the cache.
    // Whole index files stay cached, as they are once an isolate is warm.
    if (range && forcedOrigin() !== undefined) return source(file, range);

    const suffix = range ? `${range.start}-${range.end}` : "full";
    const key = `${origin}/api/xd-database/__range/v${version}/${file}/${suffix}`;
    const edge = xdEdgeCache();
    if (!edge) return source(file, range);
    const valid = (length: number) => range ? length === range.end - range.start : length > 0;

    try {
      const cached = await edge.match(key);
      if (cached?.ok) {
        const bytes = await cached.arrayBuffer();
        if (valid(bytes.byteLength)) {
          recordCache(true);
          return new Uint8Array(bytes);
        }
      }
    } catch {
      // A failed cache read can be served from R2.
    }
    recordCache(false);

    const bytes = await source(file, range);
    if (valid(bytes.byteLength)) {
      await deferCacheWrite(() => edge.put(key, new Response(bytes as Uint8Array<ArrayBuffer>, {
        headers: { "Cache-Control": "public, max-age=31536000, immutable" },
      })));
    }
    return bytes;
  };
}
