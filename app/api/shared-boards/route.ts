import { createRouteLimiter, rateLimitKey } from "@/src/lib/rate-limit";
import { tooManyRequests } from "@/src/lib/rate-limit-response";
import { readCapped, UpstreamPayloadTooLargeError } from "@/src/lib/read-capped";
import {
  generateSharedBoardToken,
  hashSharedBoardToken,
  SHARED_BOARD_ACTIVE_LIMIT,
  SHARED_BOARD_PGN_MAX_BYTES,
  validateSharedBoardSnapshot,
} from "@/src/lib/shared-boards";
import { authorizeSharedBoardOwner, sharedBoardJson } from "./shared";

const createLimiter = createRouteLimiter({ limit: 30, windowMs: 60_000, bindingName: "RL_30_MIN" });
// JSON escapes can take six bytes per PGN byte, plus room for other fields.
const MAX_REQUEST_BYTES = SHARED_BOARD_PGN_MAX_BYTES * 6 + 65_536;

export async function POST(request: Request): Promise<Response> {
  const session = await authorizeSharedBoardOwner();
  if (session instanceof Response) return session;

  const { supabase, userId } = session;
  const verdict = await createLimiter.checkAsync(rateLimitKey("shared-boards-create", userId));
  if (!verdict.ok) return tooManyRequests(verdict);

  let body: unknown;
  try {
    body = JSON.parse(await readCapped(request, MAX_REQUEST_BYTES));
  } catch (error) {
    return error instanceof UpstreamPayloadTooLargeError
      ? sharedBoardJson({ error: "body_too_large" }, 413)
      : sharedBoardJson({ error: "invalid_body" }, 400);
  }

  const validated = validateSharedBoardSnapshot(body);
  if (validated.error) {
    return sharedBoardJson({ error: validated.error }, validated.error === "pgn_too_large" ? 413 : 400);
  }

  const { count, error: countError } = await supabase.from("shared_boards")
    .select("id", { count: "exact", head: true })
    .eq("owner_id", userId)
    .is("revoked_at", null)
    .gt("expires_at", new Date().toISOString());
  if (countError || count === null) return sharedBoardJson({ error: "unavailable" }, 503);
  if (count >= SHARED_BOARD_ACTIVE_LIMIT) {
    return sharedBoardJson({ error: "quota_shared_boards" }, 409);
  }

  const token = generateSharedBoardToken();
  const { data, error } = await supabase.from("shared_boards")
    .insert({ ...validated.snapshot, owner_id: userId, token_hash: await hashSharedBoardToken(token) })
    .select("id, expires_at")
    .single();
  if (error?.code === "P0001" && error.message === "quota_shared_boards") {
    return sharedBoardJson({ error: "quota_shared_boards" }, 409);
  }
  if (error || !data) return sharedBoardJson({ error: "unavailable" }, 503);
  return sharedBoardJson({ id: data.id, token, expiresAt: data.expires_at }, 201);
}

export async function GET(): Promise<Response> {
  const session = await authorizeSharedBoardOwner();
  if (session instanceof Response) return session;

  const { data, error } = await session.supabase.from("shared_boards")
    .select("id, title, orientation, created_at, expires_at")
    .eq("owner_id", session.userId)
    .is("revoked_at", null)
    .gt("expires_at", new Date().toISOString())
    .order("created_at", { ascending: false });
  if (error) return sharedBoardJson({ error: "unavailable" }, 503);
  return sharedBoardJson({
    links: data.map(({ created_at, expires_at, ...link }) => ({
      ...link, createdAt: created_at, expiresAt: expires_at,
    })),
  });
}
