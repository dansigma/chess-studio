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
  hintsUsed: number;
  /** Current rung of the Treinar hint ladder. */
  hintLevel: LessonHintLevel;
  phase: LessonPhase;
};

/**
 * SIG-1788: an exact copy of the session for Read Mode to freeze and later
 * restore. The reducer never mutates in place, but its containers (the
 * question set, the per-step records, the retry queue) are shared between
 * states, so the snapshot copies them: nothing that happens after the
 * snapshot — or after the restore — can alias the other side.
 */
export function snapshotLessonSession(state: LessonSession): LessonSession {
  return {
    ...state,
    ...(state.newSteps ? { newSteps: new Set(state.newSteps) } : {}),
    ...(state.mistakesByStep ? { mistakesByStep: { ...state.mistakesByStep } } : {}),
    ...(state.againByStep ? { againByStep: { ...state.againByStep } } : {}),
    ...(state.retryQueue ? { retryQueue: [...state.retryQueue] } : {}),
  };
}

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
  /** In Train, reveal the answer and send the missed question to the queue. */
  | { type: "wrong" }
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
      return {
        ...state,
        mistakes: state.mistakes + 1,
        mistakesByStep: {
          ...state.mistakesByStep,
          [state.reachedStep]: (state.mistakesByStep?.[state.reachedStep] ?? 0) + 1,
        },
        revealing: quiz,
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

/** The blue guide arrow of the move to play; only while the student is waiting. */
export function guideArrows(
  state: LessonSession,
  frame: LessonFrame | undefined,
): LessonGuideArrow[] {
  if (state.mode !== "learn" || !lessonWaiting(state, frame)) {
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
