import { decodeMove } from "@/src/chess/opening-book-format";
import { error, positionQuery, serve } from "../shared";

export async function GET(request: Request) {
  const query = positionQuery(new URL(request.url).searchParams);
  if (!query) return error("fen is not a valid position");
  return serve(request, async (reader) => {
    const position = await reader.position(query.key);
    const index = await reader.hasPositionIndex();
    return Response.json({
      ...(index && { index }),
      // SIG-1723: the client resolves the catalog opening for the current line.
      opening: null,
      total: position?.total ?? 0,
      moves: position?.moves.map(({ code, ...stats }) => ({ uci: decodeMove(code), ...stats })) ?? [],
    });
  });
}
