"use client";

import { formatSanAtPly, type MoveNotation } from "@/src/chess/move-notation";
import { formatScore, positionAfterPv, scoreNumber, type EngineLine } from "@/src/engine/stockfish-client";
import type { SiteLocale } from "@/src/i18n/locale";
import { tPanels } from "@/src/i18n/studio-panel-strings.ts";
import { tablebaseOutcome } from "@/src/lib/tablebase/lichess";
import type { EnginePreview } from "@/src/store/slices/types";
import type { EngineLineMenuState } from "./EngineLineContextMenu";
import type { useTablebase } from "./useTablebase";

function isInsideEnginePv(target: EventTarget | null): boolean {
  return target instanceof Element && Boolean(target.closest("[data-engine-pv]"));
}

const PV_EMPHASIS = 8;

function moveNumberLabel(fen: string, side: "w" | "b", index: number): string | null {
  const fullmove = Number(fen.split(" ")[5]) || 1;
  const ply = index + (side === "b" ? 1 : 0);
  const number = fullmove + Math.floor(ply / 2);
  if (ply % 2 === 0) return `${number}.`;
  return index === 0 ? `${number}…` : null;
}

export function toggledLine(current: ReadonlySet<number>, multipv: number): ReadonlySet<number> {
  const next = new Set(current);
  if (next.has(multipv)) {
    next.delete(multipv);
  } else {
    next.add(multipv);
  }
  return next;
}

export type EngineLineRowProps = {
  line: EngineLine;
  fen: string;
  side: "w" | "b";
  locale: SiteLocale;
  moveNotation: MoveNotation;
  expanded: boolean;
  onToggleExpand: () => void;
  previewKey: string | null;
  keyPrefix?: string;
  tablebase?: ReturnType<typeof useTablebase>;
  onPlay: (ucis: string[]) => void;
  onPreview: (preview: EnginePreview | null) => void;
  onContextMenu: (menu: EngineLineMenuState) => void;
};

export function EngineLineRow({
  line,
  fen,
  side,
  locale,
  moveNotation,
  expanded,
  onToggleExpand,
  previewKey,
  keyPrefix = "",
  tablebase,
  onPlay,
  onPreview,
  onContextMenu,
}: EngineLineRowProps) {
  return (
    <div
      className="flex min-h-7 w-full items-start gap-2 border-b border-studio-border-subtle px-2 py-1"
      onContextMenu={(event) => {
        event.preventDefault();
        onContextMenu({
          x: event.clientX,
          y: event.clientY,
          multipv: line.multipv,
          pvUci: [...line.pvUci],
          evalLabel: formatScore(line, side),
        });
      }}
    >
      <button
        type="button"
        aria-expanded={expanded}
        title={tPanels(locale, expanded ? "engine.collapseLine" : "engine.expandLine")}
        onClick={onToggleExpand}
        // SIG-1195: only the best line gets a solid chip; the others are
        // outlined, so the strongest element is the evaluation that matters.
        className={`h-5 min-w-12 shrink-0 rounded-[5px] px-1.5 text-center text-dense font-semibold leading-5 tabular-nums ${
          line.multipv === 1
            ? scoreNumber(line, side) >= 0
              ? "bg-studio-win text-studio-loss ring-1 ring-studio-border-strong"
              : "bg-studio-loss text-studio-win ring-1 ring-studio-border-strong"
            : scoreNumber(line, side) >= 0
              ? "text-studio-fg ring-1 ring-studio-border-strong"
              : "text-studio-muted ring-1 ring-studio-border-strong"
        }`}
      >
        {formatScore(line, side)}
      </button>
      <span
        data-engine-pv
        className={`min-w-0 flex-1 text-dense leading-5 tabular-nums text-studio-fg ${
          expanded ? "" : "truncate whitespace-nowrap"
        }`}
        onMouseLeave={(event) => {
          if (isInsideEnginePv(event.relatedTarget)) {
            return;
          }
          onPreview(null);
        }}
      >
        {line.pvSan.length === 0 ? (
          <span className="text-studio-faint">…</span>
        ) : (
          line.pvSan.map((san, index) => {
            const key = `${keyPrefix}${line.multipv}-${index}`;
            const ucis = line.pvUci.slice(0, index + 1);
            const hovered = previewKey === key;
            const move = index === 0 ? tablebase?.moves.find(({ uci }) => uci === ucis[0]) : undefined;
            const verdict = move && tablebaseOutcome(locale, move.category).moveLabel;
            const number = moveNumberLabel(fen, side, index);
            const tone =
              index < PV_EMPHASIS
                ? "text-studio-fg"
                : "text-studio-muted";
            return (
              <button
                key={key}
                type="button"
                className={`mr-1 ${index === 0 ? "font-semibold" : ""} ${hovered ? "text-studio-accent-text underline" : `${tone} hover:text-studio-accent-text hover:underline`}`}
                onMouseEnter={() => {
                  const preview = positionAfterPv(fen, ucis);
                  if (!preview) {
                    return;
                  }
                  onPreview({ ...preview, key });
                }}
                onMouseLeave={(event) => {
                  if (isInsideEnginePv(event.relatedTarget)) {
                    return;
                  }
                  onPreview(null);
                }}
                onClick={() => onPlay(ucis)}
                onContextMenu={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  onContextMenu({
                    x: event.clientX,
                    y: event.clientY,
                    multipv: line.multipv,
                    pvUci: [...line.pvUci],
                    evalLabel: formatScore(line, side),
                  });
                }}
              >
                {number ? <span className="mr-0.5 font-normal text-studio-faint">{number}</span> : null}
                {formatSanAtPly(san, moveNotation, side, index)}
                {verdict ? <span className="ml-1 text-caption font-normal text-studio-muted">· {verdict}</span> : null}
              </button>
            );
          })
        )}
      </span>
    </div>
  );
}
