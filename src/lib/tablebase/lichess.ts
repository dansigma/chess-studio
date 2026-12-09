// SIG-1284: the browser queries the public Lichess tablebase directly (CORS `*`, no token).
import { fenKey } from "@/src/chess/tree";
import { tPanels, type StudioPanelStringKey } from "@/src/i18n/studio-panel-strings.ts";
import type { SiteLocale } from "@/src/i18n/locale.ts";
import { createLruCache } from "../lru";
import { isTablebasePosition } from "./pieces";

// SIG-1752: outcome copy is stored as studio-panel string keys and resolved
// per locale at display time (see `tablebaseOutcome`), so a pt-BR interface
// never shows the English "Win · DTZ 7" / "Draw" / "Loss" verdicts.
export const TABLEBASE_OUTCOMES = {
  win: { label: "tablebase.outcome.win", moveLabel: "tablebase.outcome.loss" },
  loss: { label: "tablebase.outcome.loss", moveLabel: "tablebase.outcome.win" },
  draw: { label: "tablebase.outcome.draw", moveLabel: "tablebase.outcome.draw" },
  "cursed-win": {
    label: "tablebase.outcome.draw",
    moveLabel: "tablebase.outcome.draw",
    title: "tablebase.title.cursedWin",
  },
  "blessed-loss": {
    label: "tablebase.outcome.draw",
    moveLabel: "tablebase.outcome.draw",
    title: "tablebase.title.blessedLoss",
  },
  "maybe-win": { label: "tablebase.outcome.possibleWin", moveLabel: "tablebase.outcome.possibleLoss" },
  "maybe-loss": { label: "tablebase.outcome.possibleLoss", moveLabel: "tablebase.outcome.possibleWin" },
  unknown: { label: "tablebase.outcome.unknown", moveLabel: "tablebase.outcome.unknown" },
} as const satisfies Record<
  string,
  { label: StudioPanelStringKey; moveLabel: StudioPanelStringKey; title?: StudioPanelStringKey }
>;

export type TablebaseCategory = keyof typeof TABLEBASE_OUTCOMES;
type Category = TablebaseCategory;

/** Localized tablebase verdict for display (position label, move label, optional title). */
export function tablebaseOutcome(
  locale: SiteLocale,
  category: TablebaseCategory,
): { label: string; moveLabel: string; title?: string } {
  const outcome = TABLEBASE_OUTCOMES[category];
  return {
    label: tPanels(locale, outcome.label),
    moveLabel: tPanels(locale, outcome.moveLabel),
    ...("title" in outcome && outcome.title ? { title: tPanels(locale, outcome.title) } : {}),
  };
}

type Evaluation = { category: Category; dtz: number | null; dtm: number | null };
type Move = Evaluation & { uci: string; san: string };
type Available = Evaluation & { available: true; bestMove: Move | null; moves: Move[] };
export type TablebaseResult = Available | { available: false; reason: string };

const cache = createLruCache<string, Available>(500);
let pausedUntil = 0;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function distance(value: unknown): value is number | null {
  return value === null || (typeof value === "number" && Number.isInteger(value));
}

function evaluation({ category, dtz, dtm }: Record<string, unknown>): Evaluation | null {
  // The API also uses Syzygy categories for decisive WDL without a DTZ value.
  if (category === "syzygy-win") category = "maybe-win";
  if (category === "syzygy-loss") category = "maybe-loss";
  if (typeof category !== "string" || !Object.hasOwn(TABLEBASE_OUTCOMES, category)
      || !distance(dtz) || !distance(dtm)) return null;
  return { category: category as Category, dtz, dtm };
}

function parseResult(value: unknown): Available | null {
  const data = record(value);
  const position = evaluation(data);
  if (!position || !Array.isArray(data.moves)) return null;

  const moves: Move[] = [];
  for (const item of data.moves) {
    const move = record(item);
    const result = evaluation(move);
    const { uci, san } = move;
    if (!result || typeof uci !== "string" || !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)
        || typeof san !== "string" || !san.trim()) return null;
    // Lichess can encode castling with the rook's square as the destination.
    const castle = /^(O-O(?:-O)?)[+#]?$/.exec(san);
    const playableUci = castle ? `e${uci[1]}${castle[1] === "O-O" ? "g" : "c"}${uci[1]}` : uci;
    moves.push({ ...result, uci: playableUci, san });
  }

  return { available: true, ...position, bestMove: moves[0] ?? null, moves };
}

export async function fetchTablebase(fen: string, signal: AbortSignal): Promise<TablebaseResult> {
  if (signal.aborted) return { available: false, reason: "aborted" };
  if (!isTablebasePosition(fen)) return { available: false, reason: "ineligible" };

  const key = fenKey(fen);
  const cached = cache.get(key);
  if (cached) return cached;
  if (Date.now() < pausedUntil) return { available: false, reason: "rate-limited" };

  const timeout = AbortSignal.timeout(5000);
  try {
    const response = await fetch(`https://tablebase.lichess.ovh/standard?fen=${encodeURIComponent(fen)}`, {
      signal: AbortSignal.any([signal, timeout]),
    });
    if (response.status === 429) {
      pausedUntil = Date.now() + 60_000;
      // A concurrent request may have filled the cache while this one was in flight.
      return cache.get(key) ?? { available: false, reason: "rate-limited" };
    }
    if (!response.ok) return { available: false, reason: `http-${response.status}` };

    const result = parseResult(await response.json());
    if (signal.aborted) return { available: false, reason: "aborted" };
    if (!result) return { available: false, reason: "invalid-response" };
    cache.set(key, result);
    return result;
  } catch (error) {
    if (signal.aborted) return { available: false, reason: "aborted" };
    if (timeout.aborted) return { available: false, reason: "timeout" };
    return { available: false, reason: error instanceof SyntaxError ? "invalid-response" : "network" };
  }
}
