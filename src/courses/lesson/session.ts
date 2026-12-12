// Shared state for the guided lesson and the quiz used in Train and Review.
import { MARK_HEX } from "@/src/chess/marks.ts";
import type { LessonFrame } from "../lesson.ts";

export type LessonMode = "learn" | "train";
export type LessonPhase = "playing" | "summary";

/** Treinar hint ladder: 0 none, 1 the piece to move, 2 the full arrow. */
export type LessonHintLevel = 0 | 1 | 2;

export type LessonSession = {
  mode: LessonMode;
  /** Questions fixed at line open and carried from Learn into Train. */
  newSteps?: ReadonlySet<number>;
  /** Furthest frame reached in this pass; navigation never goes past it. */
  reachedStep: number;
  /** Frame on the board. */
  viewStep: number;
  mistakes: number;
  mistakesByStep?: Record<number, number>;
  /** A wrong answer or hint marks the original question as needing help. */
  againByStep?: Record<number, number>;
  retryQueue?: number[];
  retrying?: boolean;
  revealing?: boolean;
  /**
   * SIG-1792: wrong attempts at the current frontier question in this
   * presentation (immediate retry). Reset whenever the frontier advances;
   * absent means no wrong attempt yet at this question.
   */
  attemptsAtStep?: number;
  hintsUsed: number;
  /** Current rung of the Treinar hint ladder. */
  hintLevel: LessonHintLevel;
  phase: LessonPhase;
};

export const INITIAL_LESSON_SESSION: LessonSession = {
  mode: "learn",
  reachedStep: 0,
  viewStep: 0,
  mistakes: 0,
  hintsUsed: 0,
  hintLevel: 0,
  phase: "playing",
};

export type LessonSessionAction =
  /** Load a line: mode from the address, frontier from saved progress. */
  | { type: "open"; mode: LessonMode; step: number; lastStep: number; newSteps?: ReadonlySet<number> }
  /** Start a mode from the first move (Refazer, Continuar para Revisão). */
  | { type: "start"; mode: LessonMode; lastStep: number; wholeLine?: boolean }
  /** Browse without touching progress or mistakes. */
  | { type: "view"; step: number; lastStep: number }
  /** One frame forward: a correct student move or an auto-played opponent move. */
  | { type: "advance"; lastStep: number }
  /**
   * A wrong student move. In Train it reveals the answer and sends the
   * missed question to the queue — unless immediate retry (SIG-1792) keeps
   * the student on the same position until `maxAttempts` wrong attempts.
   * Defaults (no fields) reproduce the reveal-on-first-miss behaviour.
   */
  | { type: "wrong"; immediateRetry?: boolean; maxAttempts?: number }
  /** Treinar only: next rung of the hint ladder, counted. */
  | { type: "hint" };

function clampStep(step: number, lastStep: number): number {
  return Math.max(0, Math.min(step, Math.max(lastStep, 0)));
}

/** The last frame is the line's end, including a one-frame line. */
function phaseAt(step: number, lastStep: number): LessonPhase {
  return step >= Math.max(lastStep, 0) ? "summary" : "playing";
}

/**
 * Frontier a line opens on. Treinar always starts from the first move (also
 * after a reload with ?modo=treinar). Aprender opens a learned line on its
 * plan + summary and otherwise resumes at the saved frontier.
 */
export function lessonOpenStep(
  mode: LessonMode,
  saved: { step: number; learned: boolean } | undefined,
  lastStep: number,
  firstNewStep = 0,
): number {
  if (mode === "train") {
    return 0;
  }
  if (saved?.learned) {
    return Math.max(lastStep, 0);
  }
  return clampStep(Math.max(saved?.step ?? 0, firstNewStep), lastStep);
}

export function lessonSessionReducer(
  state: LessonSession,
  action: LessonSessionAction,
): LessonSession {
  switch (action.type) {
    case "open": {
      const last = Math.max(action.lastStep, 0);
      const step = clampStep(action.step, last);
      return {
        mode: action.mode,
        newSteps: action.newSteps,
        reachedStep: step,
        viewStep: step,
        mistakes: 0,
        hintsUsed: 0,
        hintLevel: 0,
        phase: phaseAt(step, last),
      };
    }
    case "start": {
      const last = Math.max(action.lastStep, 0);
      return {
        mode: action.mode,
        newSteps: action.wholeLine ? undefined : state.newSteps,
        reachedStep: 0,
        viewStep: 0,
        mistakes: 0,
        hintsUsed: 0,
        hintLevel: 0,
        phase: phaseAt(0, last),
      };
    }
    case "view": {
      const last = Math.max(action.lastStep, 0);
      const step = clampStep(action.step, Math.min(state.reachedStep, last));
      if (state.revealing) {
        return state;
      }
      // Browsing away from the frontier invalidates the hint for that frame.
      return {
        ...state,
        viewStep: step,
        hintLevel: 0,
        phase: phaseAt(step, last),
      };
    }
    case "advance": {
      const last = Math.max(action.lastStep, 0);
      const queue = state.retryQueue ?? [];
      const remaining = state.retrying ? queue.slice(1) : queue;
      const retryQueue = state.revealing ? [...remaining, state.reachedStep] : remaining;
      const next = state.retrying ? last : clampStep(state.reachedStep + 1, last);
      const retryStep = next === last ? retryQueue[0] : undefined;
      const step = retryStep ?? next;
      return {
        ...state,
        reachedStep: step,
        viewStep: step,
        hintLevel: 0,
        revealing: false,
        // The next question (or queued retry) starts with no wrong attempts.
        attemptsAtStep: undefined,
        retrying: retryStep !== undefined,
        retryQueue,
        phase: phaseAt(step, last),
      };
    }
    case "wrong": {
      if (state.phase !== "playing" || state.viewStep !== state.reachedStep || state.revealing) {
        return state;
      }
      const quiz = state.mode === "train";
      const attempts = (state.attemptsAtStep ?? 0) + 1;
      // SIG-1792: in a quiz the first wrong attempt of a presentation is the
      // mistake (counted once, and the again/scheduling mark lands then);
      // later immediate retries at the same position only spend attempts.
      // Learn keeps counting every wrong move, as before.
      const firstMiss = !quiz || attempts === 1;
      const maxAttempts = Math.max(1, Math.min(Math.round(action.maxAttempts ?? 1) || 1, 5));
      const revealing = quiz && (!action.immediateRetry || attempts >= maxAttempts);
      return {
        ...state,
        mistakes: firstMiss ? state.mistakes + 1 : state.mistakes,
        mistakesByStep: firstMiss
          ? {
              ...state.mistakesByStep,
              [state.reachedStep]: (state.mistakesByStep?.[state.reachedStep] ?? 0) + 1,
            }
          : state.mistakesByStep,
        revealing,
        attemptsAtStep: attempts,
        againByStep: quiz && !state.retrying
          ? { ...state.againByStep, [state.reachedStep]: 1 }
          : state.againByStep,
      };
    }
    case "hint": {
      if (
        state.mode !== "train" ||
        state.phase !== "playing" ||
        state.viewStep !== state.reachedStep ||
        state.revealing ||
        state.hintLevel >= 2
      ) {
        return state;
      }
      const hintLevel = (state.hintLevel + 1) as LessonHintLevel;
      return {
        ...state,
        hintLevel,
        hintsUsed: state.hintsUsed + 1,
        againByStep: state.retrying
          ? state.againByStep
          : { ...state.againByStep, [state.reachedStep]: 1 },
      };
    }
  }
}

/** The student is on the frontier and it is their move. */
export function lessonWaiting(
  state: LessonSession,
  frame: LessonFrame | undefined,
): boolean {
  return (
    state.phase === "playing" &&
    !state.revealing &&
    Boolean(frame?.move?.student) &&
    (state.newSteps?.has(state.reachedStep) ?? true) &&
    state.viewStep === state.reachedStep
  );
}

/** Autoplay an opponent reply or known move; never auto-advance while paused on a mistake. */
export function autoAdvance(
  state: LessonSession,
  frame: LessonFrame | undefined,
): boolean {
  return (
    state.phase === "playing" &&
    !state.revealing &&
    state.viewStep === state.reachedStep &&
    Boolean(frame?.move) &&
    !lessonWaiting(state, frame)
  );
}

export type LessonGuideArrow = {
  startSquare: string;
  endSquare: string;
  color: string;
};

/** Blue arrow for a frame's expected move; shared by Learn, Train hints/mistakes, and Review mistakes. */
export function moveArrow(frame: LessonFrame | undefined): LessonGuideArrow[] {
  if (!frame?.move) {
    return [];
  }
  return [
    {
      startSquare: frame.move.from,
      endSquare: frame.move.to,
      color: MARK_HEX.B,
    },
  ];
}

export type GuideArrowOptions = {
  /** SIG-1792: show the guide arrow while learning (default true, as today). */
  guidedWhileLearning?: boolean;
  /** SIG-1792: show the guide arrow while reviewing/training (default false). */
  guidedWhileReviewing?: boolean;
  /**
   * SIG-1792: a Test chapter question is never guided while it is pending —
   * the arrow would leak the answer before the student answers.
   */
  testChapter?: boolean;
};

/**
 * The blue guide arrow of the move to play; only while the student is
 * waiting. Defaults reproduce today: Learn guided, Train/Review only the
 * after-miss (hint/reveal) arrow. The Train hint ladder's own arrow comes
 * from `hintArrows`, so a guided Train arrow yields to it at rung two.
 */
export function guideArrows(
  state: LessonSession,
  frame: LessonFrame | undefined,
  options: GuideArrowOptions = {},
): LessonGuideArrow[] {
  if (!lessonWaiting(state, frame) || options.testChapter) {
    return [];
  }
  if (state.mode === "learn") {
    return options.guidedWhileLearning ?? true ? moveArrow(frame) : [];
  }
  if (!options.guidedWhileReviewing || state.hintLevel >= 2) {
    return [];
  }
  return moveArrow(frame);
}

/** The author's explanation of the move the student is about to play. */
export function guideComment(frames: LessonFrame[], step: number): string {
  return frames[step + 1]?.comment ?? "";
}

/**
 * Squares lit by the first hint: the piece the student has to move. Empty
 * outside Treinar, before the first hint or away from the frontier.
 */
export function hintSquares(
  state: LessonSession,
  frame: LessonFrame | undefined,
): string[] {
  if (
    state.mode !== "train" ||
    state.hintLevel < 1 ||
    !lessonWaiting(state, frame) ||
    !frame?.move
  ) {
    return [];
  }
  return [frame.move.from];
}

/**
 * The arrow of the second hint or a revealed mistake, from the piece to its
 * destination. Empty outside Treinar or before the ladder's second rung.
 */
export function hintArrows(
  state: LessonSession,
  frame: LessonFrame | undefined,
): LessonGuideArrow[] {
  if (
    state.mode !== "train" ||
    (!state.revealing && (state.hintLevel < 2 || !lessonWaiting(state, frame)))
  ) {
    return [];
  }
  return moveArrow(frame);
}

export type LessonSummary = {
  /** Moves in the line, all played once the summary is up. */
  moves: number;
  mistakes: number;
  /** Hints taken in this Treinar pass. */
  hints: number;
  /** The last author comment: the strategic plan. */
  comment: string;
};

export function lessonSummary(
  state: LessonSession,
  frames: LessonFrame[],
): LessonSummary | null {
  if (state.phase !== "summary") {
    return null;
  }
  return {
    moves: Math.max(frames.length - 1, 0),
    mistakes: state.mistakes,
    hints: state.hintsUsed,
    comment: frames[frames.length - 1]?.comment ?? "",
  };
}

/** Number the original student questions. A retry keeps its original number. */
export function quizCounter(state: LessonSession, frames: LessonFrame[]) {
  const questions = state.newSteps
    ? [...state.newSteps]
    : frames.flatMap((frame, step) => frame.move?.student ? [step] : []);
  return {
    current: Math.min(questions.filter((step) => step < state.reachedStep).length + 1, questions.length),
    total: questions.length,
  };
}

export function quizResults(state: LessonSession, frames: LessonFrame[]) {
  const neededRetry = Object.keys(state.againByStep ?? {}).length;
  return { rightFirstTime: quizCounter(state, frames).total - neededRetry, neededRetry };
}
