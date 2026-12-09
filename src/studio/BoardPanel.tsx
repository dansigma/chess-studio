"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Chess, type Square } from "chess.js";
import { Chessboard, type SquareRenderer } from "react-chessboard";
import { shouldAutoQueen } from "./promotion";
import { useActiveBoardId } from "@/src/store/hooks";
import { useReviewLabels } from "@/src/store/review-labels";
import { tierName } from "@/src/chess/review-strings";
import { BOARD_BADGE_FRACTION, TierBadge } from "./review/TierBadge";
import { selectBoard, useStudioStore } from "@/src/store/studio-store";
import { fenKey, getFenAt, getLastMove, getMarksAt } from "@/src/chess/tree";
import {
  MARK_FILL,
  MARK_HEX,
  arrowsForRender,
  colorFromModifiers,
  type MarkColor,
} from "@/src/chess/marks";
import { threatSquaresFromUci, useThreat } from "./useThreat";
import { BoardEvalBar } from "./BoardEvalBar";
import { BoardMoveNavBar } from "./BoardMoveNavBar";
import { MaterialBoardLayout } from "./MaterialBoardLayout";
import { searchPositionInLibrary } from "./library/search-position";
import { BoardContextMenu, type BoardMenuState } from "./BoardContextMenu";
import { SetupBoardPanel } from "./SetupBoardPanel";
import { boardCoordinateOptions, boardSquareStyles } from "@/src/chess/board-themes";
import { piecesForSet } from "@/src/chess/piece-sets";
import { boardImageElement, fenToCopy, publishVisibleFen } from "@/src/chess/copy-board";
import { boardPngBlob, copyPngToClipboard, downloadPng } from "@/src/chess/copy-board-image";
import type { SiteLocale } from "@/src/i18n/locale.ts";
import { tPanels } from "@/src/i18n/studio-panel-strings.ts";
import { createLongPress, swipeDirection, touchPoint, type TouchPoint } from "./use-gestures";
import { Button } from "./ui/Button";
import { useDialogFocus } from "./ui/use-dialog-focus";

const PROMOTION_PIECE_KEYS: Record<string, Parameters<typeof tPanels>[1]> = {
  q: "panels.board.promoteQueen",
  r: "panels.board.promoteRook",
  b: "panels.board.promoteBishop",
  n: "panels.board.promoteKnight",
};

const PROMOTION_PIECES = [
  { piece: "q" },
  { piece: "r" },
  { piece: "b" },
  { piece: "n" },
] as const;

type PendingDraw = {
  square: string;
  color: MarkColor;
};

// SIG-1194: explorer hover arrow — the blue mark colour, translucent so a
// stored arrow on the same squares still reads as the stronger one.
const EXPLORER_HOVER_ARROW = "rgba(59, 130, 246, 0.6)";

export function BoardPanel({ boardId: boardIdProp, mobile = false }: { boardId?: string; mobile?: boolean } = {}) {
  const locale: SiteLocale = useStudioStore((state) => state.settings.locale);
  const activeBoardId = useActiveBoardId();
  const board = useStudioStore((state) => selectBoard(state, boardIdProp));
  const isActive = board.id === activeBoardId;
  const enginePreview = useStudioStore((state) => state.enginePreview);
  const setEnginePreview = useStudioStore((state) => state.setEnginePreview);
  const engineEval = useStudioStore((state) => state.engineEval);
  const threat = useStudioStore((state) => state.threat);
  const showThreat = useStudioStore((state) => state.showThreat);
  const insightMarks = useStudioStore((state) => state.insightMarks);
  const explorerHover = useStudioStore((state) => state.explorerHover);
  const setShowThreat = useStudioStore((state) => state.setShowThreat);
  // SIG-1209: while a Game Review retry is open on this board, the board shows
  // the retry position (never the tree), and every engine-derived overlay is off.
  const retry = useStudioStore((state) => state.retry);
  const retryHere = retry.active && retry.boardId === board.id;
  const retryWrong = retry.active && retryHere ? retry.wrongFlash : null;
  const retryLocked =
    retry.active && retryHere
      ? Boolean(retry.wrongFlash) || retry.awaitingReply || retry.status === "solved" || retry.status === "revealed"
      : false;
  // SIG-907: only the active session's panel drives the shared threat lease
  // so split-view panels never contend for the `threat` slot.
  useThreat(isActive && !retryHere);
  const baseFen = getFenAt(board.tree, board.path);
  const baseLastMove = getLastMove(board.tree, board.path);
  // Engine preview stays global (active-board-scoped): only the active
  // panel renders the preview FEN; split panels keep their stored position.
  const fen = retry.active && retryHere
    ? (retry.wrongFlash?.fen ?? retry.fen)
    : isActive && enginePreview
      ? enginePreview.fen
      : baseFen;
  const lastMoveKey =
    retry.active && retryHere
      ? retry.wrongFlash
        ? `${retry.wrongFlash.from}${retry.wrongFlash.to}`
        : retry.lastMove
      : isActive && enginePreview
        ? enginePreview.lastMove
        : baseLastMove
          ? `${baseLastMove.from}${baseLastMove.to}`
          : "";
  // SIG-857: primitive settings picks — the old `state.settings` object
  // re-rendered the board on every preference change (e.g. move sound).
  const boardTheme = useStudioStore((state) => state.settings.boardTheme);
  const pieceSet = useStudioStore((state) => state.settings.pieceSet);
  const showEvalBar = useStudioStore((state) => state.settings.showEvalBar);
  const showMoveNavBar = useStudioStore((state) => state.settings.showMoveNavBar);
  const training = useStudioStore((state) => state.training);
  const showMaterialBalance = useStudioStore((state) => state.settings.showMaterialBalance);
  const autoQueen = useStudioStore((state) => state.settings.autoQueen);
  const showCoordinates = useStudioStore((state) => state.settings.showCoordinates);
  const makeUciMove = useStudioStore((state) => state.makeUciMove);
  const flip = useStudioStore((state) => state.flip);
  const setBoardRepertoire = useStudioStore((state) => state.setBoardRepertoire);
  const setActiveBoard = useStudioStore((state) => state.setActiveBoard);
  // SIG-907: split panels are fully interactive. Mutations stay
  // active-board-scoped in the store, so ensure this session is active
  // before mutating — zustand applies set() synchronously, so the
  // following makeUciMove/flip/mark call lands on this board.
  function ensureActive() {
    if (!isActive) {
      setActiveBoard(board.id);
    }
  }
  const toggleEvalBar = useStudioStore((state) => state.toggleEvalBar);
  const toggleMoveNavBar = useStudioStore((state) => state.toggleMoveNavBar);
  function navigate(action: "toStart" | "back" | "forward" | "toEnd") {
    ensureActive();
    useStudioStore.getState()[action]();
  }
  const toggleBoardSquareMark = useStudioStore((state) => state.toggleBoardSquareMark);
  const toggleBoardArrowMark = useStudioStore((state) => state.toggleBoardArrowMark);
  const setupMode = useStudioStore((state) => state.setupMode);
  const setStatus = useStudioStore((state) => state.setStatus);
  const [selected, setSelected] = useState<string | null>(null);
  const [promotion, setPromotion] = useState<{ from: string; to: string } | null>(
    null,
  );
  const [preview, setPreview] = useState<{
    from: string;
    to: string;
    color: MarkColor;
  } | null>(null);
  const [boardMenu, setBoardMenu] = useState<BoardMenuState | null>(null);
  const pending = useRef<PendingDraw | null>(null);
  const promotionRef = useRef<HTMLDivElement>(null);
  // SIG-1464: Alt held forces the picker even with auto-queen on. The
  // react-chessboard handlers do not expose the event, so track it globally.
  const altHeldRef = useRef(false);
  useEffect(() => {
    const track = (event: KeyboardEvent) => {
      altHeldRef.current = event.altKey;
    };
    const clear = () => {
      altHeldRef.current = false;
    };
    window.addEventListener("keydown", track);
    window.addEventListener("keyup", track);
    window.addEventListener("blur", clear);
    return () => {
      window.removeEventListener("keydown", track);
      window.removeEventListener("keyup", track);
      window.removeEventListener("blur", clear);
    };
  }, []);
  useDialogFocus(promotionRef, promotion !== null);
  // SIG-1109: board swipe/long-press stream. Touch events only fire on
  // touch devices, so desktop mouse behavior is untouched. A horizontal
  // swipe navigates (left = forward, right = back via the toolbar handlers);
  // a still hold opens the same BoardContextMenu at the touch point. The
  // long-press move() cancels on swipe drift, so the two never double-fire.
  // Store reads go through getState() (not subscribed hooks) so the gesture
  // handlers never close over a stale board position.
  const touchStartRef = useRef<TouchPoint | null>(null);
  const touchPressRef = useRef<ReturnType<typeof createLongPress> | null>(null);

  const storedMarks = retryHere || (isActive && enginePreview) ? null : getMarksAt(board.tree, board.path);
  const squareMarks = useMemo(() => storedMarks?.squares ?? [], [storedMarks]);
  const arrowMarks = useMemo(() => storedMarks?.arrows ?? [], [storedMarks]);
  // SIG-959: transient Insights overlay (hover / threat arrows). FEN-guarded
  // against the position actually shown, never stored on the tree.
  const insight = !retryHere && isActive && insightMarks?.fen === fen ? insightMarks.marks : null;
  const previewing = Boolean(isActive && enginePreview);
  const replaying = useStudioStore((state) =>
    state.activeBoardId === board.id && state.training && !!state.dueDrill?.replaying
  );
  const skipDueReplay = useStudioStore((state) => state.skipDueReplay);
  const [wasReplaying, setWasReplaying] = useState(replaying);
  if (wasReplaying !== replaying) {
    setWasReplaying(replaying);
    if (replaying) {
      setSelected(null);
      setPromotion(null);
    }
  }
  const trainingMiss = useStudioStore((state) => state.training ? state.trainingMiss : null);
  const trainingHint = isActive && !retryHere && !previewing && trainingMiss?.fenKey === fenKey(fen)
    ? trainingMiss
    : null;
  const hintSquare = trainingHint && trainingHint.hint >= 1 ? trainingHint.uci.slice(0, 2) : null;
  const hintArrow = trainingHint?.hint === 2 ? trainingHint.uci : null;
  const [wasPreviewing, setWasPreviewing] = useState(previewing);
  if (wasPreviewing !== previewing) {
    setWasPreviewing(previewing);
    if (previewing) {
      setSelected(null);
      setPreview(null);
    }
  }

  useEffect(() => {
    // SIG-907: only the active panel publishes — with two boards mounted the
    // last-mounting panel must not overwrite the focused session's FEN.
    if (!isActive) {
      return;
    }
    publishVisibleFen(fen);
    return () => publishVisibleFen(null);
  }, [fen, isActive]);

  useEffect(() => {
    if (previewing) {
      pending.current = null;
    }
  }, [previewing]);

  useEffect(() => {
    function onUp(event: MouseEvent) {
      if (event.button !== 2) {
        return;
      }
      queueMicrotask(() => {
        pending.current = null;
        setPreview(null);
      });
    }
    window.addEventListener("mouseup", onUp);
    return () => window.removeEventListener("mouseup", onUp);
  }, []);

  useEffect(() => {
    if (!promotion) {
      return;
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        setPromotion(null);
      }
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [promotion]);

  // SIG-1209: Esc leaves the retry (the promotion dialog's capture handler
  // runs first and marks its Escape as handled).
  const exitRetry = useStudioStore((state) => state.exitRetry);
  const retryEscape = retryHere && isActive;
  useEffect(() => {
    if (!retryEscape) {
      return;
    }
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) {
        return;
      }
      exitRetry();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [retryEscape, exitRetry]);

  const dests = useMemo(() => {
    if (!selected) {
      return [] as string[];
    }
    try {
      const chess = new Chess(fen);
      return chess
        .moves({ square: selected as Square, verbose: true })
        .map((move) => move.to);
    } catch {
      return [] as string[];
    }
  }, [fen, selected]);

  const squareStyles = useMemo(() => {
    const lastMove =
      lastMoveKey.length === 4
        ? { from: lastMoveKey.slice(0, 2), to: lastMoveKey.slice(2, 4) }
        : null;
    const styles: Record<string, CSSProperties> = {};
    if (lastMove) {
      const tint = retryWrong ? "rgba(220, 38, 38, 0.55)" : "rgba(186, 202, 68, 0.72)";
      styles[lastMove.from] = { backgroundColor: tint };
      styles[lastMove.to] = { backgroundColor: tint };
    }
    if (retry.active && retryHere && retry.hintSquare) {
      styles[retry.hintSquare] = {
        backgroundColor: "rgba(250, 204, 21, 0.6)",
        boxShadow: "inset 0 0 0 3px rgba(250, 204, 21, 0.95)",
      };
    }
    for (const mark of squareMarks) {
      styles[mark.square] = {
        ...(styles[mark.square] ?? {}),
        backgroundColor: MARK_FILL[mark.color],
      };
    }
    for (const mark of insight?.squares ?? []) {
      styles[mark.square] = {
        ...(styles[mark.square] ?? {}),
        backgroundColor: MARK_FILL[mark.color],
      };
    }
    if (selected) {
      styles[selected] = {
        ...(styles[selected] ?? {}),
        boxShadow: "inset 0 0 0 3px rgba(255, 255, 255, 0.55)",
      };
    }
    for (const square of dests) {
      styles[square] = {
        ...(styles[square] ?? {}),
        backgroundImage:
          "radial-gradient(circle, rgba(0,0,0,0.28) 22%, transparent 23%)",
      };
    }
    if (hintSquare) {
      styles[hintSquare] = {
        ...styles[hintSquare],
        backgroundColor: MARK_FILL.B,
        boxShadow: `inset 0 0 0 3px ${MARK_HEX.B}`,
      };
    }
    return styles;
  }, [dests, hintSquare, insight, lastMoveKey, squareMarks, selected, retry, retryHere, retryWrong]);

  // SIG-1219: Game Review tier badge in the top-right corner of the square the
  // current move landed on. Only for the position the tree shows (not an engine
  // preview or a retry) and only once that move has been scored.
  const reviewLabels = useReviewLabels(board.id);
  const badgeLabel = !retryHere && !previewing ? reviewLabels.get(board.path.join(".")) : undefined;
  const badgeSquare = badgeLabel && lastMoveKey.length === 4 ? lastMoveKey.slice(2, 4) : null;
  const squareRenderer = useMemo(() => {
    if (!badgeLabel || !badgeSquare) {
      return undefined;
    }
    const BadgeSquare: SquareRenderer = ({ square, children }) => (
      <div style={{ width: "100%", height: "100%", position: "relative", containerType: square === badgeSquare ? "size" : undefined, ...squareStyles[square] }}>
        {children}
        {square === badgeSquare ? (
          <span
            data-board-tier-badge={badgeLabel}
            role="img"
            aria-label={tierName(locale, badgeLabel)}
            style={{
              position: "absolute",
              top: "2%",
              right: "2%",
              width: `${BOARD_BADGE_FRACTION * 100}%`,
              height: `${BOARD_BADGE_FRACTION * 100}%`,
              pointerEvents: "none",
              zIndex: 3,
            }}
          >
            <TierBadge label={badgeLabel} size="fill" />
          </span>
        ) : null}
      </div>
    );
    return BadgeSquare;
  }, [badgeLabel, badgeSquare, squareStyles, locale]);

  const arrows = useMemo(() => {
    // SIG-1209: no arrows at all during a retry; any of them could be the answer.
    if (retryHere) {
      return [];
    }
    const trainingArrows = hintArrow
      ? [{ from: hintArrow.slice(0, 2), to: hintArrow.slice(2, 4), color: "B" as const }]
      : [];
    const marked = arrowsForRender([...trainingArrows, ...arrowMarks, ...(insight?.arrows ?? [])], preview);
    // SIG-1194: the explorer move under the pointer, FEN-guarded like the
    // insight overlay and drawn on the active board only.
    const hover = isActive && explorerHover && explorerHover.fen === fen ? explorerHover : null;
    const base =
      hover && !marked.some((item) => item.startSquare === hover.from && item.endSquare === hover.to)
        ? [...marked, { startSquare: hover.from, endSquare: hover.to, color: EXPLORER_HOVER_ARROW }]
        : marked;
    // SIG-906: ephemeral threat arrow appended LAST so it renders above
    // stored marks and the draw preview. Never stored in node marks, never
    // part of preview suppression. FEN-guarded: only show for the position
    // the one-shot was computed on. SIG-907: threat overlay applies to the
    // active session's panel only.
    if (!isActive || !showThreat || !threat || threat.fen !== fen) {
      return base;
    }
    const squares = threatSquaresFromUci(threat.uci);
    if (!squares) {
      return base;
    }
    if (base.some((item) => item.startSquare === squares.from && item.endSquare === squares.to)) {
      return base;
    }
    return [
      ...base,
      { startSquare: squares.from, endSquare: squares.to, color: MARK_HEX.R },
    ];
  }, [arrowMarks, hintArrow, insight, isActive, preview, showThreat, threat, fen, explorerHover, retryHere]);

  function attemptMove(from: string, to: string): boolean {
    let chess: Chess;
    try {
      chess = new Chess(fen);
    } catch {
      return false;
    }
    const legal = chess
      .moves({ square: from as Square, verbose: true })
      .filter((move) => move.to === to);
    if (legal.length === 0) {
      return false;
    }
    ensureActive();
    if (legal.some((move) => Boolean(move.promotion))) {
      if (shouldAutoQueen(autoQueen, altHeldRef.current)) {
        const ok = makeUciMove(from, to, "q");
        setSelected(null);
        return ok;
      }
      setPromotion({ from, to });
      setSelected(null);
      return false;
    }
    const ok = makeUciMove(from, to);
    setSelected(null);
    return ok;
  }

  const theme = boardSquareStyles(boardTheme);
  const pieces = piecesForSet(pieceSet, locale);
  const turn = fen.split(" ")[1] === "b" ? "b" : "w";

  if (setupMode && isActive) {
    return <SetupBoardPanel />;
  }

  return (
    <div
      data-mobile-board-gestures=""
      className="grid h-full min-h-0 w-full touch-pan-y place-items-center overflow-hidden bg-studio-panel p-1.5 [container-type:size]"
      onContextMenu={(event) => {
        event.preventDefault();
        setBoardMenu({ x: event.clientX, y: event.clientY });
      }}
      onTouchStart={(event) => {
        const first = event.touches[0];
        if (!first) {
          return;
        }
        const point = touchPoint(first);
        touchStartRef.current = point;
        const press = createLongPress();
        touchPressRef.current = press;
        press.start(point, () => setBoardMenu({ x: first.clientX, y: first.clientY }));
      }}
      onTouchMove={(event) => {
        const first = event.touches[0];
        if (!first) {
          return;
        }
        touchPressRef.current?.move(touchPoint(first));
      }}
      onTouchEnd={(event) => {
        const start = touchStartRef.current;
        touchStartRef.current = null;
        // React synthetic TouchEvent pools: changedTouches/touches must be
        // captured synchronously — after an async gap the pool is empty.
        const changedCount = event.changedTouches.length;
        const remainingCount = event.touches.length;
        const endTouch = changedCount > 0 ? event.changedTouches[0] : null;
        const end = endTouch ? touchPoint(endTouch) : null;
        touchPressRef.current?.end();
        touchPressRef.current = null;
        if (!start || !end) {
          return;
        }
        // Multi-touch is a pinch/zoom concern (out of scope) — ignore it.
        if (remainingCount > 0) {
          return;
        }
        const direction = swipeDirection(start, end);
        if (direction === "left") {
          useStudioStore.getState().forward();
        } else if (direction === "right") {
          useStudioStore.getState().back();
        }
      }}
      onTouchCancel={() => {
        touchStartRef.current = null;
        touchPressRef.current?.cancel();
        touchPressRef.current = null;
      }}
    >
      <MaterialBoardLayout
        fen={fen}
        orientation={board.orientation}
        pieces={pieces}
        locale={locale}
        showMaterialBalance={showMaterialBalance}
        moveNavBar={!mobile && showMoveNavBar && !training && !retryHere ? (
          <BoardMoveNavBar
            tree={board.tree}
            path={board.path}
            locale={locale}
            onStart={() => navigate("toStart")}
            onBack={() => navigate("back")}
            onForward={() => navigate("forward")}
            onEnd={() => navigate("toEnd")}
          />
        ) : null}
        evalBar={showEvalBar ? (
          <BoardEvalBar
            pawns={engineEval?.pawns ?? 0}
            label={engineEval?.label ?? "0.00"}
            orientation={board.orientation}
            neutral={retryHere}
          />
        ) : null}
      >
        <div
          data-board-image=""
          data-orientation={board.orientation}
          data-retry={retryHere ? "" : undefined}
          className="relative aspect-square h-full overflow-hidden rounded-lg shadow-[0_6px_20px_rgb(0_0_0/0.28)] ring-1 ring-studio-border-strong"
          onContextMenu={(event) => {
            event.preventDefault();
            event.stopPropagation();
            if (replaying) {
              skipDueReplay();
            }
          }}
        >
        <Chessboard
          key={`${board.id}-${pieceSet}`}
          options={{
            id: `board-${board.id}`,
            position: fen,
            boardOrientation: board.orientation,
            showNotation: showCoordinates,
            animationDurationInMs: 0,
            showAnimations: false,
            allowDrawingArrows: false,
            clearArrowsOnClick: false,
            clearArrowsOnPositionChange: false,
            arrows,
            lightSquareStyle: theme.light,
            darkSquareStyle: theme.dark,
            // SIG-1192: the library's fixed brown/cream labels were about 2:1
            // on the studio theme.
            ...boardCoordinateOptions(boardTheme),
            pieces,
            squareStyles,
            squareRenderer,
            boardStyle: { width: "100%", height: "100%", borderRadius: 8, overflow: "hidden" },
            canDragPiece: ({ piece }) => {
              if (replaying || previewing || retryLocked) {
                return false;
              }
              const color = piece.pieceType.startsWith("w") ? "w" : "b";
              return color === turn;
            },
            onPieceDrop: ({ sourceSquare, targetSquare }) => {
              if (replaying || previewing || retryLocked || !targetSquare) {
                return false;
              }
              return attemptMove(sourceSquare, targetSquare);
            },
            onSquareClick: ({ square, piece }) => {
              if (replaying) {
                skipDueReplay();
                return;
              }
              if (previewing) {
                // Never leave the user in a dead board: a lingering engine
                // preview (hover that did not clear) must not swallow clicks.
                setEnginePreview(null);
                return;
              }
              if (retryLocked) {
                return;
              }
              if (selected && dests.includes(square)) {
                attemptMove(selected, square);
                return;
              }
              if (piece) {
                const color = piece.pieceType.startsWith("w") ? "w" : "b";
                if (color === turn) {
                  setSelected(square);
                  return;
                }
              }
              setSelected(null);
            },
            onSquareMouseDown: ({ square }, event) => {
              if (previewing) {
                // First press on the board clears a stale engine preview so
                // the next click/drag is not silently blocked.
                setEnginePreview(null);
                return;
              }
              if (replaying || event.button !== 2) {
                return;
              }
              pending.current = {
                square,
                color: colorFromModifiers(event),
              };
            },
            onSquareMouseUp: ({ square }, event) => {
              if (replaying || event.button !== 2) {
                return;
              }
              const start = pending.current;
              pending.current = null;
              setPreview(null);
              if (!start) {
                return;
              }
              if (start.square === square) {
                ensureActive();
                toggleBoardSquareMark(square, start.color);
                return;
              }
              ensureActive();
              toggleBoardArrowMark(start.square, square, start.color);
            },
            onMouseOverSquare: ({ square }) => {
              const start = pending.current;
              if (!start || start.square === square) {
                setPreview(null);
                return;
              }
              setPreview({ from: start.square, to: square, color: start.color });
            },
          }}
        />
        {promotion ? (
          <div
            className="absolute inset-0 z-10 flex items-center justify-center bg-studio-scrim"
            role="dialog"
            aria-modal="true"
            aria-label={tPanels(locale, "panels.board.promoteDialog")}
            data-promotion-open
          >
            <div
              ref={promotionRef}
              className="flex flex-col gap-2 rounded-[10px] border border-studio-border-strong bg-studio-elevated p-3 shadow-2xl"
            >
              <span className="text-caption uppercase tracking-wider text-studio-faint">{tPanels(locale, "panels.board.promoteTo")}</span>
              <div className="flex gap-1.5">
                {PROMOTION_PIECES.map(({ piece }) => (
                  <Button
                    key={piece}
                    onClick={() => {
                      ensureActive();
                      makeUciMove(promotion.from, promotion.to, piece);
                      setPromotion(null);
                    }}
                  >
                    {tPanels(locale, PROMOTION_PIECE_KEYS[piece])}
                  </Button>
                ))}
              </div>
              <Button variant="ghost" size="sm" onClick={() => setPromotion(null)}>
                {tPanels(locale, "panels.board.cancel")}
              </Button>
            </div>
          </div>
        ) : null}
        </div>
      </MaterialBoardLayout>
      {boardMenu ? (
        <BoardContextMenu
          menu={boardMenu}
          showEvalBar={showEvalBar}
          showMoveNavBar={showMoveNavBar}
          showThreat={showThreat}
          repertoireColor={board.repertoireColor}
          locale={locale}
          onFlip={() => {
            ensureActive();
            flip();
          }}
          onToggleEvalBar={toggleEvalBar}
          onToggleMoveNavBar={mobile ? undefined : toggleMoveNavBar}
          onToggleThreat={() => setShowThreat(!showThreat)}
          onMarkWhite={() => {
            ensureActive();
            setBoardRepertoire(board.id, "white");
          }}
          onMarkBlack={() => {
            ensureActive();
            setBoardRepertoire(board.id, "black");
          }}
          onClearMark={() => {
            ensureActive();
            setBoardRepertoire(board.id, null);
          }}
          onCopyFen={() => {
            void (async () => {
              try {
                await navigator.clipboard.writeText(fenToCopy(fen));
                setStatus(tPanels(locale, "panels.board.fenCopied"));
              } catch {
                setStatus(tPanels(locale, "panels.board.fenCopyFailed"));
              }
            })();
          }}
          onCopyImage={() => {
            void (async () => {
              const element = boardImageElement();
              if (!element) {
                setStatus(tPanels(locale, "panels.board.notOpen"));
                return;
              }
              try {
                const blob = await boardPngBlob(element);
                try {
                  await copyPngToClipboard(blob);
                  setStatus(tPanels(locale, "panels.board.imageCopied"));
                } catch {
                  downloadPng(blob, "board.png");
                  setStatus(tPanels(locale, "panels.board.imageDownloaded"));
                }
              } catch {
                setStatus(tPanels(locale, "panels.board.imageCopyFailed"));
              }
            })();
          }}
          onSearchLibrary={() => searchPositionInLibrary(fen)}
          onClose={() => setBoardMenu(null)}
        />
      ) : null}
    </div>
  );
}
