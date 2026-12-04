// SIG-1665: public display name validation, suggestion, and API client.
export const PUBLIC_DISPLAY_NAME_MIN = 2;
export const PUBLIC_DISPLAY_NAME_MAX = 24;

export function cleanPublicDisplayName(value: string): string | null {
  const cleaned = value.trim().replace(/\s+/g, " ");
  return cleaned.length >= PUBLIC_DISPLAY_NAME_MIN && cleaned.length <= PUBLIC_DISPLAY_NAME_MAX
    ? cleaned
    : null;
}

/**
 * Extracts the first word of the user's private account display name as an
 * initial suggestion for their public display name (owner-only).
 */
export function suggestPublicDisplayName(accountDisplayName: string | null | undefined): string {
  const first = (accountDisplayName ?? "").trim().split(/\s+/)[0] ?? "";
  const clipped = first.slice(0, PUBLIC_DISPLAY_NAME_MAX);
  return clipped.length >= PUBLIC_DISPLAY_NAME_MIN ? clipped : "";
}

export type PublicProfileResponse = {
  displayName: string | null;
  suggestion: string;
};

export type SavePublicProfileFailureReason = "invalid" | "rejected" | "rate_limited" | "error";

export type SavePublicProfileResult =
  | { ok: true; displayName: string }
  | { ok: false; reason: SavePublicProfileFailureReason };

export async function loadPublicProfile(fetchImpl: typeof fetch = fetch): Promise<PublicProfileResponse | null> {
  try {
    const response = await fetchImpl("/api/public-profile", { method: "GET" });
    if (!response.ok) return null;
    const payload = (await response.json().catch(() => null)) as
      | { displayName?: unknown; suggestion?: unknown }
      | null;
    if (!payload) return null;
    return {
      displayName: typeof payload.displayName === "string" ? payload.displayName : null,
      suggestion: typeof payload.suggestion === "string" ? payload.suggestion : "",
    };
  } catch {
    return null;
  }
}

export async function savePublicProfile(
  displayName: string,
  fetchImpl: typeof fetch = fetch,
): Promise<SavePublicProfileResult> {
  try {
    const response = await fetchImpl("/api/public-profile", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ displayName }),
    });
    const payload = (await response.json().catch(() => null)) as
      | { ok?: unknown; displayName?: unknown; reason?: unknown }
      | null;
    if (response.ok && payload?.ok === true && typeof payload.displayName === "string") {
      return { ok: true, displayName: payload.displayName };
    }
    const reason = payload?.reason;
    if (reason === "invalid" || reason === "rejected" || reason === "rate_limited") {
      return { ok: false, reason };
    }
    return { ok: false, reason: "error" };
  } catch {
    return { ok: false, reason: "error" };
  }
}
