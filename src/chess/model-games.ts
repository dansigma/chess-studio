export type ModelGame = {
  id: number;
  xdRelease?: number;
  white: string;
  black: string;
  whiteElo: number | null;
  blackElo: number | null;
  year: number | null;
  result: "1-0" | "1/2-1/2" | "0-1";
};

export function modelGameCommand(games: readonly ModelGame[]): string {
  if (!games.length) return "[%xdgames -]";
  // Keep IDs explicit and encode the display fields so they survive PGN comment delimiters.
  const ids = games.map(game => game.id).join(",");
  const details = games.map(({ white, black, whiteElo, blackElo, year, result, xdRelease }) =>
    [white, black, whiteElo, blackElo, year, result, ...(xdRelease === undefined ? [] : [xdRelease])]);
  return `[%xdgames ${ids} ${encodeURIComponent(JSON.stringify(details))}]`;
}

export function parseModelGameCommand(value: string | undefined): ModelGame[] | undefined {
  if (value === "-") return [];
  const match = /^(\d+(?:,\d+){0,2}) (\S+)$/.exec(value ?? "");
  if (!match) return undefined;
  try {
    const ids = match[1].split(",").map(Number);
    const details: unknown = JSON.parse(decodeURIComponent(match[2]));
    if (!Array.isArray(details) || details.length !== ids.length) return undefined;
    const games: ModelGame[] = [];
    for (const [index, row] of details.entries()) {
      if (!Array.isArray(row) || (row.length !== 6 && row.length !== 7) || !Number.isSafeInteger(ids[index])) return undefined;
      const [white, black, whiteElo, blackElo, year, result, xdRelease] = row;
      if (typeof white !== "string" || typeof black !== "string" ||
          (row.length === 7 && (!Number.isSafeInteger(xdRelease) || xdRelease < 1)) ||
          ![whiteElo, blackElo, year].every(value => value === null || Number.isSafeInteger(value)) ||
          (result !== "1-0" && result !== "1/2-1/2" && result !== "0-1")) return undefined;
      games.push({ id: ids[index], white, black, whiteElo, blackElo, year, result, ...(xdRelease === undefined ? {} : { xdRelease }) });
    }
    return games;
  } catch {
    return undefined;
  }
}

export function modelGamePgnSummary(games: readonly ModelGame[]): string {
  if (!games.length) return "";
  const name = (value: string) => value.replace(/[{}\[\]]/g, "").replace(/\s+/g, " ").trim();
  return `Partidas-modelo (Base Xadrez Digital): ${games.map(game =>
    `${name(game.white)} – ${name(game.black)} (${game.year ?? "?"}, ${game.result})`
  ).join("; ")}.`;
}
