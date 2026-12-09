"use client";

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react";
import { Chessboard } from "react-chessboard";
import { boardCoordinateOptions, boardSquareStyles } from "@/src/chess/board-themes";
import { piecesForSet } from "@/src/chess/piece-sets";
import { importPgn, type ImportedGame } from "@/src/chess/pgn";
import { getFenAt, getNodeAt, goBack, goEnd, goForward, type Path } from "@/src/chess/tree";
import { tLibrary } from "@/src/i18n/library-strings";
import { getLibrarySource } from "@/src/lib/library/sources";
import type { LibraryGameItem } from "@/src/lib/library/types";
import { selectActiveBoard, useStudioStore } from "@/src/store/studio-store";
import { openBoardPanel } from "../dock-api";
import { Line, NotationReadOnlyContext } from "../NotationMoves";
import { pathKey } from "../notation-format";
import { resultCaptionForWinner } from "../ResultMark";
import { Button } from "../ui/Button";
import { PlayerCell } from "../ui/PlayerCell";
import {
  mainLineMoveCount,
  previewHeaderExtras,
  startPathForPosition,
} from "./library-preview-model";
import { useLibraryStore } from "./library-store";
import { localizeOpeningName } from "@/src/lib/opening-names";

type Loaded = { requestId: string; pgn: string; game: ImportedGame };
type Failed = { requestId: string; message: string };
type Outcome = Loaded | Failed;

const NO_COLLAPSE = new Set<string>();
const noop = () => {};

function isFailed(outcome: Outcome): outcome is Failed {
  return "message" in outcome;
}

/** Loads the PGN of `item` through its source adapter; a new request cancels the previous one. */
function useLibraryGamePgn(item: LibraryGameItem | null) {
  const [attempt, setAttempt] = useState(0);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const requestId = item ? `${item.key}#${attempt}` : null;
  // Keyed on ids, not on the item object: a list reload hands back a new object
  // for the same game, which must not fetch its PGN again.
  const sourceId = item?.sourceId ?? null;
  const gameId = item?.gameId ?? null;

  useEffect(() => {
    if (!sourceId || !gameId || !requestId) {
      return;
    }
    const controller = new AbortController();
    const adapter = getLibrarySource(sourceId);
    const run = async () => {
      try {
        if (!adapter) {
          throw new Error(sourceId);
        }
        const pgn = await adapter.loadPgn(gameId, controller.signal);
        if (!controller.signal.aborted) {
          setOutcome({ requestId, pgn, game: importPgn(pgn) });
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          setOutcome({ requestId, message: error instanceof Error ? error.message : String(error) });
        }
      }
    };
    void run();
    return () => controller.abort();
  }, [sourceId, gameId, requestId]);

  const current = outcome && outcome.requestId === requestId ? outcome : null;
  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  return {
    requestId,
    loading: item !== null && current === null,
    error: current && isFailed(current) ? current.message : null,
    loaded: current && !isFailed(current) ? current : null,
    retry,
  };
}

export function LibraryPreview({ item }: { item: LibraryGameItem | null }) {
  const locale = useStudioStore((state) => state.settings.locale);
  const { requestId, loading, error, loaded, retry } = useLibraryGamePgn(item);
  const positionFen = useLibraryStore((state) => state.filters.position?.fen ?? null);

  if (!item) {
    return (
      <div className="flex h-full items-center justify-center p-4 text-sm text-studio-muted">
        {tLibrary(locale, "library.preview.select")}
      </div>
    );
  }
  if (error) {
    return (
      <div role="alert" className="flex flex-col items-start gap-2 p-4 text-sm text-studio-fg">
        <p>{tLibrary(locale, "library.preview.error", { message: error })}</p>
        <Button variant="primary" size="sm" onClick={retry}>
          {tLibrary(locale, "library.error.retry")}
        </Button>
      </div>
    );
  }
  if (loading || !loaded || !requestId) {
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label={tLibrary(locale, "library.preview.loading")}
        className="flex h-full flex-col gap-2 p-3"
      >
        <div className="h-5 w-2/3 animate-pulse rounded bg-studio-border/40" />
        <div className="aspect-square w-full max-w-xs animate-pulse rounded bg-studio-border/40" />
      </div>
    );
  }
  return (
    <GamePreview
      key={requestId}
      white={item.white}
      black={item.black}
      whiteElo={item.whiteElo}
      blackElo={item.blackElo}
      result={item.result}
      eco={item.eco}
      opening={item.opening}
      event={item.event}
      date={item.date}
      pgn={loaded.pgn}
      game={loaded.game}
      startFen={positionFen}
    />
  );
}

export type GamePreviewProps = {
  white: string;
  black: string;
  whiteElo: number | null;
  blackElo: number | null;
  /** PGN result token ("1-0", "0-1", "1/2-1/2" or "*"). */
  result: string;
  eco: string | null;
  opening: string | null;
  event: string | null;
  date: string | null;
  pgn: string;
  game: ImportedGame;
  /** Side at the bottom; defaults to the Studio's active board orientation. */
  orientation?: "white" | "black";
  /** Position the cursor starts on (the Library's filtered position). */
  startFen?: string | null;
  /** Full PGN for "Add to database" when `pgn` is a shortened preview (Base Xadrez Digital dossier lines). */
  loadFullPgn?: () => Promise<string>;
};

/**
 * SIG-1342: the Library game preview with plain props, shared by the Library's
 * Partidas tab and the player dossier. The dossier passes `orientation` so its
 * board follows the player's colour, independent of the active Studio board.
 */
export function GamePreview({
  white,
  black,
  whiteElo,
  blackElo,
  result,
  eco,
  opening,
  event,
  date,
  pgn,
  game,
  orientation,
  startFen,
  loadFullPgn,
}: GamePreviewProps) {
  const { tree, headers } = game;
  // React ids contain ":", which breaks the board's `url(#id-…)` SVG references.
  const boardId = useId().replace(/[^A-Za-z0-9_-]/g, "");
  const locale = useStudioStore((state) => state.settings.locale);
  const boardTheme = useStudioStore((state) => state.settings.boardTheme);
  const pieceSet = useStudioStore((state) => state.settings.pieceSet);
  const showCoordinates = useStudioStore((state) => state.settings.showCoordinates);
  const moveNotation = useStudioStore((state) => state.settings.moveNotation);
  const activeOrientation = useStudioStore((state) => selectActiveBoard(state).orientation);
  const boardOrientation = orientation ?? activeOrientation;
  const openListedGame = useStudioStore((state) => state.openListedGame);
  const setWorkspaceView = useStudioStore((state) => state.setWorkspaceView);
  const startTraining = useStudioStore((state) => state.startTraining);

  // The cursor starts on the filtered position (computed once per loaded game).
  const [path, setPath] = useState<Path>(() => startPathForPosition(tree, startFen));
  const notationRef = useRef<HTMLDivElement | null>(null);

  const fen = getFenAt(tree, path);
  const node = getNodeAt(tree, path);
  const currentKey = pathKey(path);

  useEffect(() => {
    const active = notationRef.current?.querySelector('[aria-current="step"]');
    if (active && typeof active.scrollIntoView === "function") {
      active.scrollIntoView({ block: "nearest" });
    }
  }, [currentKey]);

  const goFirst = () => setPath([]);
  const goPrev = () => setPath((current) => goBack(current));
  const goNext = () => setPath((current) => goForward(tree, current));
  const goLast = () => setPath((current) => goEnd(tree, current));

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const handlers: Record<string, () => void> = {
      ArrowLeft: goPrev,
      ArrowRight: goNext,
      Home: goFirst,
      End: goLast,
    };
    const handler = handlers[event.key];
    if (handler && !event.altKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      handler();
    }
  };

  const theme = boardSquareStyles(boardTheme);
  const pieces = piecesForSet(pieceSet, locale);
  const squareStyles = useMemo(() => {
    if (!node) {
      return {};
    }
    const highlight = { backgroundColor: "rgba(255, 213, 79, 0.4)" };
    return { [node.from]: highlight, [node.to]: highlight };
  }, [node]);

  const extras = previewHeaderExtras(headers);
  const displayEvent = event ?? extras.event;
  const displayDate = date ?? extras.date;
  const moveCount = mainLineMoveCount(tree);
  const winner = result === "1-0" ? "white" : result === "0-1" ? "black" : result === "*" ? null : "draw";
  // One display form for the result everywhere: the list's ResultMark uses
  // the caption mark (½-½), so the preview must not show the raw PGN token.
  const resultMark = winner === null ? "*" : (resultCaptionForWinner(winner, locale)?.mark ?? result);
  const displayOpening = [eco, opening && localizeOpeningName(opening, locale, eco)].filter(Boolean).join(" · ") || headers.Opening || headers.ECO || null;

  const openGameInStudio = (afterOpen?: () => void) => {
    const open = (fullPgn: string) => {
      openListedGame({
        title: `${white} vs ${black}`,
        pgn: fullPgn,
        atFen: fen,
        openInNewBoard: true,
      });
      const active = selectActiveBoard(useStudioStore.getState());
      setWorkspaceView("studio");
      openBoardPanel(active.id, active.title);
      afterOpen?.();
    };
    if (!loadFullPgn) {
      open(pgn);
      return;
    }
    void loadFullPgn().then(open, () =>
      useStudioStore.getState().setStatus(tLibrary(locale, "library.table.openFailed", { message: "PGN" })),
    );
  };
  const trainLine = () => openGameInStudio(startTraining);
  const atLastMove = goForward(tree, path) === path;
  const trainDisabledReason =
    tree.children.length === 0
      ? tLibrary(locale, "library.preview.trainNoMoves")
      : atLastMove
        ? tLibrary(locale, "library.preview.trainAtEnd")
        : undefined;

  return (
    <div
      className="flex h-full min-h-0 flex-col gap-2 overflow-auto p-3 outline-none focus-visible:ring-1 focus-visible:ring-studio-accent"
      tabIndex={0}
      onKeyDown={onKeyDown}
      data-testid="library-preview"
      data-orientation={boardOrientation}
    >
      <header className="flex flex-col gap-1" data-testid="library-preview-header">
        <div className="text-caption text-studio-muted">
          {displayOpening ?? tLibrary(locale, "library.preview.unknownOpening")}
        </div>
        <div className="flex min-w-0 items-baseline gap-1.5 text-body">
          <PlayerCell name={white} rating={whiteElo} bold />
          <span
            className="shrink-0 rounded-[5px] bg-studio-hover-strong px-1.5 text-dense font-semibold tabular-nums text-studio-fg"
            data-testid="library-preview-result"
          >
            {resultMark}
          </span>
          <PlayerCell name={black} rating={blackElo} bold />
        </div>
        <div className="flex flex-wrap gap-x-3 text-caption tabular-nums text-studio-faint">
          {displayDate ? <span>{displayDate}</span> : null}
          {displayEvent ? <span className="truncate">{displayEvent}</span> : null}
          {moveCount > 0 ? (
            <span>
              {tLibrary(locale, moveCount === 1 ? "library.preview.moves.one" : "library.preview.moves.other", {
                count: moveCount,
              })}
            </span>
          ) : null}
        </div>
      </header>

      <div className="mx-auto aspect-square w-full max-w-sm" role="img" aria-label={tLibrary(locale, "library.preview.board")}>
        <Chessboard
          options={{
            id: `library-preview-${boardId}`,
            position: fen,
            boardOrientation,
            showNotation: showCoordinates,
            animationDurationInMs: 0,
            showAnimations: false,
            allowDragging: false,
            allowDrawingArrows: false,
            lightSquareStyle: theme.light,
            darkSquareStyle: theme.dark,
            ...boardCoordinateOptions(boardTheme),
            pieces,
            squareStyles,
            boardStyle: { width: "100%", height: "100%", borderRadius: 8, overflow: "hidden" },
          }}
        />
      </div>

      <div
        className="mx-auto grid w-full max-w-sm grid-cols-4 gap-1 *:min-h-11 md:*:min-h-10"
        role="group"
        aria-label={tLibrary(locale, "library.preview.board")}
      >
        <Button variant="secondary" size="md" onClick={goFirst} disabled={path.length === 0} aria-label={tLibrary(locale, "library.preview.first")}>
          <ChevronsLeft size={18} />
        </Button>
        <Button variant="secondary" size="md" onClick={goPrev} disabled={path.length === 0} aria-label={tLibrary(locale, "library.preview.prev")}>
          <ChevronLeft size={18} />
        </Button>
        <Button variant="secondary" size="md" onClick={goNext} disabled={atLastMove} aria-label={tLibrary(locale, "library.preview.next")}>
          <ChevronRight size={18} />
        </Button>
        <Button variant="secondary" size="md" onClick={goLast} disabled={goEnd(tree, path).length === path.length} aria-label={tLibrary(locale, "library.preview.last")}>
          <ChevronsRight size={18} />
        </Button>
      </div>

      <div
        ref={notationRef}
        aria-label={tLibrary(locale, "library.preview.notation")}
        className="min-h-24 flex-1 overflow-auto text-body"
        data-testid="library-preview-notation"
      >
        {tree.children.length === 0 ? (
          <div className="text-studio-faint">{tLibrary(locale, "library.preview.empty")}</div>
        ) : (
          <NotationReadOnlyContext.Provider value>
            <div className="flex flex-wrap items-center gap-0.5">
              <Line
                nodes={tree.children}
                parentPath={[]}
                startFen={tree.startFen}
                collapsed={NO_COLLAPSE}
                currentPath={currentKey}
                style={moveNotation}
                goPath={setPath}
                onToggleCollapse={noop}
                onAnnotate={noop}
                depth={0}
                locale={locale}
              />
            </div>
          </NotationReadOnlyContext.Provider>
        )}
      </div>

      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="secondary" size="sm" onClick={trainLine} disabled={trainDisabledReason !== undefined} title={trainDisabledReason}>
          {tLibrary(locale, "library.preview.train")}
        </Button>
        <Button
          variant="secondary"
          size="sm"
          disabled={!pgn.trim() || tree.children.length === 0}
          onClick={() => {
            const open = (full: string) => useStudioStore.getState().setAddToDatabaseOpen(true, full);
            if (!loadFullPgn) {
              open(pgn);
              return;
            }
            void loadFullPgn().then(open, () =>
              useStudioStore.getState().setStatus(tLibrary(locale, "library.table.openFailed", { message: "PGN" })),
            );
          }}
        >
          {tLibrary(locale, "library.saveToDatabase")}
        </Button>
        <Button variant="primary" size="sm" onClick={() => openGameInStudio()}>
          {tLibrary(locale, "library.preview.open")}
        </Button>
      </div>
    </div>
  );
}
