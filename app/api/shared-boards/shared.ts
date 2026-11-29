import { createServerSupabase } from "@/src/lib/supabase/server";

export function sharedBoardJson(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function authorizeSharedBoardOwner() {
  const supabase = await createServerSupabase();
  if (!supabase) return sharedBoardJson({ error: "unavailable" }, 503);
  const { data, error } = await supabase.auth.getUser();
  if (error || !data?.user) return sharedBoardJson({ error: "unauthorized" }, 401);
  return { supabase, userId: data.user.id };
}
