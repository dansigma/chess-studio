import { fenKey } from "./tree";
import { Chess } from "chess.js";
import { isLegalSetupFen } from "./setup-fen";
import type { CourseExplorePayload } from "@/src/courses/course-explorer";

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
  intent?: "analyze" | "play" | "repertoire" | "course-explore";
  pgns?: string[];
  // SIG-1794: merged course tree for the scoped Studio explorer. Built only
  // from lines the student can already read; consumed once, then cleared.
  courseExplore?: CourseExplorePayload;
};

const COURSE_EXPLORER_STATUSES = new Set(["notLearned", "learning", "mature", "difficult", "paused", "due"]);

function isRecordValue(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStringRecord(value: unknown): value is Record<string, string> {
  return isRecordValue(value) && Object.values(value).every((item) => typeof item === "string");
}

/**
 * SIG-1794: structural guard for the merged course tree riding the handoff.
 * A malformed payload drops the course-explore intent (the handoff then
 * opens as a plain analysis board) instead of reaching the panel half-built.
 */
function parseCourseExplorePayload(value: unknown): CourseExplorePayload | null {
  if (!isRecordValue(value)) return null;
  const { courseId, courseSlug, courseTitle, color, roots, model } = value;
  if (typeof courseId !== "string" || typeof courseSlug !== "string" || typeof courseTitle !== "string") return null;
  if (color !== "white" && color !== "black") return null;
  if (!Array.isArray(roots) || roots.length === 0) return null;
  for (const root of roots) {
    if (!isRecordValue(root) || typeof root.startFen !== "string" || typeof root.pgn !== "string" || !root.pgn.trim()) return null;
  }
  if (!isRecordValue(model)) return null;
  const { lines, fenByPosition, children, edges, roots: modelRoots, rootLines } = model;
  if (!isRecordValue(lines) || !isStringRecord(fenByPosition) || !isRecordValue(children) || !isRecordValue(edges)) return null;
  if (!Array.isArray(modelRoots) || !modelRoots.every((root) => typeof root === "string")) return null;
  if (!isRecordValue(rootLines)) return null;
  if (modelRoots.length !== roots.length || modelRoots.some((key, index) =>
    key !== fenKey(roots[index].startFen) || !Object.hasOwn(fenByPosition, key) || !Object.hasOwn(rootLines, key)
  )) return null;
  for (const [id, line] of Object.entries(lines)) {
    if (!isRecordValue(line) || line.id !== id) return null;
    if (typeof line.id !== "string" || typeof line.chapterId !== "string" || typeof line.chapterTitle !== "string" || typeof line.title !== "string") return null;
  }
  for (const [from, childKeys] of Object.entries(children)) {
    if (!Array.isArray(childKeys) || !childKeys.every((key) => typeof key === "string" && isRecordValue(edges[key]) && edges[key].from === from)) return null;
  }
  for (const [key, edge] of Object.entries(edges)) {
    if (!isRecordValue(edge)) return null;
    if (typeof edge.key !== "string" || typeof edge.from !== "string" || typeof edge.to !== "string") return null;
    if (typeof edge.uci !== "string" || typeof edge.san !== "string" || typeof edge.toFen !== "string") return null;
    if (edge.key !== key || key !== `${edge.from}:${edge.uci}` || fenKey(edge.toFen) !== edge.to ||
        !Object.hasOwn(fenByPosition, edge.from) || !Object.hasOwn(fenByPosition, edge.to)) return null;
    if (typeof edge.student !== "boolean") return null;
    if (edge.status !== null && !(typeof edge.status === "string" && COURSE_EXPLORER_STATUSES.has(edge.status))) return null;
    if (!Array.isArray(edge.lines)) return null;
    for (const occurrence of edge.lines) {
      if (!isRecordValue(occurrence) || typeof occurrence.lineId !== "string" || !Object.hasOwn(lines, occurrence.lineId) ||
          typeof occurrence.frame !== "number" || !Number.isSafeInteger(occurrence.frame) || occurrence.frame < 0) return null;
    }
  }
  for (const lineIds of Object.values(rootLines)) {
    if (!Array.isArray(lineIds) || !lineIds.every((id) => typeof id === "string" && Object.hasOwn(lines, id))) return null;
  }
  return value as unknown as CourseExplorePayload;
}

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
    if (intent === "analyze" || intent === "play" || intent === "repertoire" || intent === "course-explore") base.intent = intent;
    const courseExplore = parseCourseExplorePayload(record.courseExplore);
    if (courseExplore) base.courseExplore = courseExplore;
    else if (base.intent === "course-explore") base.intent = "analyze";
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
