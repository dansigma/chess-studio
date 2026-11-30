// Bump when publishing a new immutable release. Release and format versions
// are independent. Changing this also invalidates the API's edge cache.
export const XD_DATABASE_VERSION = 4;
export const XD_LEGACY_RELEASE = 3;
export const XD_DATABASE_PREFIX = `xd-database/v${XD_DATABASE_VERSION}/`;

const XD_SHARED_GAME_ID_RELEASES: readonly number[] = [4, 5];

export function xdSameGameIds(a: number, b: number): boolean {
  return a === b || (XD_SHARED_GAME_ID_RELEASES.includes(a) && XD_SHARED_GAME_ID_RELEASES.includes(b));
}

export function xdGameStorageRelease(requested: string, active: number): number | null {
  if (requested === String(XD_LEGACY_RELEASE)) return XD_LEGACY_RELEASE;
  const release = Number(requested);
  return requested === String(release) && release <= active && xdSameGameIds(release, active) ? active : null;
}
