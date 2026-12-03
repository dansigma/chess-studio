import { Chess } from "chess.js";
import { isLegalSetupFen } from "./setup-fen";

export function shareBoardUrl(origin: string, fen: string): string {
  const url = new URL("/studio", origin);
  url.searchParams.set("fen", fen.trim());
  return url.toString();
}

export function fenFromShareSearch(search: string): string | null {
  const raw = new URLSearchParams(search).get("fen");
  if (!raw || !isLegalSetupFen(raw.trim())) {
    return null;
  }
  return new Chess(raw.trim()).fen();
}

export const COURSE_STUDY_IMPORT_KEY = "chess-studio:course-import";

export const COURSE_EDIT_MESSAGE = "chess-studio:course-edit";

export type CourseStudyImport = {
  editToken?: string;
  title: string;
  pgn: string;
  atFen?: string;
  // SIG-1236: who handed the board over; absent means a course.
  kind?: "puzzle" | "shared";
  // SIG-1247: side that should sit at the bottom of the new board. Set by
  // puzzle handoffs (the side to move); absent for courses, which keep the
  // default White-at-the-bottom orientation.
  orientation?: "white" | "black";
  // SIG-1646: what the Studio should do with the handoff. Absent or "analyze"
  // opens the line for analysis (today's behavior). "play" opens a fresh game
  // from `atFen` with `orientation` as the student's side. "repertoire" merges
  // `pgns` (the course lines) into the student's repertoire for `orientation`.
  intent?: "analyze" | "play" | "repertoire";
  pgns?: string[];
};

function getSessionStorage(): Storage | null {
  if (typeof window === "undefined" || !window.sessionStorage) {
    return null;
  }
  return window.sessionStorage;
}

export function writeCourseStudyImport(payload: CourseStudyImport): boolean {
  try {
    const storage = getSessionStorage();
    if (!storage) {
      return false;
    }
    storage.setItem(COURSE_STUDY_IMPORT_KEY, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

export function readCourseStudyImport(): CourseStudyImport | null {
  try {
    const storage = getSessionStorage();
    if (!storage) {
      return null;
    }
    const raw = storage.getItem(COURSE_STUDY_IMPORT_KEY);
    if (!raw) {
      return null;
    }
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) {
      return null;
    }
    const { title, pgn, atFen } = parsed as Record<string, unknown>;
    if (typeof title !== "string" || typeof pgn !== "string") {
      return null;
    }
    if (title.trim().length === 0 || pgn.trim().length === 0) {
      return null;
    }
    if (atFen !== undefined && typeof atFen !== "string") {
      return null;
    }
    const record = parsed as Record<string, unknown>;
    const orientation = record.orientation === "white" || record.orientation === "black" ? record.orientation : undefined;
    const base: CourseStudyImport = {
      title,
      pgn,
      ...(atFen === undefined ? {} : { atFen }),
      ...(orientation ? { orientation } : {}),
    };
    if (typeof record.editToken === "string") base.editToken = record.editToken;
    const { intent } = record;
    if (intent === "analyze" || intent === "play" || intent === "repertoire") base.intent = intent;
    if (Array.isArray(record.pgns) && record.pgns.every((item) => typeof item === "string")) {
      base.pgns = record.pgns as string[];
    }
    // A repertoire handoff needs a side and at least one line; a play handoff needs a position.
    if (base.intent === "repertoire" && (!orientation || !base.pgns?.some((item) => item.trim()))) return null;
    if (base.intent === "play" && (!orientation || !atFen)) return null;
    const { kind } = record;
    return kind === "puzzle" || kind === "shared" ? { ...base, kind } : base;
  } catch {
    return null;
  }
}

export function clearCourseStudyImport(): void {
  try {
    getSessionStorage()?.removeItem(COURSE_STUDY_IMPORT_KEY);
  } catch {
    // Ignore storage errors on consume-once cleanup.
  }
}
