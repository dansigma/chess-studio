"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { MATE_IN_ONE, SICILIAN } from "./landing-positions";
import { Chess, validateFen, type Move, type Square } from "chess.js";
import { defaultPieces } from "react-chessboard";
import { ArrowRight, ChevronLeft, ChevronRight, RotateCcw, Lightbulb, Play } from "lucide-react";
import { formatSanForLocale } from "@/src/chess/move-notation";
import { pieceAccessibleName } from "@/src/chess/piece-sets";
import type { PlayerGamesResponse } from "@/src/lib/player-types";
import { tSiteChrome } from "@/src/i18n/site-chrome-strings";
import type { SiteLocale } from "@/src/i18n/locale";

const sources = ["lichess", "chesscom"] as const;
const lookupMessages = {
  loading: "site.landing.lookupLoading",
  error: "site.landing.lookupFailed",
  empty: "site.landing.lookupEmpty",
  unsupported: "site.landing.lookupUnsupported",
} as const;

function Board({
  game,
  locale,
  selected,
  last,
  play,
  onDragEnd,
}: {
  game: Chess;
  locale: SiteLocale;
  selected?: Square;
  last?: Move;
  play?: (square: Square) => void;
  onDragEnd?: () => void;
}) {
  const dragging = useRef<Square | null>(null);
  const squares = game.board().flat();
  const description = play
    ? undefined
    : squares
        .flatMap((piece) =>
          piece ? [pieceAccessibleName(piece.color + piece.type.toUpperCase(), locale, piece.square)] : [],
        )
        .join(", ");
  const targets = selected ? game.moves({ square: selected, verbose: true }).map((move) => move.to) : [];
  return (
    <div className="xd-board" role={play ? undefined : "img"} aria-label={description}>
      {squares.map((piece, index) => {
        const square = ("abcdefgh"[index % 8] + String(8 - Math.floor(index / 8))) as Square;
        const code = piece ? piece.color + piece.type.toUpperCase() : "";
        const Piece = defaultPieces[code];
        const dark = game.squareColor(square) === "dark";
        const active = selected === square || last?.from === square || last?.to === square;
        const content = (
          <>
            {Piece && <Piece svgStyle={{ width: "94%", height: "94%" }} />}
            {targets.includes(square) && <i />}
            {index % 8 === 0 && <small aria-hidden data-label={square[1]} />}
            {index >= 56 && <small aria-hidden className="xd-file" data-label={square[0]} />}
          </>
        );
        return play ? (
          <button
            key={square}
            type="button"
            data-dark={dark}
            data-active={active}
            aria-label={piece ? pieceAccessibleName(code, locale, square) : square}
            aria-pressed={selected === square}
            onClick={() => play(square)}
            draggable={piece?.color === "w"}
            onDragStart={(event) => {
              dragging.current = square;
              event.dataTransfer.effectAllowed = "move";
              event.dataTransfer.setData("text/plain", square);
              if (selected !== square) play(square);
            }}
            onDragEnd={() => {
              dragging.current = null;
              onDragEnd?.();
            }}
            onDragOver={(event) => {
              if (!dragging.current) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = "move";
            }}
            onDrop={(event) => {
              event.preventDefault();
              if (dragging.current && dragging.current === event.dataTransfer.getData("text/plain")) {
                play(square);
              }
            }}
          >
            {content}
          </button>
        ) : (
          <div key={square} data-dark={dark} data-active={active}>
            {content}
          </div>
        );
      })}
    </div>
  );
}

export function LandingPuzzle({ locale }: { locale: SiteLocale }) {
  const [selected, select] = useState<Square>();
  const [status, setStatus] = useState<"ready" | "hint" | "retry" | "won">("ready");
  const [game, setGame] = useState(() => new Chess(MATE_IN_ONE));
  const last = game.history({ verbose: true }).at(-1);
  function play(square: Square) {
    if (status === "won") return;
    if (game.get(square)?.color === "w") {
      select(selected === square ? undefined : square);
      setStatus("ready");
    } else if (selected) {
      // Keep the starting position for retries unless this move delivers mate.
      const move = game
        .moves({ square: selected, verbose: true })
        .find((candidate) => candidate.to === square);
      const next = new Chess(game.fen());
      if (move) next.move(move.san);
      if (move && next.isCheckmate()) {
        setGame(next);
        setStatus("won");
      } else {
        setStatus("retry");
      }
      select(undefined);
    }
  }
  const message = {
    ready: tSiteChrome(locale, "site.landing.mateReady"),
    hint: tSiteChrome(locale, "site.landing.mateHint"),
    retry: tSiteChrome(locale, "site.landing.mateRetry"),
    won: tSiteChrome(locale, "site.landing.mateSuccess", {
      move: last ? formatSanForLocale(last.san, locale) : "",
    }),
  };
  return (
    <div className="xd-panel">
      <strong>{tSiteChrome(locale, "site.landing.mateTitle")}</strong>
      <Board
        game={game}
        last={last}
        selected={selected}
        play={play}
        onDragEnd={() => select(undefined)}
        locale={locale}
      />
      <div className="xd-row">
        <span role="status">{message[status]}</span>
        <button
          type="button"
          onClick={() => {
            select(undefined);
            if (status === "won") setGame(new Chess(MATE_IN_ONE));
            setStatus(status === "won" ? "ready" : "hint");
          }}
        >
          {status === "won" ? (
            <>
              <RotateCcw aria-hidden />
              {tSiteChrome(locale, "site.landing.reset")}
            </>
          ) : (
            <>
              <Lightbulb aria-hidden />
              {tSiteChrome(locale, "site.landing.hint")}
            </>
          )}
        </button>
      </div>
    </div>
  );
}

function replay(pgn: string, title: string) {
  const game = new Chess();
  game.loadPgn(pgn);
  const moves = game.history({ verbose: true });
  if (!moves.length) throw new Error("Empty game");
  // A malformed setup can parse as PGN yet produce an unrenderable
  // position (for example, a move that captures the opposing king).
  if (!validateFen(moves[0].before).ok || moves.some((move) => !validateFen(move.after).ok)) {
    throw new Error("Invalid replay position");
  }
  return { title, moves };
}

export function GamePreview({ locale }: { locale: SiteLocale }) {
  const [source, setSource] = useState<(typeof sources)[number]>("lichess");
  const [username, setUsername] = useState("");
  const [result, setResult] = useState<ReturnType<typeof replay>>();
  const [ply, setPly] = useState(0);
  const [state, setState] = useState<"idle" | keyof typeof lookupMessages>("idle");
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  function show(next: ReturnType<typeof replay>, index = next.moves.length) {
    setResult(next);
    setPly(index);
    setState("idle");
  }
  async function search() {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setState("loading");
    setResult(undefined);
    try {
      const params = new URLSearchParams({ source, username: username.trim().replace(/^@/, "") });
      const response = await fetch("/api/players/games?" + params, { signal: controller.signal });
      if (!response.ok) throw new Error("Unavailable");
      const data: PlayerGamesResponse = await response.json();
      for (const game of data.games) {
        if (controller.signal.aborted) return;
        try {
          show(replay(game.pgn || game.moves || "", game.whiteName + " × " + game.blackName));
          return;
        } catch {
          /* Skip incomplete or unsupported games. */
        }
      }
      if (!controller.signal.aborted) setState(data.games.length ? "unsupported" : "empty");
    } catch {
      if (!controller.signal.aborted) setState("error");
    }
  }
  const move = result?.moves[ply - 1];
  const fen = move?.after ?? result?.moves[0]?.before;
  const board = useMemo(() => (fen ? new Chess(fen) : null), [fen]);
  return (
    <div className="xd-panel xd-preview">
      <div className="xd-tabs">
        {sources.map((site) => (
          <button
            type="button"
            key={site}
            aria-pressed={source === site}
            onClick={() => {
              request.current?.abort();
              setSource(site);
              setState("idle");
              setResult(undefined);
            }}
          >
            {site === "lichess" ? "Lichess" : "Chess.com"}
          </button>
        ))}
      </div>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void search();
        }}
      >
        <input
          required
          value={username}
          disabled={state === "loading"}
          onChange={(event) => setUsername(event.target.value)}
          aria-label={tSiteChrome(locale, "site.landing.username")}
          placeholder={tSiteChrome(locale, "site.landing.usernamePrompt")}
        />
        <button type="submit" disabled={!username.trim() || state === "loading"}>
          {tSiteChrome(locale, "site.landing.preview")} <ArrowRight aria-hidden />
        </button>
      </form>
      <button
        type="button"
        className="xd-sample"
        onClick={() => {
          request.current?.abort();
          try {
            const sample = replay(
              `${SICILIAN.line} ${SICILIAN.moveNumber}. ${SICILIAN.san}`,
              tSiteChrome(locale, "site.landing.sicilian"),
            );
            show(sample, sample.moves.length - 1);
          } catch {
            setResult(undefined);
            setState("error");
          }
        }}
      >
        <Play aria-hidden />
        {tSiteChrome(locale, "site.landing.sample")}
      </button>
      {state !== "idle" && <p role="status">{tSiteChrome(locale, lookupMessages[state])}</p>}
      {result && board && (
        <>
          <strong>{result.title}</strong>
          <Board game={board} last={move} locale={locale} />
          <div className="xd-row">
            <button
              type="button"
              aria-label={tSiteChrome(locale, "site.landing.previousMove")}
              disabled={!ply}
              onClick={() => setPly(ply - 1)}
            >
              <ChevronLeft aria-hidden />
            </button>
            <span aria-live="polite">
              {move ? formatSanForLocale(move.san, locale) : "—"} · {ply} / {result.moves.length}
            </span>
            <button
              type="button"
              aria-label={tSiteChrome(locale, "site.landing.nextMove")}
              disabled={ply === result.moves.length}
              onClick={() => setPly(ply + 1)}
            >
              <ChevronRight aria-hidden />
            </button>
          </div>
        </>
      )}
    </div>
  );
}
