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
};

export const TABLES = { en: EN, "pt-br": PT_BR } as const;

export const tSiteChrome = createT(EN, PT_BR);
