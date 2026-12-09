"use client";

// SIG-1724: interactive read-only viewer for a shared board. The snapshot
// (title + full PGN + orientation) is resolved on the server by the page and
// handed over as `initialSnapshot`; without it (the server could not look
// the token up) the viewer fetches the view API exactly once and treats
// 404/410 as terminal — no retry loop. Navigation reuses the Studio's own
// notation (`Line` in read-only context, as in the Library preview and the
// Live board) and board (`StudyBoard`, display-only): move tokens are
// clickable, comments/variations render as in the Studio, and arrow keys
// step through the game. The cursor starts at the position saved in the
// PGN (its FEN header / start position): the snapshot stores no cursor
// path, so there is nothing else to start from.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react";
import { importPgn } from "@/src/chess/pgn";
import { writeCourseStudyImport } from "@/src/chess/share-board";
import { getFenAt, getNodeAt, goBack, goEnd, goForward, type Path } from "@/src/chess/tree";
import { sharedBoardPlayerNames, type SharedBoardSnapshot } from "@/src/lib/shared-board-snapshot";
import { HoverPrefetchLink } from "@/src/site/HoverPrefetchLink";
import { MAIN_CONTENT_ID } from "@/src/site/SkipLink";
import { tStudioChrome } from "@/src/i18n/studio-chrome-strings";
import { useStudioStore } from "@/src/store/studio-store";
import { StudyBoard } from "@/src/courses/ui/StudyBoard";
import { Line, NotationReadOnlyContext } from "./NotationMoves";
import { pathKey } from "./notation-format";
import { pgnResultCaption } from "./ResultMark";
import { Button, buttonClasses } from "./ui/Button";

type ViewState =
  | { kind: "loading" }
  | { kind: "unavailable" }
  | { kind: "failed" }
  | { kind: "ready"; snapshot: SharedBoardSnapshot };

const NO_COLLAPSE = new Set<string>();
const noop = () => {};

export function SharedBoardView({
  token,
  initialSnapshot,
}: {
  token: string;
  /** Server-resolved snapshot (SIG-1724); when present no fetch happens. */
  initialSnapshot?: SharedBoardSnapshot;
}) {
  const router = useRouter();
  const locale = useStudioStore((state) => state.settings.locale);
  const moveNotation = useStudioStore((state) => state.settings.moveNotation);
  const [view, setView] = useState<ViewState>(() =>
    initialSnapshot ? { kind: "ready", snapshot: initialSnapshot } : { kind: "loading" },
  );
  const [openFailed, setOpenFailed] = useState(false);
  const [path, setPath] = useState<Path>([]);
  const notationRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (initialSnapshot) {
      return;
    }
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(`/api/shared-boards/view/${encodeURIComponent(token)}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (response.status === 404 || response.status === 410) {
          // Terminal: an unknown/revoked link will not come back, so the
          // viewer stops here instead of polling the API again.
          setView({ kind: "unavailable" });
        } else if (response.ok) {
          setView({ kind: "ready", snapshot: (await response.json()) as SharedBoardSnapshot });
        } else {
          setView({ kind: "failed" });
        }
      } catch {
        if (!controller.signal.aborted) setView({ kind: "failed" });
      }
    }
    void load();
    return () => controller.abort();
  }, [token, initialSnapshot]);

  const snapshot = view.kind === "ready" ? view.snapshot : null;
  // SIG-1724 (OCR): parsing is guarded so an unparsable PGN degrades to the
  // "failed" state below instead of crashing the viewer. `importPgn`
  // absorbs corrupt input internally today; this keeps the page safe if
  // that ever changes.
  const game = useMemo(() => {
    if (!snapshot) {
      return null;
    }
    try {
      return importPgn(snapshot.pgn);
    } catch {
      return null;
    }
  }, [snapshot]);

  const currentKey = pathKey(path);
  useEffect(() => {
    const active = notationRef.current?.querySelector('[aria-current="step"]');
    if (active && typeof active.scrollIntoView === "function") {
      active.scrollIntoView({ block: "nearest" });
    }
  }, [currentKey]);

  if (view.kind === "loading") {
    return (
      <main id={MAIN_CONTENT_ID} tabIndex={-1} className="mx-auto max-w-5xl p-6 outline-none">
        <p role="status" aria-busy="true">{tStudioChrome(locale, "chrome.shared.loading")}</p>
      </main>
    );
  }

  if (!snapshot || !game) {
    const unavailable = view.kind === "unavailable";
    return (
      <main id={MAIN_CONTENT_ID} tabIndex={-1} className="mx-auto max-w-3xl px-6 py-10 outline-none">
        <p role="status" className="text-xl font-semibold">
          {tStudioChrome(locale, unavailable ? "chrome.shared.unavailable" : "chrome.shared.viewFailed")}
        </p>
        {unavailable ? (
          <p className="mt-2 text-body text-studio-muted">{tStudioChrome(locale, "chrome.shared.notFoundBody")}</p>
        ) : null}
        <HoverPrefetchLink href="/studio" className={`${buttonClasses({ variant: "primary" })} mt-4`}>
          {tStudioChrome(locale, "chrome.shared.goToStudio")}
        </HoverPrefetchLink>
      </main>
    );
  }

  const { tree, headers } = game;
  const node = getNodeAt(tree, path);
  const fen = getFenAt(tree, path);
  const marks = node?.marks ?? (path.length === 0 ? tree.startMarks : undefined);
  const squareStyles = node
    ? {
        [node.from]: { backgroundColor: "rgba(255, 213, 79, 0.4)" },
        [node.to]: { backgroundColor: "rgba(255, 213, 79, 0.4)" },
      }
    : {};
  const players = sharedBoardPlayerNames(headers);
  const result = pgnResultCaption(headers.Result, locale);
  const atStart = path.length === 0;
  const atLastMove = goForward(tree, path) === path;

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

  function openInStudio() {
    if (!snapshot) {
      return;
    }
    const { title, pgn, orientation } = snapshot;
    if (!writeCourseStudyImport({ title, pgn, orientation, kind: "shared" })) {
      setOpenFailed(true);
      return;
    }
    router.push("/studio");
  }

  return (
    <main id={MAIN_CONTENT_ID} tabIndex={-1} className="mx-auto max-w-5xl p-4 outline-none sm:p-6">
      <header className="mb-5 flex flex-wrap items-center gap-4">
        <div className="min-w-0 grow">
          <h1 className="break-words text-2xl font-semibold">{snapshot.title}</h1>
          {players.length === 2 ? (
            <p className="mt-1 text-body text-studio-muted">
              {players[0]} vs {players[1]}
            </p>
          ) : null}
        </div>
        <Button variant="primary" onClick={openInStudio}>
          {tStudioChrome(locale, "chrome.shared.open")}
        </Button>
      </header>
      {openFailed ? (
        <p role="alert" className="mb-4 text-studio-danger">
          {tStudioChrome(locale, "chrome.shared.openFailed")}
        </p>
      ) : null}
      <div
        tabIndex={0}
        onKeyDown={onKeyDown}
        className="grid gap-5 outline-none focus-visible:ring-1 focus-visible:ring-studio-accent md:grid-cols-2"
      >
        <div>
          <div className="aspect-square">
            <StudyBoard
              id="shared-board"
              fen={fen}
              orientation={snapshot.orientation}
              marks={marks}
              squareStyles={squareStyles}
            />
          </div>
          <div className="mt-3 grid grid-cols-4 gap-1 *:min-h-11 md:*:min-h-10" role="group" aria-label={tStudioChrome(locale, "chrome.shared.notation")}>
            <Button variant="secondary" size="md" onClick={goFirst} disabled={atStart} aria-label={tStudioChrome(locale, "chrome.shared.first")}>
              <ChevronsLeft size={18} />
            </Button>
            <Button variant="secondary" size="md" onClick={goPrev} disabled={atStart} aria-label={tStudioChrome(locale, "chrome.moves.previous")}>
              <ChevronLeft size={18} />
            </Button>
            <Button variant="secondary" size="md" onClick={goNext} disabled={atLastMove} aria-label={tStudioChrome(locale, "chrome.moves.next")}>
              <ChevronRight size={18} />
            </Button>
            <Button
              variant="secondary"
              size="md"
              onClick={goLast}
              disabled={goEnd(tree, path).length === path.length}
              aria-label={tStudioChrome(locale, "chrome.shared.last")}
            >
              <ChevronsRight size={18} />
            </Button>
          </div>
        </div>
        <section className="flex min-h-0 flex-col rounded-lg border border-studio-border bg-studio-panel p-4" aria-label={tStudioChrome(locale, "chrome.shared.notation")}>
          {tree.startComment ? (
            <div className="mb-2 border-l-2 border-studio-comment/40 pl-2 text-studio-comment">{tree.startComment}</div>
          ) : null}
          <div ref={notationRef} className="min-h-24 flex-1 overflow-auto text-body">
            {tree.children.length === 0 ? (
              <div className="text-studio-faint">{tStudioChrome(locale, "chrome.shared.noMoves")}</div>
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
          {result ? (
            <div className="mt-5 flex items-center justify-center gap-2 border-t border-studio-border-subtle pt-3">
              <span className="rounded-[5px] bg-studio-hover-strong px-2 py-0.5 text-body font-semibold tabular-nums text-studio-fg">
                {result.mark}
              </span>
              <span className="text-dense text-studio-faint">{result.label}</span>
            </div>
          ) : null}
        </section>
      </div>
    </main>
  );
}
