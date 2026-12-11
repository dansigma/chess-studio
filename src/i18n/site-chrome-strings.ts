// SIG-1729: site chrome string catalog (header nav actions, due-review
// badge, account menu, root 404). Split out of `course-strings` (`course.chrome.*`)
// and `studio-chrome-strings` (`chrome.account.*`) so public pages carry
// only these strings instead of both full dictionaries — the landing page
// needs the header but no course catalog copy, and vice versa. Strict
// EN + PT-BR tables via `createT`: a missing PT-BR key fails `tsc`.
import { createT } from "./create-t.ts";

export const SITE_CHROME_STRING_KEYS = [
  "site.header.skipToContent",
  "site.header.adminUsers",
  "site.header.reviewCourses",
  "site.header.reviewCountAria",
  "site.header.createCourse",
  "site.header.settings",
  "site.header.closeMenu",
  "site.dueReviews.one",
  "site.dueReviews.other",
  "site.dueReviews.entry",
  "site.dueReviews.unknownCourse",
  "site.account.label",
  "site.account.labelNamed",
  "site.account.myBoards",
  "site.account.settings",
  "site.account.signOut",
  "site.account.signIn",
  "site.account.waitingToSync.one",
  "site.account.waitingToSync.other",
  "site.account.allSynced",
  "site.notFound.title",
  "site.notFound.body",
  "site.notFound.home",
  // SIG-1744: landing copy (was hard-coded pt-BR in LandingPage) and the
  // client-side page titles (see src/i18n/page-titles.ts). Kept in this
  // small table — not course-strings — so the `/` bundle stays lean.
  // SIG-1772: hero copy for the always-dark landing (mockup SIG-1770).
  "site.landing.heroPill",
  "site.landing.heroTitle",
  "site.landing.heroTitleAccent",
  "site.landing.heroBody",
  "site.landing.heroImageAlt",
  "site.landing.openStudio",
  "site.landing.viewCourses",
  "site.landing.heroFreeNote",
  "site.landing.footerTagline",
  "site.landing.footerNavLabel",
  "site.title.home",
  "site.title.courses",
  "site.title.puzzles",
  "site.title.login",
  "site.title.terms",
  "site.title.privacy",
] as const;
export type SiteChromeStringKey = (typeof SITE_CHROME_STRING_KEYS)[number];

const EN: Record<SiteChromeStringKey, string> = {
  "site.header.skipToContent": "Skip to content",
  "site.header.adminUsers": "Admin",
  "site.header.reviewCourses": "Course review",
  "site.header.reviewCountAria": "{count} courses waiting for review",
  "site.header.createCourse": "Manage courses",
  "site.header.settings": "Settings",
  // Duplicates `chrome.menu.closeMenu` in studio-chrome-strings, which the
  // Studio menubar still uses; the site header must not import that module.
  "site.header.closeMenu": "Close menu",
  "site.dueReviews.one": "{count} review due",
  "site.dueReviews.other": "{count} reviews due",
  "site.dueReviews.entry": "{title} · {count}",
  "site.dueReviews.unknownCourse": "Unknown course",
  "site.account.label": "Account: {email}",
  "site.account.labelNamed": "Account: {name} ({email})",
  "site.account.myBoards": "My boards",
  "site.account.settings": "Settings…",
  "site.account.signOut": "Sign out",
  "site.account.signIn": "Sign in",
  "site.account.waitingToSync.one": "{count} board waiting to sync",
  "site.account.waitingToSync.other": "{count} boards waiting to sync",
  "site.account.allSynced": "All boards synced",
  "site.notFound.title": "Page not found",
  "site.notFound.body": "The page you're looking for doesn't exist or was moved.",
  "site.notFound.home": "Home",
  "site.landing.heroPill": "Early access · 100% in your browser",
  "site.landing.heroTitle": "Study chess",
  "site.landing.heroTitleAccent": "from your own games.",
  "site.landing.heroBody":
    "Bring your games from Lichess, Chess.com or a tournament and review them all with Stockfish, with no limits. Then explore openings, take courses and train puzzles — in Portuguese.",
  "site.landing.heroImageAlt":
    "The Xadrez Digital Studio analyzing a game: board, Stockfish lines, Pinokio moves, notation and the Xadrez Digital opening base.",
  "site.landing.openStudio": "Open the Studio",
  "site.landing.viewCourses": "View courses",
  "site.landing.heroFreeNote": "Free during early access · no credit card required",
  "site.landing.footerTagline":
    "Made for people who study chess in Brazil. Puzzles from the open Lichess database (CC0) · Stockfish analysis.",
  "site.landing.footerNavLabel": "Footer",
  "site.title.home": "{name} – chess analysis with engine",
  "site.title.courses": "Courses",
  "site.title.puzzles": "Puzzles",
  "site.title.login": "Sign in",
  "site.title.terms": "Terms of Use",
  "site.title.privacy": "Privacy Policy",
};

const PT_BR: Record<SiteChromeStringKey, string> = {
  "site.header.skipToContent": "Ir para o conteúdo",
  "site.header.adminUsers": "Admin",
  "site.header.reviewCourses": "Revisão de cursos",
  "site.header.reviewCountAria": "{count} cursos aguardando revisão",
  "site.header.createCourse": "Gerenciar cursos",
  "site.header.settings": "Configurações",
  "site.header.closeMenu": "Fechar menu",
  "site.dueReviews.one": "{count} revisão pendente",
  "site.dueReviews.other": "{count} revisões pendentes",
  "site.dueReviews.entry": "{title} · {count}",
  "site.dueReviews.unknownCourse": "Curso desconhecido",
  "site.account.label": "Conta: {email}",
  "site.account.labelNamed": "Conta: {name} ({email})",
  "site.account.myBoards": "Meus tabuleiros",
  "site.account.settings": "Configurações…",
  "site.account.signOut": "Sair",
  "site.account.signIn": "Entrar",
  "site.account.waitingToSync.one": "{count} tabuleiro aguardando sincronização",
  "site.account.waitingToSync.other": "{count} tabuleiros aguardando sincronização",
  "site.account.allSynced": "Todos os tabuleiros sincronizados",
  "site.notFound.title": "Página não encontrada",
  "site.notFound.body": "A página que você procura não existe ou foi movida.",
  "site.notFound.home": "Início",
  "site.landing.heroPill": "Acesso antecipado · 100% no navegador",
  "site.landing.heroTitle": "Estude xadrez",
  "site.landing.heroTitleAccent": "a partir das suas partidas.",
  "site.landing.heroBody":
    "Traga suas partidas do Lichess, do Chess.com ou do torneio e revise todas com Stockfish, sem limite. Depois, explore aberturas, faça cursos e treine exercícios — em português.",
  // The human-move engine is "Pinokio" in user-facing text (never "Maia").
  "site.landing.heroImageAlt":
    "Studio do Xadrez Digital analisando uma partida: tabuleiro, linhas do Stockfish, lances do Pinokio, notação e a Base Xadrez Digital.",
  "site.landing.openStudio": "Abrir o Studio",
  "site.landing.viewCourses": "Ver cursos",
  "site.landing.heroFreeNote": "Grátis durante o acesso antecipado · sem cartão de crédito",
  "site.landing.footerTagline":
    "Feito para quem estuda xadrez no Brasil. Exercícios do banco aberto do Lichess (CC0) · análise com Stockfish.",
  "site.landing.footerNavLabel": "Rodapé",
  "site.title.home": "{name} – análise de xadrez com engine",
  "site.title.courses": "Cursos",
  "site.title.puzzles": "Exercícios",
  "site.title.login": "Entrar",
  "site.title.terms": "Termos de Uso",
  "site.title.privacy": "Política de Privacidade",
};

export const TABLES = { en: EN, "pt-br": PT_BR } as const;

export const tSiteChrome = createT(EN, PT_BR);
