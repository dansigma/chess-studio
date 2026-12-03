// SIG-1375 / SIG-1640: pure state of the review session. It asks the due moves
// one by one; missed moves come back at the end. The summary lists every line
// reviewed with its mistakes and next due date.
import { tCourse } from "@/src/i18n/course-strings";
import { formatInteger } from "@/src/i18n/format";
import type { SiteLocale } from "@/src/i18n/locale";
import { orderDueMoves, type DueMove, type ReviewOrder } from "../review-queue.ts";

/** One line of the end-of-session summary. */
export type ReviewLineResult = {
  variationId: string;
  title: string;
  chapterTitle: string;
  /** Moves of this line missed on the first attempt. */
  mistakes: number;
  /** Moves of this line asked in the session. */
  moves: number;
  /** ISO time the line is next due after this review. */
  dueAt: string;
};

export type ReviewItem = { move: DueMove; retry: boolean };

export type ReviewSessionPhase = "playing" | "summary";

/**
 * SIG-1640: the session asks the due moves one by one. The first attempt of
 * a move decides its grade (`outcomes`); a miss queues the move again at the
 * end (a retry, which is not graded) until it is played right.
 */
export type ReviewSessionState = {
  queue: ReviewItem[];
  /** Position of the item on the board. */
  index: number;
  phase: ReviewSessionPhase;
  /** First-attempt result of every move answered so far, in answer order. */
  outcomes: { move: DueMove; mistakes: number }[];
  /** Moves played right (first time or after a retry). */
  resolved: number;
  /** Moves the session started with. */
  total: number;
};

export function startReviewSession(moves: readonly DueMove[]): ReviewSessionState {
  return {
    queue: moves.map((move) => ({ move, retry: false })),
    index: 0,
    phase: moves.length === 0 ? "summary" : "playing",
    outcomes: [],
    resolved: 0,
    total: moves.length,
  };
}

export type ReviewSessionAction =
  | { type: "answer"; correct: boolean }
  /** Reorders the moves not asked yet; retries stay at the end. */
  | { type: "reorder"; order: ReviewOrder; random?: () => number };

export function reviewSessionReducer(
  state: ReviewSessionState,
  action: ReviewSessionAction,
): ReviewSessionState {
  if (state.phase !== "playing") {
    return state;
  }
  switch (action.type) {
    case "answer": {
      const item = state.queue[state.index];
      if (!item) {
        return { ...state, phase: "summary" };
      }
      const queue = action.correct ? state.queue : [...state.queue, { move: item.move, retry: true }];
      const outcomes = item.retry
        ? state.outcomes
        : [...state.outcomes, { move: item.move, mistakes: action.correct ? 0 : 1 }];
      const index = state.index + 1;
      return {
        ...state,
        queue,
        outcomes,
        index,
        resolved: state.resolved + (action.correct ? 1 : 0),
        phase: index >= queue.length ? "summary" : "playing",
      };
    }
    case "reorder": {
      const rest = state.queue.slice(state.index);
      const fresh = orderDueMoves(
        rest.filter((item) => !item.retry).map((item) => item.move),
        action.order,
        action.random,
      ).map((move) => ({ move, retry: false }));
      const retries = rest.filter((item) => item.retry);
      return { ...state, queue: [...state.queue.slice(0, state.index), ...fresh, ...retries] };
    }
  }
}

/** Summary rows: one per line, in the order the lines first appeared. */
export function lineResults(
  outcomes: ReviewSessionState["outcomes"],
  dueAt: (variationId: string) => string,
): ReviewLineResult[] {
  const byLine = new Map<string, ReviewLineResult>();
  for (const { move, mistakes } of outcomes) {
    const row = byLine.get(move.variationId) ?? {
      variationId: move.variationId,
      title: move.variationTitle,
      chapterTitle: move.chapterTitle,
      mistakes: 0,
      moves: 0,
      dueAt: dueAt(move.variationId),
    };
    row.mistakes += mistakes;
    row.moves += 1;
    byLine.set(move.variationId, row);
  }
  return [...byLine.values()];
}

/** "Sem erros" / "N erros" for one reviewed line. */
export function reviewResultText(locale: SiteLocale, mistakes: number): string {
  if (mistakes <= 0) {
    return tCourse(locale, "course.review.result.clean");
  }
  return tCourse(
    locale,
    mistakes === 1
      ? "course.review.result.mistakes.one"
      : "course.review.result.mistakes.other",
    { count: formatInteger(locale, mistakes) },
  );
}
