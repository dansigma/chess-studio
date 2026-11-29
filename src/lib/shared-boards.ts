export const SHARED_BOARD_PGN_MAX_BYTES = 2_000_000;
export const SHARED_BOARD_ACTIVE_LIMIT = 50;

const TOKEN_BYTES = 32;
const encoder = new TextEncoder();

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function generateSharedBoardToken(): string {
  return toHex(crypto.getRandomValues(new Uint8Array(TOKEN_BYTES)));
}

export function isSharedBoardToken(token: string): boolean {
  return token.length === TOKEN_BYTES * 2 && !/[^0-9a-f]/.test(token);
}

export async function hashSharedBoardToken(token: string): Promise<string> {
  return toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(token))));
}

export function validateSharedBoardSnapshot(body: unknown) {
  if (!body || typeof body !== "object") return { error: "invalid_body" } as const;
  const { title, pgn, orientation } = body as Record<string, unknown>;
  if (typeof title !== "string" || typeof pgn !== "string"
    || title.includes("\0") || pgn.includes("\0")
    || (orientation !== "white" && orientation !== "black")) {
    return { error: "invalid_body" } as const;
  }
  if (encoder.encode(pgn).byteLength > SHARED_BOARD_PGN_MAX_BYTES) {
    return { error: "pgn_too_large" } as const;
  }
  return { snapshot: { title, pgn, orientation } } as const;
}
