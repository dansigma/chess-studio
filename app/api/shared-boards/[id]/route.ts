import { authorizeSharedBoardOwner, sharedBoardJson } from "../shared";

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const session = await authorizeSharedBoardOwner();
  if (session instanceof Response) return session;

  const { id } = await params;
  if (id.length !== 36 || !UUID.test(id)) return sharedBoardJson({ error: "invalid_id" }, 400);

  const { data, error } = await session.supabase.from("shared_boards")
    .update({ revoked_at: new Date().toISOString() })
    .eq("owner_id", session.userId)
    .eq("id", id)
    .is("revoked_at", null)
    .select("id")
    .maybeSingle();
  if (error) return sharedBoardJson({ error: "unavailable" }, 503);
  if (!data) return sharedBoardJson({ error: "not_found" }, 404);
  return new Response(null, { status: 204 });
}
