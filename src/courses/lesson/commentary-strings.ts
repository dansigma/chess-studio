// SIG-1798: strings for the interactive per-move commentary panel.
// A dedicated module (same strict EN + PT-BR `createT` grain as
// src/i18n/course-strings.ts) so the commentary work lands without editing
// the shared course catalog. Author content (comments, SAN) is never
// translated here; only chrome labels around it are.
import { createT } from "@/src/i18n/create-t";
import type { SiteLocale } from "@/src/i18n/locale";

export const COMMENTARY_STRING_KEYS = [
  "course.commentary.yourMove",
  "course.commentary.moveAria",
  "course.commentary.studentMoveAria",
  "course.commentary.showSidelinePosition",
  "course.commentary.browsingSideline",
  "course.commentary.returnToMainLine",
  "course.commentary.returnToPosition",
] as const;

export type CommentaryStringKey = (typeof COMMENTARY_STRING_KEYS)[number];

const EN: Record<CommentaryStringKey, string> = {
  "course.commentary.yourMove": "Your move",
  "course.commentary.moveAria": "{label} {san}",
  "course.commentary.studentMoveAria": "{label} {san}, your move",
  "course.commentary.showSidelinePosition": "Show position after {move}",
  "course.commentary.browsingSideline": "Viewing sideline {move}",
  "course.commentary.returnToMainLine": "Return to main line",
  "course.commentary.returnToPosition": "Return to position after {label}",
};

const PT_BR: Record<CommentaryStringKey, string> = {
  "course.commentary.yourMove": "Seu lance",
  "course.commentary.moveAria": "{label} {san}",
  "course.commentary.studentMoveAria": "{label} {san}, seu lance",
  "course.commentary.showSidelinePosition": "Mostrar posição após {move}",
  "course.commentary.browsingSideline": "Vendo a variação lateral {move}",
  "course.commentary.returnToMainLine": "Voltar à linha principal",
  "course.commentary.returnToPosition": "Voltar à posição após {label}",
};

export const COMMENTARY_TABLES = { en: EN, "pt-br": PT_BR } as const;

export const tCommentary = createT(EN, PT_BR);

export type { SiteLocale };
