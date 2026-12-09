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
  "site.landing.heroTitle",
  "site.landing.heroBody",
  "site.landing.openStudio",
  "site.landing.viewCourses",
  "site.landing.trainPuzzles",
  "site.landing.featuresLabel",
  "site.landing.featureStudioTitle",
  "site.landing.featureStudioText",
  "site.landing.featureExplorerTitle",
  "site.landing.featureExplorerText",
  "site.landing.featureCoursesTitle",
  "site.landing.featureCoursesText",
  "site.landing.featurePuzzlesTitle",
  "site.landing.featurePuzzlesText",
  "site.landing.publishedCourses",
  "site.landing.viewAllCourses",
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
  "site.landing.heroTitle": "Analyze games, study openings and train your chess",
  "site.landing.heroBody":
    "Xadrez Digital is an analysis studio with an engine and opening explorer, with complete courses and tactics puzzles — all in the browser, nothing to install.",
  "site.landing.openStudio": "Open the Studio",
  "site.landing.viewCourses": "View courses",
  "site.landing.trainPuzzles": "Train puzzles",
  "site.landing.featuresLabel": "Features",
  "site.landing.featureStudioTitle": "Analysis studio with engine",
  "site.landing.featureStudioText":
    "Analyze games and positions move by move, with the best continuation on screen.",
  "site.landing.featureExplorerTitle": "Opening explorer",
  "site.landing.featureExplorerText":
    "Browse the opening book and see which moves masters play in each position.",
  "site.landing.featureCoursesTitle": "Complete courses",
  "site.landing.featureCoursesText":
    "Study by topic, with explanations next to the board and spaced repetition.",
  "site.landing.featurePuzzlesTitle": "Tactics puzzles",
  "site.landing.featurePuzzlesText":
    "Train your calculation with daily problems, sequences and timed modes.",
  "site.landing.publishedCourses": "Published courses",
  "site.landing.viewAllCourses": "View all courses",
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
  "site.landing.heroTitle": "Analise partidas, estude aberturas e treine xadrez",
  // Brand spelling "Studio" (see the dedicated i18n test for the rule).
  "site.landing.heroBody":
    "O Xadrez Digital é um Studio de análise com engine e explorador de aberturas, com cursos completos e exercícios de tática — tudo no navegador, sem instalar nada.",
  "site.landing.openStudio": "Abrir o Studio",
  "site.landing.viewCourses": "Ver cursos",
  "site.landing.trainPuzzles": "Treinar exercícios",
  "site.landing.featuresLabel": "Recursos",
  "site.landing.featureStudioTitle": "Studio de análise com engine",
  "site.landing.featureStudioText":
    "Analise partidas e posições lance a lance, com a melhor continuação na tela.",
  "site.landing.featureExplorerTitle": "Explorador de aberturas",
  "site.landing.featureExplorerText":
    "Navegue pelo livro de aberturas e veja quais lances os mestres jogam em cada posição.",
  "site.landing.featureCoursesTitle": "Cursos completos",
  "site.landing.featureCoursesText":
    "Estude por temas, com explicação ao lado do tabuleiro e revisão espaçada.",
  "site.landing.featurePuzzlesTitle": "Exercícios de tática",
  "site.landing.featurePuzzlesText":
    "Treine cálculo com exercícios diários, sequências e modos cronometrados.",
  "site.landing.publishedCourses": "Cursos publicados",
  "site.landing.viewAllCourses": "Ver todos os cursos",
  "site.title.home": "{name} – análise de xadrez com engine",
  "site.title.courses": "Cursos",
  "site.title.puzzles": "Exercícios",
  "site.title.login": "Entrar",
  "site.title.terms": "Termos de Uso",
  "site.title.privacy": "Política de Privacidade",
};

export const TABLES = { en: EN, "pt-br": PT_BR } as const;

export const tSiteChrome = createT(EN, PT_BR);
