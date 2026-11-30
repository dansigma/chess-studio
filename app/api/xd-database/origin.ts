/**
 * São Paulo origin for the release files (SIG-1583): an SSD copy of
 * `xd-database/v<N>/` behind Cloudflare Access. R2 stays the source of truth;
 * any origin failure falls back to it.
 */
import type { XdRangeSource } from "@/src/lib/xd-database/reader";

export type XdOriginEnv = { XD_ORIGIN_URL?: string; XD_ORIGIN_CLIENT_ID?: string; XD_ORIGIN_CLIENT_SECRET?: string };
export type XdOrigin = { url: string; clientId: string; clientSecret: string };

export const RANGE_TIMEOUT_MS = 800;
export const FILE_TIMEOUT_MS = 1500;
export const BREAKER_FAILURES = 3;
export const BREAKER_OPEN_MS = 30_000;

/** Null unless all three settings are present. */
export function xdOrigin(env: XdOriginEnv): XdOrigin | null {
  const { XD_ORIGIN_URL: url, XD_ORIGIN_CLIENT_ID: clientId, XD_ORIGIN_CLIENT_SECRET: clientSecret } = env;
  return url && clientId && clientSecret ? { url: url.replace(/\/+$/, ""), clientId, clientSecret } : null;
}

// Circuit breaker, per isolate.
let failures = 0;
let openUntil = 0;

/** False while the breaker is open. After the wait, one caller at a time gets to probe the origin. */
export function originAvailable(): boolean {
  if (failures < BREAKER_FAILURES) return true;
  const now = Date.now();
  if (now < openUntil) return false;
  openUntil = now + BREAKER_OPEN_MS;
  return true;
}

export function recordOriginResult(ok: boolean) {
  if (ok) {
    failures = 0;
  } else if (++failures >= BREAKER_FAILURES) {
    openUntil = Date.now() + BREAKER_OPEN_MS;
  }
}

export function resetOriginBreaker() {
  failures = 0;
  openUntil = 0;
}

/** Reads one range or whole file. Throws on anything but a complete answer. */
export async function readOrigin(
  origin: XdOrigin,
  version: number,
  ...[file, range]: Parameters<XdRangeSource>
): Promise<Uint8Array> {
  const headers: Record<string, string> = {
    "CF-Access-Client-Id": origin.clientId,
    "CF-Access-Client-Secret": origin.clientSecret,
  };
  if (range) headers.Range = `bytes=${range.start}-${range.end - 1}`;
  const response = await fetch(`${origin.url}/xd-database/v${version}/${file}`, {
    headers,
    // The edge range cache is the only cache. A redirect is an Access login page: never follow it.
    cache: "no-store",
    redirect: "manual",
    // Covers the body too.
    signal: AbortSignal.timeout(range ? RANGE_TIMEOUT_MS : FILE_TIMEOUT_MS),
  });
  const expected = range ? 206 : 200;
  // An HTML page is never a release file, and a whole file is cached as immutable.
  if (response.status !== expected || response.headers.get("Content-Type")?.startsWith("text/html")) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(`Origin answered ${response.status} for ${file}`);
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (range ? bytes.byteLength !== range.end - range.start : bytes.byteLength === 0) {
    throw new Error(`Origin sent ${bytes.byteLength} bytes for ${file}`);
  }
  return bytes;
}
