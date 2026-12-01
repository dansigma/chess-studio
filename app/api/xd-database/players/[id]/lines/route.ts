import { error, playerLines, serve, type IdParams } from "../../../shared";

export async function GET(request: Request, { params }: IdParams) {
  const { id } = await params;
  const { searchParams } = new URL(request.url);
  const offset = Number(searchParams.get("offset") ?? 0);
  const full = searchParams.get("full") === "1";
  if (!Number.isSafeInteger(offset) || offset < 0) return error("Invalid offset", 400);
  return serve(request, async (reader) => {
    const player = await reader.playerById(id);
    if (!player) return error("Player not found", 404);
    return Response.json({ name: player.name, ...await playerLines(reader, player, offset, full) });
  });
}
