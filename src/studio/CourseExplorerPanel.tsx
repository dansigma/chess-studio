"use client";

// SIG-1794: the course-scoped explorer inside the Studio's bare Explorer
// panel. It renders the merged course graph (see `course-explorer.ts`):
// moves left the current position, the status dot is the student's projected
// progress on that move (shared moves included), and the detail block lists
// the lines through the selected move with links into the lesson at that
// frame. Clicking a move walks the graph and moves the board to the same
// position (by FEN, so transpositions land on the first matching node);
// switching the root opens that root's merged board. GAME DATABASE drops
// back to the regular explorer chrome with the same board and position.
import { useMemo } from "react";
import Link from "next/link";
import { ArrowLeft, SkipBack } from "lucide-react";
import { fenKey, findPathForFen } from "@/src/chess/tree";
import { formatSan, sideFromFen } from "@/src/chess/move-notation";
import { formatInteger } from "@/src/i18n/format.ts";
import type { SiteLocale } from "@/src/i18n/locale.ts";
import { tPanels } from "@/src/i18n/studio-panel-strings.ts";
import {
  courseExplorerEdgesAt,
  courseExplorerHasDueAhead,
  courseExplorerLineHref,
  COURSE_EXPLORER_STATUSES,
  type CourseExplorerEdge,
  type CourseExplorerMoveStatus,
  type CourseExplorePayload,
} from "@/src/courses/course-explorer";
import { reviewHref } from "@/src/courses/review-queue";
import { useStudioStore } from "@/src/store/studio-store";
import { Button } from "./ui/Button";
import { Segmented } from "./ui/Controls";
import {
  courseBoardId,
  registerCourseBoard,
  courseExplorerCurrentPosition,
  setCourseExplorerMode,
  setCourseExplorerNavigation,
  useCourseExplorerContext,
} from "./course-explorer-context";

const STATUS_COLORS: Record<CourseExplorerMoveStatus, string> = {
  notLearned: "var(--studio-disabled)",
  learning: "var(--studio-accent)",
  mature: "var(--studio-success)",
  difficult: "var(--studio-warning-fg)",
  paused: "var(--studio-muted)",
  due: "var(--studio-danger)",
};

function StatusSwatch({ status }: { status: CourseExplorerMoveStatus }) {
  return (
    <span
      aria-hidden="true"
      className="inline-block h-2 w-2 shrink-0 rounded-full border border-studio-border-strong"
      style={{ background: STATUS_COLORS[status] }}
    />
  );
}

function moveNumberLabel(fen: string): string {
  const fields = fen.trim().split(/\s+/);
  const full = fields[5] ?? "1";
  return fields[1] === "b" ? `${full}…` : `${full}.`;
}

function syncBoardToPosition(payload: CourseExplorePayload, rootKey: string, fen: string): void {
  const root = payload.roots.find((candidate) => fenKey(candidate.startFen) === rootKey) ?? payload.roots[0];
  if (!root) return;
  const store = useStudioStore.getState();
  const id = courseBoardId(rootKey);
  const existing = store.boards.find(board => board.id === id && fenKey(board.tree.startFen) === rootKey);
  if (!existing) {
    store.openListedGame({
      title: payload.courseTitle,
      pgn: root.pgn,
      atFen: fen,
      openInNewBoard: true,
      saveNewBoard: false,
      orientation: payload.color,
    });
    registerCourseBoard(rootKey, useStudioStore.getState().active().id);
  } else if (store.active().id !== existing.id) {
    store.setActiveBoard(existing.id);
  }
  const board = useStudioStore.getState().active();
  const path = findPathForFen(board.tree, fen);
  if (path) useStudioStore.getState().goPath(path);
}

export function CourseExplorerSwitch() {
  const context = useCourseExplorerContext();
  const locale = useStudioStore(state => state.settings.locale);
  if (!context) return null;
  return (
    <div className="mt-2">
      <Segmented
        compact
        ariaLabel={tPanels(locale, "explorer.course.title")}
        value={context.mode}
        options={[
          { value: "course", label: tPanels(locale, "explorer.courseData") },
          { value: "database", label: tPanels(locale, "explorer.gameDatabase") },
        ]}
        onChange={(mode) => {
          if (mode === "course") {
            const fen = context.payload.model.fenByPosition[courseExplorerCurrentPosition(context)];
            syncBoardToPosition(context.payload, context.root, fen);
          }
          setCourseExplorerMode(mode);
        }}
      />
    </div>
  );
}

export function CourseExplorerPanel() {
  const context = useCourseExplorerContext();
  const locale: SiteLocale = useStudioStore((state) => state.settings.locale);
  const moveNotation = useStudioStore((state) => state.settings.moveNotation);
  const setExplorerHover = useStudioStore((state) => state.setExplorerHover);

  const current = useMemo(() => (context ? courseExplorerCurrentPosition(context) : ""), [context]);
  const trailEdges = useMemo(() => {
    if (!context) return [];
    const edges: CourseExplorerEdge[] = [];
    let position = context.root;
    for (const key of context.trail) {
      const edge = context.payload.model.edges[key];
      if (!edge || edge.from !== position) break;
      edges.push(edge);
      position = edge.to;
    }
    return edges;
  }, [context]);

  if (!context || context.mode !== "course") return null;
  const { payload } = context;
  const model = payload.model;
  const edges = courseExplorerEdgesAt(model, current);
  const currentFen = model.fenByPosition[current] ?? payload.roots.find((root) => fenKey(root.startFen) === current)?.startFen ?? current;
  const lastEdge = trailEdges[trailEdges.length - 1] ?? null;
  const side = currentFen.trim().split(/\s+/)[1] === "b" ? "b" : "w";
  const dueAhead = courseExplorerHasDueAhead(model, current);
  const lastEdgeDue = lastEdge?.student && lastEdge.status === "due";

  const linesLabel = (count: number) =>
    tPanels(locale, count === 1 ? "explorer.course.lines.one" : "explorer.course.lines.other", { count: formatInteger(locale, count) });

  function navigate(root: string, trail: readonly string[], fen: string): void {
    setCourseExplorerNavigation(root, trail);
    syncBoardToPosition(payload, root, fen);
  }

  function openRoot(rootKey: string): void {
    const startFen = model.fenByPosition[rootKey] ?? payload.roots.find((root) => fenKey(root.startFen) === rootKey)?.startFen ?? rootKey;
    navigate(rootKey, [], startFen);
  }

  // Contextual action for the detail block: a due student move reviews from
  // its own position; otherwise due moves ahead review from here, and any
  // other step resumes the first matching line at the saved frontier.
  const reviewPosition = lastEdgeDue && lastEdge ? lastEdge.from : dueAhead ? current : null;
  const learnTarget = (() => {
    if (lastEdge) {
      const first = lastEdge.lines[0];
      return first ? { lineId: first.lineId, frame: first.frame } : null;
    }
    const firstLineId = (model.rootLines[current] ?? [])[0];
    return firstLineId ? { lineId: firstLineId, frame: 0 } : null;
  })();

  return (
    <div data-course-explorer className="flex h-full flex-col bg-studio-panel text-body text-studio-fg">
      <div className="shrink-0 border-b border-studio-border-subtle px-3 pb-2 pt-2">
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate font-semibold" title={payload.courseTitle}>
            {payload.courseTitle}
          </span>
        </div>
        <CourseExplorerSwitch />
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {model.roots.length > 1 ? (
            <label className="flex min-w-0 flex-1 items-center gap-1.5 text-caption text-studio-muted">
              <span className="shrink-0">{tPanels(locale, "explorer.course.rootLabel")}</span>
              <select
                aria-label={tPanels(locale, "explorer.course.rootLabel")}
                value={context.root}
                onChange={(event) => openRoot(event.target.value)}
                className="min-w-0 flex-1 truncate rounded-md border border-studio-border bg-transparent px-1 py-0.5 text-dense text-studio-fg outline-none focus:border-studio-accent"
              >
                {model.roots.map((rootKey) => (
                  <option key={rootKey} value={rootKey}>
                    {`${moveNumberLabel(model.fenByPosition[rootKey] ?? rootKey)} ${linesLabel((model.rootLines[rootKey] ?? []).length)}`}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <Button
            variant="secondary"
            size="sm"
            disabled={trailEdges.length === 0}
            onClick={() => {
              const trail = context.trail.slice(0, -1);
              const parent = trail.length ? model.edges[trail[trail.length - 1]]?.from ?? context.root : context.root;
              navigate(context.root, trail, model.fenByPosition[parent] ?? currentFen);
            }}
          >
            <ArrowLeft size={14} aria-hidden="true" />
            {tPanels(locale, "explorer.course.back")}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={trailEdges.length === 0}
            onClick={() => openRoot(context.root)}
          >
            <SkipBack size={14} aria-hidden="true" />
            {tPanels(locale, "explorer.course.start")}
          </Button>
        </div>
        <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1" aria-label={tPanels(locale, "explorer.course.title")}>
          {COURSE_EXPLORER_STATUSES.map((status) => (
            <li key={status} className="flex items-center gap-1.5 text-caption text-studio-muted">
              <StatusSwatch status={status} />
              <span>{tPanels(locale, `explorer.course.status.${status}`)}</span>
            </li>
          ))}
        </ul>
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        {edges.length === 0 ? (
          <p className="px-3 py-4 text-dense text-studio-faint">{tPanels(locale, "explorer.course.empty")}</p>
        ) : (
          edges.map((edge) => {
            const fromFen = model.fenByPosition[edge.from] ?? currentFen;
            return (
              <button
                key={edge.key}
                type="button"
                data-course-move={edge.uci}
                className="grid w-full grid-cols-[52px_minmax(0,1fr)_auto] items-center gap-3 px-3 py-1.5 text-left hover:bg-studio-hover"
                onMouseEnter={() => setExplorerHover({ fen: fromFen, from: edge.uci.slice(0, 2), to: edge.uci.slice(2, 4) })}
                onFocus={() => setExplorerHover({ fen: fromFen, from: edge.uci.slice(0, 2), to: edge.uci.slice(2, 4) })}
                onMouseLeave={() => setExplorerHover(null)}
                onBlur={() => setExplorerHover(null)}
                onClick={() => navigate(context.root, [...context.trail, edge.key], edge.toFen)}
              >
                <span className="font-semibold tabular-nums">
                  {moveNumberLabel(fromFen)}
                  {formatSan(edge.san, moveNotation, side)}
                </span>
                <span className="flex min-w-0 items-center gap-1.5 text-caption text-studio-muted">
                  {edge.status ? (
                    <>
                      <StatusSwatch status={edge.status} />
                      <span className="sr-only">{tPanels(locale, `explorer.course.status.${edge.status}`)}</span>
                    </>
                  ) : null}
                  <span>{linesLabel(edge.lines.length)}</span>
                </span>
                <span aria-hidden="true" />
              </button>
            );
          })
        )}
      </div>

      <div data-course-explorer-detail className="shrink-0 border-t border-studio-border-subtle px-3 py-2">
        {lastEdge ? (
          <>
            <p className="text-dense">
              <span className="font-semibold">
                {moveNumberLabel(model.fenByPosition[lastEdge.from] ?? currentFen)}
                {formatSan(lastEdge.san, moveNotation, sideFromFen(model.fenByPosition[lastEdge.from] ?? currentFen))}
              </span>
              {lastEdge.status ? (
                <span className="ml-2 inline-flex items-center gap-1.5 text-caption text-studio-muted">
                  <StatusSwatch status={lastEdge.status} />
                  {tPanels(locale, `explorer.course.status.${lastEdge.status}`)}
                </span>
              ) : null}
            </p>
            <p className="mt-1 text-caption text-studio-muted">
              {tPanels(locale, "explorer.course.moveLines")} · {linesLabel(lastEdge.lines.length)}
            </p>
            <ul className="mt-1 space-y-1">
              {lastEdge.lines.map((occurrence) => {
                const line = model.lines[occurrence.lineId];
                if (!line) return null;
                return (
                  <li key={occurrence.lineId}>
                    <Link
                      href={courseExplorerLineHref(payload.courseSlug, occurrence.lineId, occurrence.frame)}
                      className="text-dense text-studio-accent-text hover:underline"
                    >
                      {line.chapterTitle} · {line.title}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </>
        ) : null}
        <div className="mt-2 flex flex-wrap gap-2">
          {reviewPosition ? (
            <Link
              href={reviewHref(payload.courseSlug, undefined, undefined, reviewPosition)}
              data-course-explorer-review
              className="inline-flex min-h-6 items-center rounded bg-studio-accent-soft px-2 py-0.5 text-caption font-medium text-studio-accent-text hover:bg-studio-hover-strong"
            >
              {tPanels(locale, "explorer.course.reviewFromHere")}
            </Link>
          ) : learnTarget ? (
            <Link
              href={`/courses/${encodeURIComponent(payload.courseSlug)}/${encodeURIComponent(learnTarget.lineId)}`}
              data-course-explorer-learn
              className="inline-flex min-h-6 items-center rounded bg-studio-accent-soft px-2 py-0.5 text-caption font-medium text-studio-accent-text hover:bg-studio-hover-strong"
            >
              {tPanels(locale, "explorer.course.learnLine")}
            </Link>
          ) : null}
        </div>
      </div>
    </div>
  );
}
