import { clientIp, createRouteLimiter, rateLimitKey } from "@/src/lib/rate-limit";
import { tooManyRequests } from "@/src/lib/rate-limit-response";
import { loadSharedBoardSnapshot } from "@/src/lib/shared-board-server";
import { sharedBoardJson } from "../../shared";

export const dynamic = "force-dynamic";

const readLimiter = createRouteLimiter({ limit: 60, windowMs: 60_000, bindingName: "RL_60_MIN" });

export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }): Promise<Response> {
  const verdict = await readLimiter.checkAsync(rateLimitKey("shared-boards-view", clientIp(request.headers)));
  if (!verdict.ok) return tooManyRequests(verdict);

  const { token } = await params;
  // SIG-1724: revoked, expired and unknown tokens all resolve to not_found
  // here (the RPC filters them alike), so the answer is 404 — never a board.
  const loaded = await loadSharedBoardSnapshot(token);
  if (loaded.status === "ok") return sharedBoardJson(loaded.snapshot);
  if (loaded.status === "not_found") return sharedBoardJson({ error: "not_found" }, 404);
  return sharedBoardJson({ error: "unavailable" }, 503);
}
