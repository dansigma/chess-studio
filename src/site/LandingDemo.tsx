"use client";

import { useRef, useState } from "react";
import { Chess, type Square } from "chess.js";
import { defaultPieces } from "react-chessboard";
import { ArrowRight, ChevronLeft, ChevronRight, RotateCcw, Lightbulb, Play } from "lucide-react";
import { formatSanForLocale } from "@/src/chess/move-notation";
import { pieceAccessibleName } from "@/src/chess/piece-sets";
import type { PlayerGamesResponse } from "@/src/lib/player-types";
import type { SiteLocale } from "@/src/i18n/locale";

const sample =
  "1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 g6 6. Bc4 Bg7 7. O-O O-O 8. Re1 Nc6 9. h3 Bg4 10. hxg4 Nxg4 11. Be2 Nf6 12. Be3 Ne8 13. Qd2 f5 14. exf5 gxf5 15. Bc4 e6 16. Nxe6";
const puzzle = "6k1/5ppp/p7/1p6/1P6/P5P1/5P1P/4R1K1 w - - 0 1";

function Board({
  game,
  locale,
  selected,
  play,
}: {
  game: Chess;
  locale: SiteLocale;
  selected?: Square;
  play?: (square: Square) => void;
}) {
  const targets = selected ? game.moves({ square: selected, verbose: true }).map((move) => move.to) : [];
  const last = game.history({ verbose: true }).at(-1);
  return (
    <div className="xd-board" aria-hidden={!play}>
      {game
        .board()
        .flat()
        .map((piece, index) => {
          const square = ("abcdefgh"[index % 8] + String(8 - Math.floor(index / 8))) as Square;
          const code = piece ? piece.color + piece.type.toUpperCase() : "";
          const Piece = defaultPieces[code];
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
              data-active={active}
              aria-label={piece ? pieceAccessibleName(code, locale, square) : square}
              aria-pressed={selected === square}
              onClick={() => play(square)}
              draggable={piece?.color === "w"}
              onDragStart={() => {
                if (selected !== square) play(square);
              }}
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault();
                play(square);
              }}
            >
              {content}
            </button>
          ) : (
            <div key={square} data-active={active}>
              {content}
            </div>
          );
        })}
    </div>
  );
}

export function LandingPuzzle({ locale }: { locale: SiteLocale }) {
  const en = locale === "en";
  const [selected, select] = useState<Square>();
  const [status, setStatus] = useState<"ready" | "hint" | "retry" | "won">("ready");
  const game = new Chess(puzzle);
  if (status === "won") game.move("Re8#");
  function play(square: Square) {
    if (status === "won") return;
    if (game.get(square)?.color === "w") {
      select(selected === square ? undefined : square);
      setStatus("ready");
    } else if (selected) {
      setStatus(selected === "e1" && square === "e8" ? "won" : "retry");
      select(undefined);
    }
  }
  const message = {
    ready: en ? "White to move" : "Brancas jogam",
    hint: en ? "Take the rook to the last rank." : "Leve a torre à última fileira.",
    retry: en ? "Try again. Look for checkmate." : "Tente de novo. Procure o mate.",
    won: en ? "Re8# · Checkmate!" : "Te8# · Xeque-mate!",
  };
  return (
    <div className="xd-panel xd-puzzle">
      <strong>{en ? "Mate in one" : "Mate em um"}</strong>
      <Board game={game} selected={selected} play={play} locale={locale} />
      <div className="xd-row">
        <span role="status">{message[status]}</span>
        <button
          onClick={() => {
            select(undefined);
            setStatus(status === "won" ? "ready" : "hint");
          }}
        >
          {status === "won" ? (
            <>
              <RotateCcw />
              {en ? "Reset" : "Reiniciar"}
            </>
          ) : (
            <>
              <Lightbulb />
              {en ? "Hint" : "Dica"}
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
  return { title, moves };
}

export function GamePreview({ locale }: { locale: SiteLocale }) {
  const en = locale === "en";
  const [source, setSource] = useState("lichess");
  const [username, setUsername] = useState("");
  const [result, setResult] = useState<ReturnType<typeof replay>>();
  const [ply, setPly] = useState(0);
  const [state, setState] = useState<"idle" | "loading" | "error">("idle");
  const request = useRef<AbortController | null>(null);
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
      throw new Error("No replay");
    } catch {
      if (!controller.signal.aborted) setState("error");
    }
  }
  const move = result?.moves[ply - 1];
  const board = new Chess(move?.before ?? result?.moves[0]?.before);
  if (move) board.move(move.san);
  return (
    <div className="xd-panel xd-preview">
      <div className="xd-tabs">
        {["lichess", "chesscom"].map((site) => (
          <button
            key={site}
            disabled={state === "loading"}
            aria-pressed={source === site}
            onClick={() => {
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
          aria-label={en ? "Username" : "Nome de usuário"}
          placeholder={en ? "Paste your username" : "Cole seu nome de usuário"}
        />
        <button disabled={!username.trim() || state === "loading"}>
          {en ? "Preview" : "Buscar"} <ArrowRight />
        </button>
      </form>
      <button
        className="xd-sample"
        onClick={() => {
          request.current?.abort();
          show(replay(sample, en ? "Sicilian Defense" : "Defesa Siciliana"), 30);
        }}
      >
        <Play />
        {en ? "Try a sample game" : "Testar com uma partida de exemplo"}
      </button>
      {state !== "idle" && (
        <p role="status">
          {state === "loading"
            ? en
              ? "Loading…"
              : "Buscando…"
            : en
              ? "No game available. Check the site and username or try the sample."
              : "Partida indisponível. Confira o site e o usuário ou teste o exemplo."}
        </p>
      )}
      {result && (
        <>
          <strong>{result.title}</strong>
          <Board game={board} locale={locale} />
          <div className="xd-row">
            <button
              aria-label={en ? "Previous move" : "Lance anterior"}
              disabled={!ply}
              onClick={() => setPly(ply - 1)}
            >
              <ChevronLeft />
            </button>
            <span aria-live="polite">
              {move ? formatSanForLocale(move.san, locale) : "—"} · {ply} / {result.moves.length}
            </span>
            <button
              aria-label={en ? "Next move" : "Próximo lance"}
              disabled={ply === result.moves.length}
              onClick={() => setPly(ply + 1)}
            >
              <ChevronRight />
            </button>
          </div>
        </>
      )}
    </div>
  );
}
