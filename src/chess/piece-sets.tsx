"use client";

import { useState, type CSSProperties } from "react";
import { defaultPieces } from "react-chessboard";
import type { PieceRenderObject } from "react-chessboard";
import { DEFAULT_SITE_LOCALE, type SiteLocale } from "@/src/i18n/locale";

export const PIECE_SET_IDS = [
  "classic",
  "cburnett",
  "merida",
  "alpha",
  "california",
  "cardinal",
  "companion",
  "fantasy",
  "spatial",
  "staunty",
  "letter",
  "shapes",
] as const;

export type PieceSet = (typeof PIECE_SET_IDS)[number];

export const PIECE_SETS: Record<PieceSet, { label: string; folder: string | null }> = {
  classic: { label: "Classic", folder: null },
  cburnett: { label: "Cburnett", folder: "cburnett" },
  merida: { label: "Merida", folder: "merida" },
  alpha: { label: "Alpha", folder: "alpha" },
  california: { label: "California", folder: "california" },
  cardinal: { label: "Cardinal", folder: "cardinal" },
  companion: { label: "Companion", folder: "companion" },
  fantasy: { label: "Fantasy", folder: "fantasy" },
  spatial: { label: "Spatial", folder: "spatial" },
  staunty: { label: "Staunty", folder: "staunty" },
  letter: { label: "Letter", folder: "letter" },
  shapes: { label: "Shapes", folder: "shapes" },
};

const PIECE_CODES = ["wK", "wQ", "wR", "wB", "wN", "wP", "bK", "bQ", "bR", "bB", "bN", "bP"] as const;

const CDN = "https://cdn.jsdelivr.net/gh/lichess-org/lila@master/public/piece";

export function isPieceSet(value: unknown): value is PieceSet {
  return typeof value === "string" && value in PIECE_SETS;
}

// SIG-1745: react-chessboard renders each piece-filled square's piece as a
// dnd-kit draggable with role="button" and no accessible name (axe
// `aria-command-name` / `button-name` on lessons, puzzles and the Studio).
// The piece renderers are the one place every board passes through (the
// `pieces` option of StudyBoard, PuzzleBoard, BoardPanel, …), so each
// on-board renderer emits a visually-hidden "white pawn on e2" text that
// becomes the button's name-from-content. Non-board uses (captured-piece
// strips, spare trays, promotion pickers — no real square prop) render
// the piece untouched: those surfaces carry their own accessible names
// (e.g. the captures strip's role="img" label) and must not gain stray
// sr-only text (it would leak into their text content).
const PIECE_NAMES: Record<SiteLocale, Record<string, string>> = {
  en: {
    K: "king",
    Q: "queen",
    R: "rook",
    B: "bishop",
    N: "knight",
    P: "pawn",
  },
  "pt-br": {
    K: "rei",
    Q: "dama",
    R: "torre",
    B: "bispo",
    N: "cavalo",
    P: "peão",
  },
};

export function pieceAccessibleName(
  code: string,
  locale: SiteLocale = DEFAULT_SITE_LOCALE,
  square?: string,
): string {
  const color = code.startsWith("b") ? "b" : "w";
  const piece = PIECE_NAMES[locale][code[1] ?? ""] ?? code;
  const onSquare = square !== undefined && /^[a-h][1-8]$/.test(square) ? square : null;
  if (locale === "pt-br") {
    // Feminine piece names (dama, torre) take branca/preta.
    const feminine = code[1] === "Q" || code[1] === "R";
    const colorName = feminine
      ? color === "w"
        ? "branca"
        : "preta"
      : color === "w"
        ? "branco"
        : "preto";
    const named = `${piece} ${colorName}`;
    return onSquare ? `${named} em ${onSquare}` : named;
  }
  const named = `${color === "w" ? "white" : "black"} ${piece}`;
  return onSquare ? `${named} on ${onSquare}` : named;
}

function pieceSrc(folder: string, code: string): string {
  return `${CDN}/${folder}/${code}.svg`;
}

function CdnPiece({
  folder,
  code,
  svgStyle,
  fill,
}: {
  folder: string;
  code: string;
  svgStyle?: CSSProperties;
  fill?: string;
}) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    const Fallback = defaultPieces[code];
    return Fallback ? <Fallback svgStyle={svgStyle} fill={fill} /> : null;
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- piece SVGs stream from an external CDN at runtime; next/image has no optimizer under the vinext static runtime and the onError fallback needs a plain img
    <img
      src={pieceSrc(folder, code)}
      alt=""
      crossOrigin="anonymous"
      draggable={false}
      onError={() => setFailed(true)}
      style={{ width: "100%", height: "100%", objectFit: "contain", ...svgStyle }}
    />
  );
}

type PieceRenderProps = { fill?: string; square?: string; svgStyle?: CSSProperties };

function withAccessibleName(
  code: (typeof PIECE_CODES)[number],
  locale: SiteLocale,
  render: (props?: PieceRenderProps) => React.ReactNode,
): PieceRenderObject[typeof code] {
  // Forward the complete props (fill, svgStyle, square, …) untouched so
  // no react-chessboard piece customization is dropped by the wrapper.
  // The sr-only name is added only for real board squares (see above).
  return function AccessiblePiece(props: PieceRenderProps = {}) {
    const onBoardSquare = props.square !== undefined && /^[a-h][1-8]$/.test(props.square);
    if (!onBoardSquare) {
      return <>{render(props)}</>;
    }
    return (
      <>
        <span className="sr-only">{pieceAccessibleName(code, locale, props.square)}</span>
        {render(props)}
      </>
    );
  };
}

const cache = new Map<string, PieceRenderObject>();

export function piecesForSet(set: PieceSet, locale: SiteLocale = DEFAULT_SITE_LOCALE): PieceRenderObject {
  const cacheKey = `${set}:${locale}`;
  const hit = cache.get(cacheKey);
  if (hit) {
    return hit;
  }
  const folder = PIECE_SETS[set].folder;
  if (!folder) {
    const pieces = Object.fromEntries(
      PIECE_CODES.map((code) => {
        const Original = defaultPieces[code];
        return [
          code,
          withAccessibleName(code, locale, (props) =>
            Original ? <Original {...props} /> : null,
          ),
        ];
      }),
    ) as PieceRenderObject;
    cache.set(cacheKey, pieces);
    return pieces;
  }
  const pieces = Object.fromEntries(
    PIECE_CODES.map((code) => [
      code,
      withAccessibleName(code, locale, (props) => (
        <CdnPiece folder={folder} code={code} svgStyle={props?.svgStyle} fill={props?.fill} />
      )),
    ]),
  ) as PieceRenderObject;
  cache.set(cacheKey, pieces);
  return pieces;
}
