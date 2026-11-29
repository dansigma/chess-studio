import { clientIp, createRouteLimiter, rateLimitKey } from "@/src/lib/rate-limit";
import { tooManyRequests } from "@/src/lib/rate-limit-response";
import { hashSharedBoardToken, isSharedBoardToken } from "@/src/lib/shared-boards";
import { createPublicServerSupabase } from "@/src/lib/supabase/server";
import { sharedBoardJson } from "../../shared";

export const dynamic = "force-dynamic";

const readLimiter = createRouteLimiter({ limit: 60, windowMs: 60_000, bindingName: "RL_60_MIN" });

export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }): Promise<Response> {
  const verdict = await readLimiter.checkAsync(rateLimitKey("shared-boards-view", clientIp(request.headers)));
  if (!verdict.ok) return tooManyRequests(verdict);

  const { token } = await params;
  if (!isSharedBoardToken(token)) return sharedBoardJson({ error: "not_found" }, 404);
  const supabase = createPublicServerSupabase();
  if (!supabase) return sharedBoardJson({ error: "unavailable" }, 503);

  const { data, error } = await supabase.rpc("shared_board_by_token", {
    p_token_hash: await hashSharedBoardToken(token),
  }).maybeSingle();
  if (error) return sharedBoardJson({ error: "unavailable" }, 503);
  return data ? sharedBoardJson(data) : sharedBoardJson({ error: "not_found" }, 404);
}
