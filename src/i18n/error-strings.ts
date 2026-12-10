// SIG-1735: error-boundary string catalog (root `error.tsx` /
// `global-error.tsx`). Strict EN + PT-BR tables via `createT`, same grain as
// src/i18n/site-chrome-strings.ts. pt-BR is the site default, so the server
// first paint (notably `global-error`, which replaces the root layout and its
// locale bootstrap) already reads correctly before hydration can switch it.
import { createT } from "./create-t.ts";

export const ERROR_STRING_KEYS = [
  "error.title",
  "error.body",
  "error.retry",
  "error.home",
] as const;
export type ErrorStringKey = (typeof ERROR_STRING_KEYS)[number];

const EN: Record<ErrorStringKey, string> = {
  "error.title": "Something went wrong",
  "error.body":
    "Something went wrong while loading this page. Try again, or go back to the home page.",
  "error.retry": "Try again",
  "error.home": "Home",
};

const PT_BR: Record<ErrorStringKey, string> = {
  "error.title": "Algo deu errado",
  "error.body":
    "Algo deu errado ao carregar esta página. Tente novamente ou volte para a página inicial.",
  "error.retry": "Tentar novamente",
  "error.home": "Início",
};

export const TABLES = { en: EN, "pt-br": PT_BR } as const;

export const tError = createT(EN, PT_BR);
